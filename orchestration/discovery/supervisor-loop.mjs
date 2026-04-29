import { createFrontierQueue, extractFrontierFromSnapshot } from './frontier-queue.mjs'
import { createFrontierGuard } from './frontier-guard.mjs'
import { createStateRegistry } from './state-registry.mjs'
import { createStateSnapshot } from './state-snapshot.mjs'
import { computeStateHashes } from './state-hashing.mjs'
import { recordTransition } from './transition-recorder.mjs'

const requiredControlPlaneReads = [
  'pinned_verification_surface_view',
  'pinned_knowledge_snapshot_view',
  'runtime_preflight',
]

const blastRadiusRank = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
}

function buildRegistryObservation(snapshot, hashes) {
  return {
    state_hash: hashes.state_hash,
    modality: hashes.modality,
    structural_hash: hashes.structural_hash,
    visual_hash: hashes.visual_hash,
    summary_refs: [snapshot.visual_summary.screenshot_ref].filter(Boolean),
    observed_at: snapshot.timestamp,
  }
}

function withStateHash(snapshot, hashes) {
  return {
    ...snapshot,
    state_hash: hashes.state_hash,
  }
}

export function assertControlPlaneReadiness(controlPlane) {
  if (!controlPlane) {
    return
  }

  const readOrder = Array.isArray(controlPlane.read_order) ? controlPlane.read_order : []
  const reads = controlPlane.reads ?? {}
  const missingReads = requiredControlPlaneReads.filter((name) => !readOrder.includes(name) || !reads[name])
  if (missingReads.length > 0) {
    throw new Error(`Control-plane readiness is incomplete: missing ${missingReads.join(', ')}`)
  }

  if (reads.runtime_preflight?.status !== 'ready') {
    throw new Error(`Control-plane readiness requires runtime_preflight.status=ready, received ${reads.runtime_preflight?.status ?? 'unknown'}`)
  }
}

function resolveEntryLaneRuntimeStopReason(controlPlane) {
  const entryLaneRuntimeConfig = controlPlane?.reads?.entry_lane_runtime_config
  if (!entryLaneRuntimeConfig) {
    return null
  }

  return entryLaneRuntimeConfig.runtime_state === 'blocked'
    ? 'entry-lane-runtime-blocked'
    : null
}

export function resolvePreActionStopReason(controlPlane) {
  const entryLaneRuntimeStopReason = resolveEntryLaneRuntimeStopReason(controlPlane)
  if (entryLaneRuntimeStopReason) {
    return entryLaneRuntimeStopReason
  }

  if (!controlPlane || controlPlane.session_mode !== 'resume') {
    return resolveReviewTriggerStopReason(controlPlane)
  }

  const requiredClaimIds = Array.isArray(controlPlane.reads?.workflow_family_contract?.required_claim_ids)
    ? controlPlane.reads.workflow_family_contract.required_claim_ids
    : []
  const deferredConditions = Array.isArray(controlPlane.reads?.workflow_family_contract?.deferred_conditions)
    ? controlPlane.reads.workflow_family_contract.deferred_conditions
    : []
  const hypothesisEntries = controlPlane?.reads?.current_session_views?.hypothesis_set?.contents?.entries
  const openQuestionEntries = controlPlane?.reads?.current_session_views?.open_question_set?.contents?.entries
  if (
    deferredConditions.includes('deferred-route-gap')
    && Array.isArray(hypothesisEntries)
    && hypothesisEntries.some((entry) => entry?.source_kind === 'route-gap')
  ) {
    return 'deferred-route-gap'
  }
  if (
    deferredConditions.includes('deferred-bounded-blindspot')
    && Array.isArray(openQuestionEntries)
    && openQuestionEntries.length > 0
  ) {
    return 'deferred-bounded-blindspot'
  }
  if (requiredClaimIds.length === 0) {
    return null
  }

  const contradictionEntries = controlPlane?.reads?.current_session_views?.contradiction_set?.contents?.entries
  if (Array.isArray(contradictionEntries) && contradictionEntries.length > 0) {
    const requiredClaimSet = new Set(requiredClaimIds)
    const hasRequiredClaimContradiction = contradictionEntries.some((entry) => (
      Array.isArray(entry.related_claim_ids)
      && entry.related_claim_ids.some((claimId) => requiredClaimSet.has(claimId))
    ))
    if (hasRequiredClaimContradiction) {
      return 'resume-required-claims-contradicted'
    }
  }

  const currentVerificationView = controlPlane.reads?.current_session_views?.current_verification_view
  if (!currentVerificationView?.present) {
    return null
  }

  const verifiedClaimIds = new Set(currentVerificationView.contents?.verified_claim_ids ?? [])
  const allRequiredClaimsSatisfied = requiredClaimIds.every((claimId) => verifiedClaimIds.has(claimId))
  if (allRequiredClaimsSatisfied) {
    return 'resume-required-claims-satisfied'
  }

  return resolveReviewTriggerStopReason(controlPlane)
}

