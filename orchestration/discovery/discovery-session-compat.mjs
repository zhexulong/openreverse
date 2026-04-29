import path from 'node:path'

import { readCurrentPacketPair } from '../../evidence/readers/current-packet-pair-reader.mjs'
import { createArtifactStore } from '../../evidence/store/artifact-store.mjs'
import {
  readTurnIndex,
} from './discovery-session-checkpoints.mjs'
import {
  validateCurrentRuntimeObservation,
  validateCurrentTurnContext,
} from '../runtime/turn-artifact-contracts.mjs'
import {
  validateReadBeforeActSnapshot,
  validateDiscoveryFrontierView,
  validateDiscoverySessionSummary,
  validateDiscoveryStateRegistryView,
  validateDiscoveryTransitionsView,
} from '../runtime/target-agnostic-discovery-contracts.mjs'
import {
  dedupeDiagnostics,
  normalizeDiscoveryStopReason,
} from './discovery-session-shared.mjs'
import { discoverySessionCanonicalRouteId } from '../runtime/packet-contracts.mjs'
import { extractFrontierFromSnapshot } from './frontier-queue.mjs'
import { applyControlPlanePriority } from './supervisor-loop.mjs'

function createRegistryFacade(stateRegistry = {}) {
  const states = Array.isArray(stateRegistry?.states) ? stateRegistry.states : []
  return {
    size() {
      return states.length
    },
    list() {
      return states
    },
  }
}

function createQueueFacade(frontier = {}) {
  const remaining = Array.isArray(frontier?.remaining) ? frontier.remaining : []
  return {
    size() {
      return remaining.length
    },
    list() {
      return remaining
    },
  }
}

function mapProposalToSubmitInput(proposal = {}) {
  return {
    proposalId: proposal.proposalId ?? proposal.proposal_id ?? proposal.action_id,
    requestedLane: proposal.requestedLane ?? proposal.requested_lane,
    actionKind: proposal.actionKind ?? proposal.action_kind,
    targetRef: proposal.targetRef ?? proposal.target_ref,
    payload: proposal.payload ?? {},
    postconditionIntent: proposal.postconditionIntent ?? proposal.postcondition_intent ?? null,
    visualHints: proposal.visualHints ?? proposal.visual_hints ?? [],
    riskClass: proposal.riskClass ?? proposal.risk_class ?? 'low',
  }
}

function createCompatibilityProposal({ frontierItem, step }) {
  if (!frontierItem) {
    return null
  }

  const metadata = frontierItem.metadata ?? {}
  return {
    proposal_id: frontierItem.frontier_id ?? `compat-proposal-${String(step).padStart(4, '0')}`,
    requested_lane: frontierItem.origin === 'visual' ? 'cua' : frontierItem.origin,
    action_kind: frontierItem.action_kind,
    target_ref: frontierItem.target_ref,
    payload: {
      automation_id: metadata.automation_id ?? frontierItem.target_ref ?? null,
      name: metadata.name ?? frontierItem.target_ref ?? null,
      control_type: metadata.control_type ?? null,
      value: metadata.value ?? null,
      direction: metadata.direction ?? null,
    },
    visual_hints: Array.isArray(frontierItem.visual_hints) ? frontierItem.visual_hints : [],
    risk_class: 'low',
  }
}

function isIngressPrerequisiteCandidate(candidate = {}, blockingReasons = []) {
  return candidate?.priority === 'high'
    && ['prerequisite_probe', 'verification_probe'].includes(candidate?.probe_kind)
    && Array.isArray(candidate?.blocker_reason_codes)
    && candidate.blocker_reason_codes.some((code) => blockingReasons.includes(code))
}

function choosePriorityPrerequisiteCandidate(proposalContext = {}) {
  const targetActionability = proposalContext?.controlPlane?.reads?.target_actionability
  if (targetActionability?.runtime_state !== 'blocked') {
    return null
  }

  const candidates = Array.isArray(proposalContext?.sessionDiscoveryModel?.next_probe_candidates)
    ? proposalContext.sessionDiscoveryModel.next_probe_candidates
    : []
  const blockingReasons = Array.isArray(targetActionability?.blocking_reasons)
    ? targetActionability.blocking_reasons
    : []
  const matchingKind = typeof targetActionability?.recommended_probe_kind === 'string'
    ? candidates.find((candidate) => (
      isIngressPrerequisiteCandidate(candidate, blockingReasons)
      && candidate.probe_kind === targetActionability.recommended_probe_kind
    )) ?? null
    : null
  return matchingKind ?? candidates.find((candidate) => isIngressPrerequisiteCandidate(candidate, blockingReasons)) ?? null
}

function normalizeControllerCandidates(controllerCandidates = []) {
  return Array.isArray(controllerCandidates)
    ? controllerCandidates
      .filter((candidate) => candidate && typeof candidate === 'object')
      .map((candidate) => ({
        provider_instance_identity: candidate.provider_instance_identity ?? null,
        controller_transport: candidate.controller_transport ?? 'unknown',
        socket_path: candidate.socket_path ?? candidate.controller_socket_path ?? null,
        endpoint: candidate.endpoint ?? candidate.controller_endpoint ?? null,
        secret: candidate.secret ?? candidate.controller_secret ?? null,
      }))
      .filter((candidate) => typeof candidate.controller_transport === 'string' && candidate.controller_transport.length > 0)
    : []
}

function buildRuntimeOwnedControllerPayload(proposalContext = {}) {
  const controllerResolution = proposalContext?.networkIngressRuntimeState?.controller_resolution
  if (!controllerResolution || typeof controllerResolution !== 'object') {
    return {}
  }

  const controllerCandidates = normalizeControllerCandidates(controllerResolution.controller_candidates)
  if (controllerCandidates.length === 0) {
    return {}
  }

  return {
    provider_instance_identity:
      controllerResolution.provider_instance_identity
      ?? controllerCandidates[0].provider_instance_identity
      ?? null,
    controller_candidates: controllerCandidates,
  }
}

function createCompatibilityProposalFromCandidate(candidate = {}, step, proposalContext = {}) {
  if (!candidate?.probe_id) {
    return null
  }

  const runtimeOwned = candidate.execution_owner === 'runtime_network_provider'
    || candidate.execution_channel === 'network_provider_runtime'
  const runtimeOwnedControllerPayload = runtimeOwned
    ? buildRuntimeOwnedControllerPayload(proposalContext)
    : {}

  return {
    proposal_id: candidate.probe_id,
    requested_lane: runtimeOwned ? 'network_provider_runtime' : 'cua',
    action_kind: runtimeOwned ? 'runtime_probe' : 'probe',
    target_ref: runtimeOwned ? candidate.probe_id : (candidate.target_surface_class ?? candidate.probe_id),
    payload: {
      probe_template: candidate.probe_template ?? null,
      blocked_goal: candidate.blocked_goal ?? null,
      expected_observation: candidate.expected_observation ?? null,
      execution_owner: candidate.execution_owner ?? 'horse_target_side',
      execution_channel: candidate.execution_channel ?? 'target_surface',
      runtime_action_class: candidate.runtime_action_class ?? null,
      ...(candidate.configuration_value ? { value: candidate.configuration_value } : {}),
      ...(candidate.configuration_value_ref ? { value_ref: candidate.configuration_value_ref } : {}),
      blocker_reason_codes: Array.isArray(candidate.blocker_reason_codes) ? [...candidate.blocker_reason_codes] : [],
      source_probe_id: candidate.probe_id,
      summary: candidate.summary,
      ...runtimeOwnedControllerPayload,
    },
    postcondition_intent: candidate.expected_observation ?? candidate.summary ?? null,
    visual_hints: [
      { description: candidate.summary ?? `Run prerequisite probe ${candidate.probe_id}.` },
    ],
    risk_class: 'low',
    step_hint: step ?? null,
  }
}

async function buildCompatibilityRegistryPayload({ store, sessionId, transitionLedger }) {
  const currentObservation = await store.readJson('checkpoints/current-runtime-observation.json')
  const stateEntries = new Map()
  const transitionEntries = Array.isArray(transitionLedger?.transitions) ? transitionLedger.transitions : []

  const upsertState = (stateHash, extra = {}) => {
    if (typeof stateHash !== 'string' || stateHash.length === 0) {
      return
    }
    stateEntries.set(stateHash, {
      state_hash: stateHash,
      ...stateEntries.get(stateHash),
      ...extra,
    })
  }

  for (const transition of transitionEntries) {
    const summaryMatch = typeof transition?.summary === 'string'
      ? transition.summary.match(/^([a-f0-9]+)\s+->\s+([a-f0-9]+)\s+via\s+/i)
      : null
    const actionRefParts = typeof transition?.action_ref === 'string'
      ? transition.action_ref.split(':')
      : []
    upsertState(transition?.from_state_hash ?? summaryMatch?.[1] ?? actionRefParts[0] ?? null)
    upsertState(transition?.to_state_hash ?? summaryMatch?.[2] ?? null)
  }

  upsertState(currentObservation?.hashes?.state_hash, {
    summary: currentObservation?.summary ?? null,
    observation_ref: 'checkpoints/current-runtime-observation.json',
  })

  return {
    session_id: sessionId,
    state_count: stateEntries.size,
    states: [...stateEntries.values()],
  }
}