function resolveReviewTriggerStopReason(controlPlane) {
  const reviewTriggerPolicy = controlPlane?.reads?.workflow_family_contract?.review_trigger_policy
  const activeFindings = controlPlane?.reads?.current_session_views?.current_discovery_findings_view?.contents?.active_findings
  if (!reviewTriggerPolicy || !Array.isArray(activeFindings) || activeFindings.length === 0) {
    return null
  }

  const triggerStatuses = new Set(reviewTriggerPolicy.trigger_on_status ?? [])
  const minimumBlastRadiusRank = blastRadiusRank[reviewTriggerPolicy.trigger_on_blast_radius] ?? null
  const hasTriggeredFinding = activeFindings.some((finding) => {
    const findingBlastRadiusRank = blastRadiusRank[finding.blast_radius] ?? 0
    const blastRadiusTriggered = minimumBlastRadiusRank != null && findingBlastRadiusRank >= minimumBlastRadiusRank
    const statusTriggered = triggerStatuses.has(finding.status)
    return blastRadiusTriggered || statusTriggered
  })

  return hasTriggeredFinding ? 'review-triggered-discovery-finding' : null
}

function resolveFrontierLane(frontierItem) {
  if (frontierItem.origin === 'visual') {
    return 'cua'
  }
  if (frontierItem.origin === 'uia') {
    return 'uia'
  }
  return frontierItem.origin ?? 'unknown'
}

function isLaneAllowed(controlPlane, frontierItem) {
  if (resolveFrontierLane(frontierItem) === 'network_provider_runtime') {
    return true
  }
  const allowedLanes = controlPlane?.reads?.workflow_family_contract?.allowed_lanes
  if (!Array.isArray(allowedLanes) || allowedLanes.length === 0) {
    return true
  }
  return allowedLanes.includes(resolveFrontierLane(frontierItem))
}

export function isRequestedLaneAllowed(controlPlane, requestedLane) {
  if (requestedLane === 'network_provider_runtime') {
    return true
  }
  const allowedLanes = controlPlane?.reads?.workflow_family_contract?.allowed_lanes
  if (!Array.isArray(allowedLanes) || allowedLanes.length === 0) {
    return true
  }
  return allowedLanes.includes(requestedLane)
}

function getPriorityCapabilityIds(controlPlane) {
  const entries = controlPlane?.reads?.current_session_views?.current_coverage_view?.contents?.priority_capabilities
  if (!Array.isArray(entries)) {
    return new Set()
  }

  return new Set(entries
    .map((entry) => (typeof entry === 'string' ? entry : entry?.capability_id))
    .filter((entry) => typeof entry === 'string' && entry.length > 0))
}

function parseTransitionActionRef(actionRef) {
  if (typeof actionRef !== 'string' || actionRef.length === 0) {
    return null
  }

  const [stateHash, origin, ...targetParts] = actionRef.split(':')
  if (!stateHash || !origin || targetParts.length === 0) {
    return null
  }

  return {
    state_hash: stateHash,
    origin,
    target_ref: targetParts.join(':'),
  }
}

function getLatestRevisitedFrontier(controlPlane) {
  if (controlPlane?.session_mode !== 'resume') {
    return null
  }

  const latestTransition = controlPlane?.reads?.current_session_views?.current_graph_delta_view?.contents?.latest_transition
  if (!latestTransition?.revisited_state) {
    return null
  }

  return parseTransitionActionRef(latestTransition.action_ref)
}

export function applyControlPlanePriority(frontierItem, controlPlane) {
  let priority = frontierItem.priority ?? 0
  const priorityCapabilityIds = getPriorityCapabilityIds(controlPlane)
  const capabilityId = frontierItem.capability_id ?? frontierItem.metadata?.capability_id ?? null
  if (capabilityId && priorityCapabilityIds.has(capabilityId)) {
    priority += 100
  }

  const latestRevisitedFrontier = getLatestRevisitedFrontier(controlPlane)
  if (
    latestRevisitedFrontier
    && latestRevisitedFrontier.state_hash === frontierItem.state_hash
    && latestRevisitedFrontier.origin === frontierItem.origin
    && latestRevisitedFrontier.target_ref === frontierItem.target_ref
  ) {
    // Resume should avoid immediately replaying the last recorded no-progress frontier.
    priority -= 1000
  }

  return priority === (frontierItem.priority ?? 0)
    ? frontierItem
    : {
        ...frontierItem,
        priority,
      }
}

function enqueueSnapshotFrontier({ queue, snapshot, controlPlane, registry, stateHash }) {
  for (const item of extractFrontierFromSnapshot(snapshot)) {
    queue.enqueue(applyControlPlanePriority(item, controlPlane))
  }
  registry.markFrontierExtracted(stateHash)
}