export function selectCompatibilityProposal(proposalContext) {
  const candidate = choosePriorityPrerequisiteCandidate(proposalContext)
  if (candidate) {
    return createCompatibilityProposalFromCandidate(candidate, proposalContext?.step ?? 1, proposalContext)
  }

  const lastRefusedProposalRef = proposalContext?.currentTurnContext?.current_turn_entry?.outcome_kind === 'refused'
    ? proposalContext.currentTurnContext.current_turn_entry.proposal_ref ?? null
    : null
  const frontier = extractFrontierFromSnapshot(proposalContext?.snapshot ?? {})
    .map((item) => applyControlPlanePriority(item, proposalContext?.controlPlane))
    .sort((left, right) => (right.priority ?? 0) - (left.priority ?? 0))
  return createCompatibilityProposal({
    frontierItem: frontier.find((item) => item.frontier_id !== lastRefusedProposalRef) ?? null,
    step: proposalContext?.step ?? 1,
  })
}

async function buildProposalLoopContext({ store, step }) {
  const {
    sessionPacket,
    turnPacket,
  } = await readCurrentPacketPair({
    artifactsRoot: store.artifactsRoot,
    sessionId: store.sessionId,
  })
  const currentObservation = validateCurrentRuntimeObservation(
    await store.readJson(turnPacket.current_observation_ref),
  )
  const currentTurnContext = validateCurrentTurnContext(
    await store.readJson(turnPacket.current_turn_context_ref),
  )
  const readBeforeActSnapshot = validateReadBeforeActSnapshot(
    await store.readJson(turnPacket.read_before_act_ref),
  )
  const sessionDiscoveryModel = await store.readJson('checkpoints/session-discovery-model.json')
  const stateRegistry = await store.readJson('checkpoints/state-registry.json')
  const networkIngressRuntimeState = await store.readJson('runtime/network-ingress-runtime-state.json')
  return {
    step,
    turnId: currentTurnContext?.next_turn_id ?? sessionPacket.active_turn_id ?? null,
    snapshot: currentObservation?.snapshot ?? null,
    stateHash: currentObservation?.hashes?.state_hash ?? null,
    controlPlane: readBeforeActSnapshot,
    sessionDiscoveryModel,
    networkIngressRuntimeState,
    currentTurnContext,
    registry: createRegistryFacade(stateRegistry),
    sessionPacket,
    turnPacket,
  }
}

async function writeProposalCompatibilityArtifacts({
  store,
  sessionId,
  stopReason,
  runtimeStopReason,
  summaryProviderKind = 'discovery-session',
} = {}) {
  const transitionLedger = await store.readJson('checkpoints/transition-ledger.json')
  const sessionState = await store.readJson('runtime/session-state.json')
  const routeDiagnostics = dedupeDiagnostics(await store.readJson('checkpoints/discovery-route-diagnostics.json') ?? [])
  const turnEntries = await readTurnIndex(store)

  const registryPayload = await buildCompatibilityRegistryPayload({
    store,
    sessionId,
    transitionLedger,
  })
  const frontierPayload = {
    session_id: sessionId,
    remaining: [],
  }
  const transitionsPayload = {
    session_id: sessionId,
    transitions: Array.isArray(transitionLedger?.transitions) ? transitionLedger.transitions : [],
  }
  const summaryPayload = {
    session_id: sessionId,
    provider_kind: summaryProviderKind,
    route_id: discoverySessionCanonicalRouteId,
    stop_reason: stopReason,
    runtime_stop_reason: runtimeStopReason,
    state_count: registryPayload.state_count,
    transition_count: transitionsPayload.transitions.length,
    remaining_frontier_count: 0,
    route_diagnostic_count: routeDiagnostics.length,
    turn_count: turnEntries.length,
    online_discovery_status: 'online_discovery_closed',
    reconciliation_status: 'reconciliation_pending',
    prehook_decision_count: sessionState?.prehook_decision_count ?? 0,
    blocked_action_count: sessionState?.blocked_action_count ?? 0,
  }

  await store.writeJson(
    'checkpoints/discovery-state-registry.json',
    validateDiscoveryStateRegistryView(registryPayload),
    'Discovery state registry',
  )
  await store.writeJson(
    'checkpoints/discovery-frontier.json',
    validateDiscoveryFrontierView(frontierPayload),
    'Remaining discovery frontier',
  )
  await store.writeJson(
    'checkpoints/discovery-transitions.json',
    validateDiscoveryTransitionsView(transitionsPayload),
    'Discovery transition graph',
  )
  await store.writeJson(
    'checkpoints/discovery-summary.json',
    validateDiscoverySessionSummary(summaryPayload),
    'Discovery session summary',
  )

  return {
    registryPayload,
    frontierPayload,
    transitionsPayload,
    routeDiagnostics,
    summaryPayload,
  }
}