export async function runSupervisorLoop(options = {}) {
  const maxSteps = options.maxSteps ?? 20
  const maxIdleRevisits = options.maxIdleRevisits ?? 3
  const frontierGuard = options.frontierGuard ?? createFrontierGuard({
    maxScrollPerTarget: options.maxScrollPerTarget,
  })
  const registry = options.registry ?? createStateRegistry()
  const queue = options.queue ?? createFrontierQueue()
  const controlPlane = options.controlPlane ?? null
  const transitions = []
  const evidence = []
  let idleRevisits = 0
  let steps = 0

  let currentSnapshot = createStateSnapshot(await options.observe({
    phase: 'initial',
    controlPlane,
  }))
  let currentHashes = computeStateHashes(currentSnapshot)
  currentSnapshot = withStateHash(currentSnapshot, currentHashes)
  const initialObservation = registry.observe(buildRegistryObservation(currentSnapshot, currentHashes))
  if (initialObservation.isNewState) {
    enqueueSnapshotFrontier({
      queue,
      snapshot: currentSnapshot,
      controlPlane,
      registry,
      stateHash: currentHashes.state_hash,
    })
  }

  while (steps < maxSteps) {
    if (steps === 0) {
      assertControlPlaneReadiness(controlPlane)
      const preActionStopReason = resolvePreActionStopReason(controlPlane)
      if (preActionStopReason && queue.size() > 0) {
        return { registry, queue, transitions, evidence, stopReason: preActionStopReason }
      }
    }

    const next = queue.pop()
    if (!next) {
      return { registry, queue, transitions, evidence, stopReason: 'queue-empty' }
    }
    const turnId = `turn-${String(steps + 1).padStart(4, '0')}`

    if (!isLaneAllowed(controlPlane, next)) {
      evidence.push({
        id: `lane-policy-${next.frontier_id}`,
        kind: 'lane-policy',
        summary: `Skipped frontier ${next.frontier_id} because lane ${resolveFrontierLane(next)} is not allowed by the pinned workflow family contract.`,
        details: {
          frontier_id: next.frontier_id,
          action_kind: next.action_kind,
          target_ref: next.target_ref,
          blocked_lane: resolveFrontierLane(next),
          allowed_lanes: controlPlane?.reads?.workflow_family_contract?.allowed_lanes ?? [],
          reason: 'lane-not-allowed',
        },
      })
      continue
    }

    const guard = frontierGuard.evaluate({
      frontierItem: next,
      snapshot: currentSnapshot,
      stateHash: currentHashes.state_hash,
    })
    if (!guard.allow) {
      evidence.push({
        id: `guard-${next.frontier_id}`,
        kind: 'frontier-guard',
        summary: `Skipped frontier ${next.frontier_id} because ${guard.reason}`,
        details: {
          frontier_id: next.frontier_id,
          action_kind: next.action_kind,
          target_ref: next.target_ref,
          reason: guard.reason,
          runtime: guard.updatedRuntime,
        },
      })
      continue
    }

    const execution = await options.execute({
      turnId,
      frontierItem: next,
      snapshot: currentSnapshot,
      stateHash: currentHashes.state_hash,
      controlPlane,
    })

    if (typeof execution?.stop_reason === 'string' && execution.stop_reason.length > 0) {
      return { registry, queue, transitions, evidence, stopReason: execution.stop_reason }
    }

    let nextSnapshot = createStateSnapshot(await options.observe({
      turnId,
      phase: 'post-action',
      frontierItem: next,
      execution,
      controlPlane,
    }))
    let nextHashes = computeStateHashes(nextSnapshot)
    nextSnapshot = withStateHash(nextSnapshot, nextHashes)
    const observed = registry.observe(buildRegistryObservation(nextSnapshot, nextHashes))

    if (observed.isNewState) {
      enqueueSnapshotFrontier({
        queue,
        snapshot: nextSnapshot,
        controlPlane,
        registry,
        stateHash: nextHashes.state_hash,
      })
    }

    const transitionInput = {
      turnId,
      from_state_hash: currentHashes.state_hash,
      to_state_hash: nextHashes.state_hash,
      action_ref: next.frontier_id,
      action_origin: next.origin,
      execution_provider: execution.execution_provider ?? 'unknown-provider',
      verification_outcome: execution.verification_outcome ?? 'unknown',
      route_diagnostics: execution.route_diagnostics ?? [],
      evidence_refs: execution.evidence_refs ?? [],
      revisited_state: !observed.isNewState,
    }
    const recorded = typeof options.recordTransition === 'function'
      ? await options.recordTransition(transitionInput)
      : recordTransition(transitionInput)
    transitions.push(recorded.transition)
    evidence.push(recorded.evidence)

    if (currentHashes.state_hash === nextHashes.state_hash) {
      idleRevisits += 1
    } else {
      idleRevisits = 0
    }

    currentSnapshot = nextSnapshot
    currentHashes = nextHashes
    steps += 1

    if (idleRevisits >= maxIdleRevisits) {
      return { registry, queue, transitions, evidence, stopReason: 'max-idle-revisits' }
    }
  }

  return { registry, queue, transitions, evidence, stopReason: 'max-steps' }
}