export async function runProposalDrivenDiscoverySessionCompat(input = {}, {
  artifactsRoot,
  sessionId,
} = {}) {
  const protocol = await import('./discovery-session-protocol.mjs')
  const resolvedRepoRoot = input.repoRoot ?? process.cwd()
  const resolvedArtifactsRoot = artifactsRoot ?? input.artifactsRoot ?? path.join(resolvedRepoRoot, 'artifacts')
  const resolvedSessionId = sessionId ?? input.sessionId ?? 'openreverse-discovery-session-01'
  const store = await createArtifactStore({ artifactsRoot: resolvedArtifactsRoot, sessionId: resolvedSessionId })
  const started = await protocol.startDiscoverySession({
    ...input,
    repoRoot: resolvedRepoRoot,
    artifactsRoot: resolvedArtifactsRoot,
    sessionId: resolvedSessionId,
  })
  let current = started
  let step = 0
  let stopReason = started.stopReason ?? null
  let runtimeStopReason = started.runtimeStopReason ?? null
  const nextProposal = typeof input.nextProposal === 'function'
    ? input.nextProposal
    : selectCompatibilityProposal

  while (current.status === 'ready_for_proposal') {
    step += 1
    const proposalContext = await buildProposalLoopContext({ store, step })
    const proposal = await nextProposal(proposalContext)
    if (!proposal) {
      runtimeStopReason = typeof input.nextProposal === 'function' ? 'proposal-exhausted' : 'queue-empty'
      stopReason = normalizeDiscoveryStopReason(runtimeStopReason)
      break
    }

    current = await protocol.submitDiscoveryProposal({
      ...input,
      repoRoot: resolvedRepoRoot,
      artifactsRoot: resolvedArtifactsRoot,
      sessionId: resolvedSessionId,
      ...mapProposalToSubmitInput(proposal),
    })
    stopReason = current.stopReason ?? stopReason
    runtimeStopReason = current.runtimeStopReason ?? runtimeStopReason

    if (current.status === 'proposal_rejected') {
      runtimeStopReason = 'proposal-lane-not-allowed'
      stopReason = normalizeDiscoveryStopReason(runtimeStopReason)
      break
    }
  }

  const finalized = await protocol.finalizeDiscoverySession({
    ...input,
    repoRoot: resolvedRepoRoot,
    artifactsRoot: resolvedArtifactsRoot,
    sessionId: resolvedSessionId,
    ...(stopReason ? { stopReason } : {}),
    ...(runtimeStopReason ? { runtimeStopReason } : {}),
  })
  const compatibility = await writeProposalCompatibilityArtifacts({
    store,
    sessionId: resolvedSessionId,
    stopReason: finalized.stopReason,
    runtimeStopReason: finalized.runtimeStopReason,
    summaryProviderKind: finalized.providerKind,
  })

  return {
    sessionId: resolvedSessionId,
    routeId: discoverySessionCanonicalRouteId,
    providerKind: finalized.providerKind ?? 'discovery-session',
    artifactRoot: finalized.artifactRoot,
    registry: createRegistryFacade(compatibility.registryPayload),
    queue: createQueueFacade(compatibility.frontierPayload),
    transitions: compatibility.transitionsPayload.transitions,
    evidence: [],
    routeDiagnostics: compatibility.routeDiagnostics,
    summary: compatibility.summaryPayload,
    disposition: finalized.disposition,
    bundle: finalized.bundle,
    stopReason: finalized.stopReason,
    runtimeStopReason: finalized.runtimeStopReason,
  }
}
