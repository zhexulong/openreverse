import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { aggregateEvidence } from '../../evidence/bundles/six-layer-aggregator.mjs'
import {
  readNetworkIngressState,
  writeNetworkIngressState,
} from '../../evidence/checkpoints/network-ingress-state.mjs'
import {
  readIngressProviderProbeState,
  writeIngressProviderProbeState,
} from '../../evidence/checkpoints/ingress-provider-probe-state.mjs'
import {
  readProxyIngressStatusState,
  writeProxyIngressStatusState,
} from '../../evidence/checkpoints/proxy-ingress-status-state.mjs'
import { writeDiscoveryLedgers } from '../../evidence/ledgers/discovery-ledger-writer.mjs'
import {
  discoveryFindingSchema,
  validateCurrentGraphDeltaView,
  validateDiscoveryPromotionDecision,
  validateSurfaceCatalogCandidateQueue,
  validateSurfaceCatalogCandidateReview,
  validateTargetDesignHypotheses,
  validateTargetKnowledgeIndex,
  validateTargetWorkflowModel,
} from '../../evidence/ledgers/ledger-contracts.mjs'
import {
  validateArtifactIndex,
  validateBundle,
  validateClaimResult,
  validateReviewAssessment,
} from '../../mcp/contracts/validators.mjs'
import { createDiagnosticEnvelope } from '../../mcp/providers/diagnostic-envelope.mjs'
import { loadVerificationClaimSpecs } from '../specs/verification-surface-catalog-source.mjs'
import { recordTransition } from '../discovery/transition-recorder.mjs'
import {
  buildCurrentTurnContext,
  persistCurrentPhase,
  persistCurrentTurnContext,
  readCurrentObservation,
  readTurnIndex,
  syncCurrentPacketPair,
} from '../discovery/discovery-session-checkpoints.mjs'
import { createRuntimeOwnedActionResolver } from './runtime-owned-action-resolution.mjs'
import { createRuntimeOwnedBrokerObservation } from './runtime-owned-broker-observation.mjs'
import { classifyDiscoveryReadinessReason } from './discovery-readiness-classification.mjs'
import {
  actionIntentSchema,
  finalizeSessionIntentSchema,
  observationIntentSchema,
  preflightIntentSchema,
  reviewDiscoveryFindingIntentSchema,
  startSessionIntentSchema,
  startupFailureIntentSchema,
  upsertTargetDesignHypothesisIntentSchema,
  upsertTargetWorkflowIntentSchema,
  updateSurfaceCatalogCandidateIntentSchema,
  verifiedTransitionIntentSchema,
} from './session-mutation-intent-schemas.mjs'
import { resolveSessionContract } from './session-contract-resolution.mjs'
import {
  finalizeRuntimeVerification,
  summarizeRuntimeDisposition,
} from './runtime-finalization-helpers.mjs'
import { reviewRuntimeClaim } from './runtime-claim-review-helper.mjs'
import { reconcileSessionFindings as reconcileSessionFindingsImpl } from './reconcile-session-findings.mjs'
import { runCampaignSynthesis as runCampaignSynthesisImpl } from './run-campaign-synthesis.mjs'
import { classifySurfacePolicy } from './boundary-policy.mjs'
import { decidePreHook } from './prehook-decision.mjs'
import { createSecretIngressRecord } from './secret-ingress.mjs'
import { discoverySessionCanonicalRouteId } from './packet-contracts.mjs'
import {
  validateIngressProviderProbe,
  validateNetworkIngress,
} from './network-ingress-contract.mjs'
import {
  proxyIngressCapabilityIds,
  validateProxyIngressStatus,
} from './proxy-ingress-prerequisite-contract.mjs'
import {
  validateContradictionSet,
  validateHypothesisSet,
  validateOpenQuestionSet,
  validateProtocolClusters,
  validateSessionDiscoveryModel,
  validateStateFamilies,
  validateTransitionMotifs,
  validateWorkflowSkeleton,
} from './target-agnostic-discovery-contracts.mjs'
import {
  buildTurnArtifactPaths,
  validateTurnExecution,
  validateTurnFindings,
  validateTurnIndex,
  validateTurnManifest,
  validateTurnObservation,
  validateTurnOutcome,
  validateTurnPreHook,
  validateTurnProposal,
  validateTurnRefusal,
  validateTurnTransition,
  validateTurnVerification,
} from './turn-artifact-contracts.mjs'
import { sessionDiscoveryModelSections } from './target-agnostic-discovery-contracts.mjs'

const defaultSpecsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'specs')
const networkIngressRuntimeStatePath = 'runtime/network-ingress-runtime-state.json'

function sanitizeArtifactName(value) {
  return String(value).replace(/[^a-zA-Z0-9._-]+/g, '-')
}

function uniqueStringValues(...groups) {
  return [...new Set(groups.flat().filter((value) => typeof value === 'string' && value.length > 0))]
}

function normalizeIngressControllerCandidates(controllerCandidates = []) {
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

function normalizeControllerResolutionState(controllerResolution = null) {
  if (!controllerResolution || typeof controllerResolution !== 'object') {
    return null
  }

  const controllerCandidates = normalizeIngressControllerCandidates(controllerResolution.controller_candidates)
  if (controllerCandidates.length === 0) {
    return null
  }

  return {
    provider_kind: controllerResolution.provider_kind ?? null,
    provider_instance_identity:
      controllerResolution.provider_instance_identity
      ?? controllerCandidates[0].provider_instance_identity
      ?? null,
    controller_candidates: controllerCandidates,
  }
}

function hasOwn(objectValue, key) {
  return Object.prototype.hasOwnProperty.call(objectValue ?? {}, key)
}

function mergeNetworkIngressRuntimeState(existingRuntimeState = null, nextRuntimeState = null) {
  const existing = existingRuntimeState && typeof existingRuntimeState === 'object'
    ? existingRuntimeState
    : {}
  const next = nextRuntimeState && typeof nextRuntimeState === 'object'
    ? nextRuntimeState
    : {}

  return {
    restore_context: hasOwn(next, 'restore_context')
      ? (next.restore_context ?? null)
      : (existing.restore_context ?? null),
    controller_resolution: hasOwn(next, 'controller_resolution')
      ? normalizeControllerResolutionState(next.controller_resolution)
      : normalizeControllerResolutionState(existing.controller_resolution),
  }
}

function resolveRuntimeOwnedIngressProviderPayload({
  actionRequest = {},
  runtimeState = null,
  ingressProviderProbe = null,
} = {}) {
  const payload = actionRequest?.payload && typeof actionRequest.payload === 'object' && !Array.isArray(actionRequest.payload)
    ? actionRequest.payload
    : {}
  const controllerResolution = runtimeState?.controller_resolution
  const controllerCandidates = normalizeIngressControllerCandidates(
    payload.controllerCandidates
    ?? payload.controller_candidates
    ?? controllerResolution?.controller_candidates
    ?? [],
  )
  const providerInstanceIdentity =
    payload.providerInstanceIdentity
    ?? ingressProviderProbe?.provider_instance_identity
    ?? payload.provider_instance_identity
    ?? controllerResolution?.provider_instance_identity
    ?? null
  const restorePath =
    payload.restorePath
    ?? payload.restore_path
    ?? runtimeState?.restore_context?.restore_path
    ?? null

  return {
    ...payload,
    ...(restorePath ? { restorePath } : {}),
    ...(providerInstanceIdentity ? { providerInstanceIdentity } : {}),
    ...(controllerCandidates.length > 0 ? { controllerCandidates } : {}),
    ...(
      payload.socketPath == null
      && payload.socket_path == null
      && payload.controller_socket_path == null
      && controllerCandidates.length === 1
      && typeof controllerCandidates[0].socket_path === 'string'
      && controllerCandidates[0].socket_path.length > 0
        ? { socketPath: controllerCandidates[0].socket_path }
        : {}
    ),
    ...(
      payload.endpoint == null
      && payload.controller_endpoint == null
      && controllerCandidates.length === 1
      && typeof controllerCandidates[0].endpoint === 'string'
      && controllerCandidates[0].endpoint.length > 0
        ? { endpoint: controllerCandidates[0].endpoint }
        : {}
    ),
    ...(
      payload.secret == null
      && payload.controller_secret == null
      && controllerCandidates.length === 1
      && typeof controllerCandidates[0].secret === 'string'
      && controllerCandidates[0].secret.length > 0
        ? { secret: controllerCandidates[0].secret }
        : {}
    ),
  }
}

function inferVerificationBasis(execution = {}) {
  if (typeof execution?.verification_basis === 'string' && execution.verification_basis.length > 0) {
    return execution.verification_basis
  }

  if (execution?.execution_provider === 'uia-action-provider') {
    return 'execute_action_plus_host_verify'
  }

  return null
}

function readRuntimeErrorMessage(error) {
  if (error instanceof Error && typeof error.message === 'string' && error.message.trim()) {
    return error.message.trim()
  }
  if (typeof error === 'string' && error.trim()) {
    return error.trim()
  }
  return String(error)
}

function isRecoveredRouteDiagnostic(entry = {}) {
  if (entry?.category === 'uia-fallback') {
    return entry?.fallback_outcome === 'recovered'
  }
  return entry?.outcome === 'recovered'
}

function summarizeRouteDiagnostic(entry = {}) {
  switch (entry?.category) {
    case 'uia-fallback':
      return `Fallback did not recover from ${entry.reason_code}.`
    case 'lane-verdict':
      return `Requested lane ${entry.primary_provider} was not usable: ${entry.reason_code}.`
    case 'prehook-refusal':
      return `Pre-hook prevented execution: ${entry.reason_code}.`
    default:
      return `Route diagnostic recorded ${entry.reason_code}.`
  }
}

function buildKnowledgePrefix(targetRef) {
  return `knowledge/${sanitizeArtifactName(targetRef.target_class)}/${sanitizeArtifactName(targetRef.target_identity)}/${sanitizeArtifactName(targetRef.target_version)}`
}

function buildSynthesisIntermediates({
  sessionId,
  runContract = null,
  observations = [],
  transitions = [],
  claimResults = [],
  discoveryFindings = [],
  routeGaps = [],
  routeDiagnostics = [],
} = {}) {
  const hypothesisEntries = [
    ...discoveryFindings.map((finding) => ({
      hypothesis_id: finding.finding_id,
      summary: finding.summary,
      evidence_refs: Array.isArray(finding.evidence_refs) ? finding.evidence_refs : [],
      transition_refs: Array.isArray(finding.transition_refs) ? finding.transition_refs : [],
      source_kind: 'discovery-finding',
      intermediate_ref: `checkpoints/hypothesis-set.json#${finding.finding_id}`,
    })),
    ...routeGaps.map((gap, index) => ({
      hypothesis_id: `gap-hypothesis-${index + 1}`,
      summary: gap.summary,
      evidence_refs: gap.evidence_refs ?? [],
      transition_refs: gap.transition_refs ?? [],
      source_kind: 'route-gap',
      intermediate_ref: `checkpoints/hypothesis-set.json#gap-hypothesis-${index + 1}`,
    })),
    ...routeDiagnostics
      .filter((entry) => !isRecoveredRouteDiagnostic(entry))
      .map((entry, index) => ({
        hypothesis_id: `route-diagnostic-hypothesis-${index + 1}`,
        summary: summarizeRouteDiagnostic(entry),
        evidence_refs: entry.evidence_refs ?? [],
        transition_refs: [],
        source_kind: 'route-diagnostic',
        intermediate_ref: `checkpoints/hypothesis-set.json#route-diagnostic-hypothesis-${index + 1}`,
      })),
  ]

  const contradictionEntries = [
    ...claimResults
      .filter((claim) => claim.status === 'contradicted')
      .map((claim) => ({
        contradiction_id: `claim-${claim.claim_id}`,
        summary: claim.rationale,
        evidence_refs: claim.evidence_refs ?? [],
        related_claim_ids: [claim.claim_id],
        source_kind: 'claim-result',
      })),
    ...discoveryFindings
      .filter((finding) => finding.status === 'contradicted')
      .map((finding) => ({
        contradiction_id: `finding-${finding.finding_id}`,
        summary: finding.summary,
        evidence_refs: finding.evidence_refs ?? [],
        related_claim_ids: finding.related_claim_ids ?? [],
        source_kind: 'discovery-finding',
      })),
  ]

  const openQuestionEntries = [
    ...discoveryFindings.flatMap((finding) => (
      (finding.open_questions ?? []).map((question, index) => ({
        question_id: `${finding.finding_id}-q${index + 1}`,
        question,
        evidence_refs: finding.evidence_refs ?? [],
        transition_refs: finding.transition_refs ?? [],
        source_kind: 'discovery-finding',
      }))
    )),
    ...claimResults.flatMap((claim) => (
      (claim.followup_probes ?? []).map((probe, index) => ({
        question_id: `${claim.claim_id}-followup-${index + 1}`,
        question: `Follow-up probe required: ${probe}`,
        evidence_refs: claim.evidence_refs ?? [],
        transition_refs: [],
        source_kind: 'claim-followup',
      }))
    )),
  ]

  const stateFamilyEntries = observations.map((observation) => ({
    state_family_id: `state-family-${sanitizeArtifactName(observation.observation_id)}`,
    summary: observation.summary ?? `Observed state ${observation.observation_id}`,
    observation_refs: [observation.observation_id],
    evidence_refs: observation.evidence_refs ?? [],
  }))

  const transitionMotifEntries = transitions.map((transition) => ({
    transition_motif_id: `transition-motif-${sanitizeArtifactName(transition.transition_id)}`,
    summary: transition.summary ?? `Observed transition ${transition.transition_id}`,
    transition_refs: [transition.transition_id],
    evidence_refs: transition.evidence_refs ?? [],
    action_refs: transition.action_ref ? [transition.action_ref] : [],
    verification_outcomes: transition.verification_outcome ? [transition.verification_outcome] : [],
  }))

  const workflowTransitionRefs = transitions
    .map((transition) => transition.transition_id)
    .filter((transitionId) => typeof transitionId === 'string' && transitionId.length > 0)
  const workflowEvidenceRefs = [...new Set([
    ...claimResults.flatMap((claim) => claim.evidence_refs ?? []),
    ...discoveryFindings.flatMap((finding) => finding.evidence_refs ?? []),
    ...observations.flatMap((observation) => observation.evidence_refs ?? []),
  ])]
  const workflowCheckpointEntries = [
    {
      checkpoint_id: 'workflow-entry',
      summary: `Session-local workflow skeleton for ${runContract?.workflow_id ?? 'unknown-workflow'}.`,
      required_claim_ids: runContract?.contract_snapshots?.workflow_family?.required_claim_ids ?? [],
      transition_refs: workflowTransitionRefs,
      evidence_refs: workflowEvidenceRefs,
      finding_ids: discoveryFindings
        .map((finding) => finding.finding_id)
        .filter((findingId) => typeof findingId === 'string' && findingId.length > 0),
    },
  ]

  const protocolClusterEntries = discoveryFindings
    .filter((finding) => (
      finding.finding_kind === 'emergent_protocol_feature'
      || (finding.related_capability_ids ?? []).some((capabilityId) => (
        typeof capabilityId === 'string' && capabilityId.startsWith('protocol.')
      ))
    ))
    .map((finding) => ({
      protocol_cluster_id: `protocol-cluster-${sanitizeArtifactName(finding.finding_id)}`,
      summary: finding.summary,
      related_capability_ids: finding.related_capability_ids ?? [],
      evidence_refs: finding.evidence_refs ?? [],
      transition_refs: finding.transition_refs ?? [],
      source_finding_ids: [finding.finding_id],
    }))

  return {
    state_families: {
      session_id: sessionId,
      entries: stateFamilyEntries,
    },
    transition_motifs: {
      session_id: sessionId,
      entries: transitionMotifEntries,
    },
    workflow_skeleton: {
      session_id: sessionId,
      workflow_id: runContract?.workflow_id ?? null,
      pack_id: runContract?.pack_id ?? null,
      checkpoints: workflowCheckpointEntries,
    },
    protocol_clusters: {
      session_id: sessionId,
      entries: protocolClusterEntries,
    },
    hypothesis_set: {
      session_id: sessionId,
      entries: hypothesisEntries,
    },
    contradiction_set: {
      session_id: sessionId,
      entries: contradictionEntries,
    },
    open_question_set: {
      session_id: sessionId,
      entries: openQuestionEntries,
    },
  }
}

function uniqueEntriesById(entries, idKey) {
  const seen = new Set()
  const result = []
  for (const entry of entries) {
    const id = entry?.[idKey]
    if (typeof id !== 'string' || seen.has(id)) {
      continue
    }
    seen.add(id)
    result.push(entry)
  }
  return result
}

function requiresProxyRequestSendSurface(runContract = null) {
  return runContract?.network_prerequisites?.requires_proxy_request_send_surface === true
}

function buildTargetActionabilityReminder({ proposal = {}, executionContext = {} } = {}) {
  const targetActionability = executionContext?.controlPlane?.reads?.target_actionability
  if (targetActionability?.runtime_state !== 'blocked') {
    return null
  }

  const reasonCodes = Array.isArray(targetActionability?.blocking_reasons)
    ? targetActionability.blocking_reasons.filter((value) => typeof value === 'string' && value.length > 0)
    : []
  if (!reasonCodes.some((code) => code.startsWith('proxy_ingress_'))) {
    return null
  }

  const nextProbeCandidates = Array.isArray(executionContext?.sessionDiscoveryModel?.next_probe_candidates)
    ? executionContext.sessionDiscoveryModel.next_probe_candidates
    : []
  const relevantCandidates = nextProbeCandidates.filter((candidate) => (
    candidate?.priority === 'high'
    && typeof candidate?.probe_id === 'string'
    && (
      targetActionability?.recommended_probe_kind == null
      || candidate?.probe_kind === targetActionability.recommended_probe_kind
    )
    && Array.isArray(candidate?.blocker_reason_codes)
    && candidate.blocker_reason_codes.some((code) => reasonCodes.includes(code))
  ))
  const recommendedCandidateRefs = relevantCandidates
    .map((candidate) => candidate.probe_id)
    .filter((value) => typeof value === 'string' && value.length > 0)
  const proposalRefs = uniqueStringValues(
    proposal?.proposal_id,
    proposal?.payload?.source_probe_id,
  )
  if (proposalRefs.some((value) => recommendedCandidateRefs.includes(value))) {
    return null
  }

  const blockedGoal = targetActionability?.blocked_goal ?? null
  const isPushingBlockedGoal = proposal?.action_kind !== 'probe'
    || proposal?.payload?.blocked_goal === blockedGoal
  if (!isPushingBlockedGoal) {
    return null
  }

  return {
    reminder_kind: 'target_actionability_guidance',
    severity: 'advisory',
    reason_codes: reasonCodes,
    blocked_goal: blockedGoal,
    recommended_probe_kind: targetActionability?.recommended_probe_kind ?? null,
    recommended_candidate_refs: recommendedCandidateRefs,
    remediation_class: 'configure_target_proxy_ingress',
    release_state_threshold: 'observed_endpoint_applied',
  }
}

function hasObservedProxyCapability(discoveryFindings = [], capabilityId) {
  return discoveryFindings.some((finding) => (
    Array.isArray(finding?.related_capability_ids)
    && finding.related_capability_ids.includes(capabilityId)
    && typeof finding.status === 'string'
    && finding.status !== 'contradicted'
  ))
}

function hasVerifiedProxyCapability(capabilityEntries = [], capabilityId) {
  return capabilityEntries.some((entry) => (
    entry?.capability_id === capabilityId
    && entry?.status === 'verified'
  ))
}

function deriveProxyIngressStatus({
  runContract = null,
  discoveryFindings = [],
  capabilityEntries = [],
  existingStatus = null,
} = {}) {
  if (!requiresProxyRequestSendSurface(runContract) && !existingStatus) {
    return null
  }

  if (
    hasObservedProxyCapability(discoveryFindings, proxyIngressCapabilityIds.ingress_verified)
    || hasVerifiedProxyCapability(capabilityEntries, proxyIngressCapabilityIds.ingress_verified)
  ) {
    return validateProxyIngressStatus({
      ingress_family: 'explicit_proxy_ingress',
      state: 'verified',
      blocking_reasons: [],
      activation_requirements: [],
      verification_status: 'verified',
      source: 'session_runtime',
    })
  }

  if (
    hasObservedProxyCapability(discoveryFindings, proxyIngressCapabilityIds.endpoint_applied)
    || hasVerifiedProxyCapability(capabilityEntries, proxyIngressCapabilityIds.endpoint_applied)
  ) {
    return validateProxyIngressStatus({
      ingress_family: 'explicit_proxy_ingress',
      state: 'observed_endpoint_applied',
      blocking_reasons: ['proxy_ingress_verification_pending'],
      activation_requirements: [],
      verification_status: 'not_verified',
      source: 'session_runtime',
    })
  }

  if (
    hasObservedProxyCapability(discoveryFindings, proxyIngressCapabilityIds.configuration_surface)
    || hasVerifiedProxyCapability(capabilityEntries, proxyIngressCapabilityIds.configuration_surface)
  ) {
    return validateProxyIngressStatus({
      ingress_family: 'explicit_proxy_ingress',
      state: 'observed_configuration_surface',
      blocking_reasons: ['proxy_ingress_activation_required'],
      activation_requirements: ['apply_session_proxy_endpoint_to_target'],
      verification_status: 'not_verified',
      source: 'session_runtime',
    })
  }

  if (existingStatus) {
    return validateProxyIngressStatus({
      ...existingStatus,
      source: 'session_runtime',
    })
  }

  return validateProxyIngressStatus({
    ingress_family: 'explicit_proxy_ingress',
    state: 'activation_required',
    blocking_reasons: ['proxy_ingress_activation_required'],
    activation_requirements: ['configure_target_to_use_session_proxy_endpoint'],
    verification_status: 'not_verified',
    source: 'session_runtime',
  })
}

function buildExplicitProxyNetworkIngressFromStatus({
  proxyIngressStatus,
  existingNetworkIngress = null,
  preflight = null,
  source = 'session_runtime',
} = {}) {
  if (!proxyIngressStatus) {
    return null
  }

  const existingProxyEndpoint = existingNetworkIngress?.proxy_endpoint ?? null
  const preflightProxyEndpoint = preflight?.network_ingress?.proxy_endpoint
    ?? (preflight?.proxy_path?.proxy_endpoint
      ? {
        host: preflight.proxy_path.proxy_endpoint.host,
        port: preflight.proxy_path.proxy_endpoint.port,
      }
      : null)
  const proxyEndpoint = preflightProxyEndpoint ?? existingProxyEndpoint
  if (!proxyEndpoint?.host || !proxyEndpoint?.port) {
    return existingNetworkIngress
  }

  return validateNetworkIngress({
    ingress_kind: 'explicit_proxy_ingress',
    activation_state: proxyIngressStatus.state,
    verification_status: proxyIngressStatus.verification_status,
    reason_codes: [...proxyIngressStatus.blocking_reasons],
    scope_mode: existingNetworkIngress?.scope_mode ?? preflight?.network_ingress?.scope_mode ?? 'proxy_configuration_surface',
    scope_target: existingNetworkIngress?.scope_target ?? preflight?.network_ingress?.scope_target ?? null,
    target_hints: existingNetworkIngress?.target_hints ?? preflight?.network_ingress?.target_hints ?? {},
    proxy_endpoint: proxyEndpoint,
    trust_preconditions: existingNetworkIngress?.trust_preconditions ?? preflight?.network_ingress?.trust_preconditions ?? {},
    exclusion_set: existingNetworkIngress?.exclusion_set ?? preflight?.network_ingress?.exclusion_set ?? [],
    restore_strategy: existingNetworkIngress?.restore_strategy ?? preflight?.network_ingress?.restore_strategy ?? 'target_owned_manual_restore',
    source,
    activation_requirements: [...proxyIngressStatus.activation_requirements],
  })
}

function deriveNetworkIngressState({
  runContract = null,
  preflight = null,
  discoveryFindings = [],
  capabilityEntries = [],
  existingNetworkIngress = null,
  existingProxyIngressStatus = null,
} = {}) {
  if (existingNetworkIngress?.ingress_kind === 'external_managed_ingress') {
    return existingNetworkIngress
  }

  if (!requiresProxyRequestSendSurface(runContract) && !existingNetworkIngress) {
    return null
  }

  const proxyIngressStatus = deriveProxyIngressStatus({
    runContract,
    discoveryFindings,
    capabilityEntries,
    existingStatus: existingProxyIngressStatus,
  })

  return buildExplicitProxyNetworkIngressFromStatus({
    proxyIngressStatus,
    existingNetworkIngress,
    preflight,
    source: 'session_runtime',
  })
}

function deriveExternalManagedProbeStatus(probe = {}) {
  if (Array.isArray(probe.reason_codes) && probe.reason_codes.length > 0) {
    return 'degraded'
  }
  if (probe.shared_control_plane_reuse === 'bounded_overlay_injection_verified') {
    return 'write_path_verified'
  }
  if (probe.controller_transport && probe.controller_transport !== 'unknown') {
    return 'read_path_verified'
  }
  return 'probe_required'
}

function deriveExternalManagedActivationState({
  existingNetworkIngress = null,
  probeStatus,
} = {}) {
  if (existingNetworkIngress?.activation_state === 'overlay_applied') {
    return 'overlay_applied'
  }
  if (existingNetworkIngress?.activation_state === 'verified' || existingNetworkIngress?.verification_status === 'verified') {
    return 'verified'
  }
  if (probeStatus === 'write_path_verified') {
    return 'provider_ready'
  }
  if (probeStatus === 'degraded') {
    return 'degraded'
  }
  return 'activation_required'
}

function deriveExternalManagedReasonCodes({
  existingNetworkIngress = null,
  ingressProviderProbe = null,
  probeStatus,
} = {}) {
  if (Array.isArray(ingressProviderProbe?.reason_codes) && ingressProviderProbe.reason_codes.length > 0) {
    return [...ingressProviderProbe.reason_codes]
  }
  if (probeStatus === 'read_path_verified' || probeStatus === 'write_path_verified') {
    return ['external_managed_ingress_overlay_activation_required']
  }
  if (probeStatus === 'degraded') {
    return ['external_managed_ingress_probe_degraded']
  }
  if (Array.isArray(existingNetworkIngress?.reason_codes) && existingNetworkIngress.reason_codes.length > 0) {
    return [...existingNetworkIngress.reason_codes]
  }
  return ['external_managed_ingress_probe_required']
}

function applyIngressProviderProbeToNetworkIngress({
  existingNetworkIngress = null,
  ingressProviderProbe = null,
} = {}) {
  if (
    !existingNetworkIngress
    || existingNetworkIngress.ingress_kind !== 'external_managed_ingress'
    || !ingressProviderProbe
  ) {
    return existingNetworkIngress
  }

  const probeStatus = deriveExternalManagedProbeStatus(ingressProviderProbe)
  const activationState = deriveExternalManagedActivationState({
    existingNetworkIngress,
    probeStatus,
  })
  const reasonCodes = deriveExternalManagedReasonCodes({
    existingNetworkIngress,
    ingressProviderProbe,
    probeStatus,
  })

  return validateNetworkIngress({
    ...existingNetworkIngress,
    source: 'session_runtime',
    activation_state: activationState,
    provider_mode: ingressProviderProbe.provider_mode,
    controller_transport: ingressProviderProbe.controller_transport,
    probe_status: probeStatus,
    shared_data_plane_reuse: ingressProviderProbe.shared_data_plane_reuse,
    shared_control_plane_reuse: ingressProviderProbe.shared_control_plane_reuse,
    route_control_confidence: ingressProviderProbe.route_control_confidence,
    reason_codes: reasonCodes,
  })
}

function buildNetworkIngressCandidates({
  runContract = null,
  networkIngress = null,
  preflight = null,
} = {}) {
  if (!networkIngress) {
    return []
  }

  if (networkIngress.ingress_kind === 'external_managed_ingress') {
    if (
      networkIngress.activation_state === 'verified'
      || networkIngress.verification_status === 'verified'
    ) {
      return []
    }
    if (networkIngress.activation_state === 'overlay_applied') {
      return []
    }

    const requiresDiscoverProbe = (
      networkIngress.probe_status === 'probe_required'
      || networkIngress.controller_transport === 'unknown'
    )
    return [{
      probe_id: requiresDiscoverProbe
        ? 'ingress-provider-probe-discover'
        : 'ingress-provider-probe-activate-overlay',
      summary: requiresDiscoverProbe
        ? 'Ask the runtime network provider to discover and verify the external-managed ingress control plane.'
        : 'Ask the runtime network provider to activate the bounded external-managed ingress overlay.',
      probe_kind: 'prerequisite_probe',
      blocked_goal: 'request_send_and_capture',
      unblocks_lane: 'proxy',
      blocker_reason_codes: [...networkIngress.reason_codes],
      execution_owner: 'runtime_network_provider',
      execution_channel: 'network_provider_runtime',
      runtime_action_class: requiresDiscoverProbe ? 'provider_probe' : 'provider_overlay_activate',
      probe_template: requiresDiscoverProbe
        ? 'ingress-provider-probe-discover'
        : 'ingress-provider-probe-activate-overlay',
      expected_observation: requiresDiscoverProbe
        ? 'external_managed_ingress_provider_probe_recorded'
        : 'external_managed_ingress_overlay_applied',
      priority: 'high',
    }]
  }

  if (
    !requiresProxyRequestSendSurface(runContract)
    || networkIngress.activation_state === 'verified'
    || networkIngress.activation_state === 'observed_endpoint_applied'
  ) {
    return []
  }

  const proxyEndpoint = preflight?.proxy_path?.proxy_endpoint ?? null

  if (networkIngress.activation_state === 'activation_required') {
    return [{
      probe_id: 'proxy-ingress-prereq-locate-config-surface',
      summary: 'Locate a target surface that can configure the session proxy endpoint.',
      probe_kind: 'prerequisite_probe',
      blocked_goal: 'request_send_and_capture',
      unblocks_lane: 'proxy',
      blocker_reason_codes: [...networkIngress.reason_codes],
      execution_owner: 'horse_target_side',
      execution_channel: 'target_surface',
      target_surface_class: 'proxy_configuration_surface',
      probe_template: 'locate_surface',
      expected_observation: 'proxy_configuration_surface_observed',
      priority: 'high',
    }]
  }

  if (networkIngress.activation_state === 'observed_configuration_surface') {
    return [{
      probe_id: 'proxy-ingress-prereq-configure-endpoint',
      summary: 'Configure the target to use the session proxy endpoint.',
      probe_kind: 'prerequisite_probe',
      blocked_goal: 'request_send_and_capture',
      unblocks_lane: 'proxy',
      blocker_reason_codes: [...networkIngress.reason_codes],
      execution_owner: 'horse_target_side',
      execution_channel: 'target_surface',
      target_surface_class: 'proxy_configuration_control',
      probe_template: 'configure_value',
      expected_observation: 'proxy_endpoint_value_applied',
      ...(proxyEndpoint ? { configuration_value: proxyEndpoint } : {}),
      ...(proxyEndpoint ? { configuration_value_ref: 'checkpoints/preflight.json#/proxy_path/proxy_endpoint' } : {}),
      priority: 'high',
    }]
  }

  return []
}

function buildSessionDiscoveryModel({
  sessionId,
  runContract = null,
  claimResults = [],
  discoveryFindings = [],
  capabilityEntries = [],
  networkIngress = null,
  proxyIngressStatus = null,
  preflight = null,
} = {}) {
  function toCandidateClaimMaturityFromFindingStatus(status) {
    if (['observed', 'reproduced', 'verified', 'contradicted'].includes(status)) {
      return status
    }
    return 'candidate'
  }

  function toCandidateClaimMaturityFromClaimStatus(status) {
    if (status === 'satisfied') return 'verified'
    if (status === 'contradicted') return 'contradicted'
    if (status === 'insufficient-evidence') return 'observed'
    return 'candidate'
  }

  function normalizeCapabilityHypothesisStatus(status) {
    if (status === 'verified' || status === 'contradicted' || status === 'blocked' || status === 'partially_verified') {
      return status
    }
    if (status === 'reproduced') {
      return 'partially_verified'
    }
    return 'observed'
  }

  const surfaceFindings = discoveryFindings
    .filter((finding) => finding.finding_kind === 'state_family')
    .map((finding) => ({ ...finding }))
  const interactionFindings = discoveryFindings
    .filter((finding) => finding.finding_kind !== 'state_family')
    .map((finding) => ({ ...finding }))
  const capabilityEntryById = new Map(capabilityEntries.map((entry) => [entry.capability_id, entry]))
  const candidateClaimById = new Map()
  for (const finding of discoveryFindings) {
    for (const claimId of finding.related_claim_ids ?? []) {
      if (typeof claimId !== 'string' || claimId.length === 0) {
        continue
      }
      const existing = candidateClaimById.get(claimId) ?? {
        claim_id: claimId,
        source_finding_ids: [],
        status: 'candidate',
        maturity: toCandidateClaimMaturityFromFindingStatus(finding.status),
        summary: finding.summary,
      }
      existing.source_finding_ids = uniqueStringValues(existing.source_finding_ids, [finding.finding_id])
      existing.status = 'candidate'
      existing.maturity = toCandidateClaimMaturityFromFindingStatus(finding.status)
      if (typeof existing.summary !== 'string' || existing.summary.length === 0) {
        existing.summary = finding.summary
      }
      candidateClaimById.set(claimId, existing)
    }
  }
  for (const claim of claimResults) {
    const existing = candidateClaimById.get(claim.claim_id) ?? {
      claim_id: claim.claim_id,
      source_finding_ids: [],
      status: claim.status,
      maturity: toCandidateClaimMaturityFromClaimStatus(claim.status),
      summary: claim.rationale,
    }
    existing.status = claim.status
    existing.maturity = toCandidateClaimMaturityFromClaimStatus(claim.status)
    existing.summary = claim.rationale
    candidateClaimById.set(claim.claim_id, existing)
  }
  const candidateClaims = [...candidateClaimById.values()]

  const claimStates = uniqueEntriesById(claimResults.map((claim) => ({
    claim_id: claim.claim_id,
    status: claim.status,
    claim_level: claim.claim_level,
    confidence: claim.confidence,
    evidence_refs: claim.evidence_refs ?? [],
    rationale: claim.rationale,
    issues: claim.issues ?? [],
    followup_probes: claim.followup_probes ?? [],
  })), 'claim_id')

  const capabilityHypothesisById = new Map()
  for (const finding of discoveryFindings) {
    const directCapabilityIds = (finding.related_capability_ids ?? []).filter((capabilityId) => (
      typeof capabilityId === 'string' && capabilityId.length > 0
    ))
    for (const capabilityId of directCapabilityIds) {
      const existing = capabilityHypothesisById.get(capabilityId) ?? {
        capability_id: capabilityId,
        source_finding_ids: [],
        source_claim_ids: [],
        status: normalizeCapabilityHypothesisStatus(capabilityEntryById.get(capabilityId)?.status ?? finding.status),
        maturity: normalizeCapabilityHypothesisStatus(capabilityEntryById.get(capabilityId)?.status ?? finding.status),
        summary: finding.summary,
      }
      existing.source_finding_ids = uniqueStringValues(existing.source_finding_ids, [finding.finding_id])
      existing.source_claim_ids = uniqueStringValues(
        existing.source_claim_ids,
        (finding.related_claim_ids ?? []).filter((claimId) => typeof claimId === 'string'),
      )
      existing.status = normalizeCapabilityHypothesisStatus(capabilityEntryById.get(capabilityId)?.status ?? finding.status)
      existing.maturity = existing.status
      capabilityHypothesisById.set(capabilityId, existing)
    }
  }
  for (const [capabilityId, capabilityEntry] of capabilityEntryById.entries()) {
    const existing = capabilityHypothesisById.get(capabilityId) ?? {
      capability_id: capabilityId,
      source_finding_ids: [],
      source_claim_ids: [],
      status: normalizeCapabilityHypothesisStatus(capabilityEntry.status),
      maturity: normalizeCapabilityHypothesisStatus(capabilityEntry.status),
      summary: capabilityEntry.notes?.[0] ?? `Capability hypothesis for ${capabilityId}.`,
    }
    existing.status = normalizeCapabilityHypothesisStatus(capabilityEntry.status)
    existing.maturity = existing.status
    existing.source_claim_ids = uniqueStringValues(existing.source_claim_ids, capabilityEntry.supporting_claims ?? [])
    capabilityHypothesisById.set(capabilityId, existing)
  }
  const capabilityHypotheses = [...capabilityHypothesisById.values()]

  const openQuestions = discoveryFindings.flatMap((finding) => (
    (finding.open_questions ?? []).map((question, index) => ({
      question_id: `${finding.finding_id}-q${index + 1}`,
      question,
      source_finding_id: finding.finding_id,
    }))
  ))

  const contradictions = discoveryFindings
    .filter((finding) => finding.status === 'contradicted')
    .map((finding) => ({ ...finding }))

  const nextProbeCandidates = uniqueEntriesById([
    ...buildNetworkIngressCandidates({
      runContract,
      networkIngress,
      preflight,
    }),
    ...claimResults.flatMap((claim) => (
      (claim.followup_probes ?? []).map((probe, index) => ({
        probe_id: `${claim.claim_id}-followup-${index + 1}`,
        summary: probe,
        source_claim_id: claim.claim_id,
      }))
    )),
    ...openQuestions.map((question) => ({
      probe_id: question.question_id,
      summary: question.question,
      source_finding_id: question.source_finding_id,
    })),
  ], 'probe_id')

  const workflowHypotheses = runContract?.workflow_id
    ? [{
        workflow_id: runContract.workflow_id,
        summary: runContract.objective_sketch?.summary ?? 'Session workflow objective.',
        source: 'run_contract',
        source_finding_ids: discoveryFindings.map((finding) => finding.finding_id),
        maturity: claimResults.some((claim) => claim.status === 'satisfied')
          ? 'partially_verified'
          : discoveryFindings.length > 0
            ? 'observed'
            : 'seeded',
      }]
    : []
  const stateHypotheses = uniqueEntriesById(surfaceFindings.map((finding) => ({
    state_id: finding.finding_id,
    summary: finding.summary,
    source_finding_ids: [finding.finding_id],
    maturity: finding.status,
  })), 'state_id')

  return {
    session_id: sessionId,
    pack_id: runContract?.pack_id ?? null,
    target_hint: runContract?.target_hint ?? null,
    objective_sketch: runContract?.objective_sketch ?? null,
    budget: runContract?.budget ?? null,
    surface_findings: surfaceFindings,
    interaction_findings: interactionFindings,
    candidate_claims: candidateClaims,
    claim_states: claimStates,
    capability_hypotheses: capabilityHypotheses,
    workflow_hypotheses: workflowHypotheses,
    state_hypotheses: stateHypotheses,
    open_questions: openQuestions,
    contradictions,
    network_ingress_ref: 'checkpoints/network-ingress-state.json',
    network_ingress_summary: networkIngress,
    next_probe_candidates: nextProbeCandidates,
    section_names: [...sessionDiscoveryModelSections],
  }
}

function toVerificationStatusFromClaim(status) {
  if (status === 'satisfied') return 'verified'
  if (status === 'contradicted') return 'contradicted'
  if (status === 'escalate') return 'blocked'
  return 'inconclusive'
}

function deriveVerificationEntries(claimResults = [], discoveryFindings = []) {
  const timestamp = new Date().toISOString()
  return claimResults.map((claim) => ({
    claim_id: claim.claim_id,
    status: toVerificationStatusFromClaim(claim.status),
    evidence_refs: claim.evidence_refs,
    transition_refs: discoveryFindings
      .filter((finding) => (finding.related_claim_ids ?? []).includes(claim.claim_id))
      .flatMap((finding) => finding.transition_refs ?? []),
    confidence: claim.confidence,
    last_updated_at: timestamp,
    open_questions: claim.issues ?? [],
  }))
}

function deriveCapabilityEntries(verificationEntries = [], discoveryFindings = [], claimSpecs = new Map()) {
  const coverage = new Map()

  for (const finding of discoveryFindings) {
    for (const capabilityId of finding.related_capability_ids ?? []) {
      const current = coverage.get(capabilityId) ?? {
        capability_id: capabilityId,
        status: 'seen',
        supporting_claims: [],
        supporting_states: [],
        supporting_transition_refs: [],
        notes: [],
      }
      current.status = current.status === 'verified' ? current.status : 'partially_verified'
      current.supporting_transition_refs.push(...(finding.transition_refs ?? []))
      current.notes.push(finding.summary)
      coverage.set(capabilityId, current)
    }
  }

  for (const entry of verificationEntries) {
    const capabilityId = claimSpecs.get(entry.claim_id)?.capability_id
    if (!capabilityId) {
      continue
    }
    if (!coverage.has(capabilityId)) {
      coverage.set(capabilityId, {
        capability_id: capabilityId,
        status: entry.status === 'verified' ? 'verified' : 'seen',
        supporting_claims: [entry.claim_id],
        supporting_states: [],
        supporting_transition_refs: entry.transition_refs,
        notes: [],
      })
      continue
    }

    const current = coverage.get(capabilityId)
    current.supporting_claims.push(entry.claim_id)
    current.supporting_transition_refs.push(...entry.transition_refs)
    if (entry.status === 'verified') {
      current.status = 'verified'
    }
  }

  return [...coverage.values()]
}

function toDiscoveryFindingFromEvidence(entry) {
  if (entry?.kind !== 'discovery-finding' || !isObject(entry.details)) {
    return null
  }
  return discoveryFindingSchema.parse({
    ...entry.details,
    evidence_refs: Array.isArray(entry.details.evidence_refs) ? entry.details.evidence_refs : [entry.id].filter(Boolean),
    transition_refs: Array.isArray(entry.details.transition_refs) ? entry.details.transition_refs : [],
    related_claim_ids: Array.isArray(entry.details.related_claim_ids) ? entry.details.related_claim_ids : [],
    related_capability_ids: Array.isArray(entry.details.related_capability_ids) ? entry.details.related_capability_ids : [],
    open_questions: Array.isArray(entry.details.open_questions) ? entry.details.open_questions : [],
  })
}

async function persistEvidenceEntry(store, entry) {
  await store.writeJson(`evidence/${sanitizeArtifactName(entry.id)}.json`, entry, entry.summary)
}

function upsertTargetKnowledgeFinding(index, finding, decision) {
  const existingEntry = index.findings.find((entry) => entry.lineage_ref === decision.lineage_ref)
  const nextSourceSessionIds = new Set([
    ...(existingEntry?.source_session_ids ?? []),
    decision.source_session_id,
  ])
  const nextSourceDecisionIds = new Set([
    ...(existingEntry?.source_decision_ids ?? []),
    decision.decision_id,
  ])
  const nextSupportingEvidenceRefs = new Set([
    ...(existingEntry?.supporting_evidence_refs ?? []),
    ...(decision.supporting_evidence_refs ?? []),
  ])
  const nextSupportingTransitionRefs = new Set([
    ...(existingEntry?.supporting_transition_refs ?? []),
    ...(decision.supporting_transition_refs ?? []),
  ])
  const nextEntry = {
    knowledge_entry_id: decision.knowledge_entry_id,
    entry_kind: 'finding',
    lineage_ref: decision.lineage_ref,
    finding_id: finding.finding_id,
    title: finding.title,
    summary: finding.summary,
    status: finding.status,
    reproducibility: finding.reproducibility,
    blast_radius: finding.blast_radius,
    cross_run_recurrence: nextSourceSessionIds.size,
    source_decision_ids: [...nextSourceDecisionIds],
    source_session_ids: [...nextSourceSessionIds],
    supporting_evidence_refs: [...nextSupportingEvidenceRefs],
    supporting_transition_refs: [...nextSupportingTransitionRefs],
    open_questions: Array.isArray(finding.open_questions) ? [...finding.open_questions] : [],
  }

  return [
    ...index.findings.filter((entry) => entry.lineage_ref !== decision.lineage_ref),
    nextEntry,
  ]
}

function upsertTargetWorkflow(workflows = [], workflow) {
  return [
    ...workflows.filter((entry) => entry.workflow_id !== workflow.workflow_id),
    workflow,
  ]
}

function upsertTargetDesignHypothesis(designHypotheses = [], designHypothesis) {
  return [
    ...designHypotheses.filter((entry) => entry.hypothesis_id !== designHypothesis.hypothesis_id),
    designHypothesis,
  ]
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function persistTargetKnowledgeArtifacts(store, knowledgePrefix, index) {
  await store.writeGlobalJson(
    `${knowledgePrefix}/target-knowledge-index.json`,
    validateTargetKnowledgeIndex(index),
  )
  await store.writeGlobalJson(
    `${knowledgePrefix}/target-workflow-model.json`,
    validateTargetWorkflowModel({
      target_id: index.target_id,
      version: index.version,
      workflows: index.workflows,
    }),
  )
  await store.writeGlobalJson(
    `${knowledgePrefix}/target-design-hypotheses.json`,
    validateTargetDesignHypotheses({
      target_id: index.target_id,
      version: index.version,
      design_hypotheses: index.design_hypotheses,
    }),
  )
}

async function readExistingTargetKnowledgeArtifacts(store, knowledgePrefix) {
  const existingIndexValue = await store.readGlobalJson(`${knowledgePrefix}/target-knowledge-index.json`)
  const existingWorkflowValue = await store.readGlobalJson(`${knowledgePrefix}/target-workflow-model.json`)
  const existingDesignHypothesesValue = await store.readGlobalJson(`${knowledgePrefix}/target-design-hypotheses.json`)

  const existingIndex = existingIndexValue ? validateTargetKnowledgeIndex(existingIndexValue) : null
  const existingWorkflowModel = existingWorkflowValue ? validateTargetWorkflowModel(existingWorkflowValue) : null
  const existingDesignHypotheses = existingDesignHypothesesValue
    ? validateTargetDesignHypotheses(existingDesignHypothesesValue)
    : null

  return {
    findings: existingIndex?.findings ?? [],
    workflows: existingIndex?.workflows ?? existingWorkflowModel?.workflows ?? [],
    design_hypotheses: existingIndex?.design_hypotheses ?? existingDesignHypotheses?.design_hypotheses ?? [],
  }
}

function buildSurfaceCatalogCandidateId(decision) {
  return sanitizeArtifactName(`${decision.source_session_id}-${decision.finding_id}`)
}

function buildCandidateClaimShape(finding) {
  return {
    finding_kind: finding.finding_kind,
    title: finding.title,
    summary: finding.summary,
    status: finding.status,
    reproducibility: finding.reproducibility,
    blast_radius: finding.blast_radius,
    related_claim_ids: finding.related_claim_ids,
  }
}

function resolveCandidateQueueStatusFromPromotionDecision(decision) {
  if (decision.decision === 'accepted') {
    return 'queued'
  }
  return decision.decision
}

function assertLegalSurfaceCatalogCandidateTransition(previousStatus, nextStatus) {
  if (previousStatus === nextStatus) {
    return
  }

  const allowedTransitions = {
    queued: new Set(['in_review', 'accepted', 'rejected', 'deferred']),
    in_review: new Set(['accepted', 'rejected', 'deferred']),
    accepted: new Set([]),
    rejected: new Set([]),
    deferred: new Set([]),
  }

  const allowedNext = allowedTransitions[previousStatus] ?? new Set()
  if (!allowedNext.has(nextStatus)) {
    throw new Error(`Illegal surface catalog candidate transition: ${previousStatus} -> ${nextStatus}`)
  }
}

async function readExistingSurfaceCatalogCandidateQueue(store, knowledgePrefix, targetRef) {
  const existingValue = await store.readGlobalJson(`${knowledgePrefix}/surface-catalog-candidate-queue.json`)
  if (!existingValue) {
    return validateSurfaceCatalogCandidateQueue({
      target_ref: targetRef,
      items: [],
    })
  }
  return validateSurfaceCatalogCandidateQueue(existingValue)
}

function upsertSurfaceCatalogCandidateQueue(queue, decision, finding) {
  const candidateId = buildSurfaceCatalogCandidateId(decision)
  const existingItem = queue.items.find((item) => item.candidate_id === candidateId)
  const supportingEvidenceRefs = new Set([
    ...(existingItem?.supporting_evidence_refs ?? []),
    ...decision.supporting_evidence_refs,
  ])
  const supportingTransitionRefs = new Set([
    ...(existingItem?.supporting_transition_refs ?? []),
    ...decision.supporting_transition_refs,
  ])
  const reviewNotes = new Set([
    ...(existingItem?.review_notes ?? []),
    decision.rationale,
  ])

  return validateSurfaceCatalogCandidateQueue({
    target_ref: decision.target_ref,
    items: [
      ...queue.items.filter((item) => item.candidate_id !== candidateId),
      {
        candidate_id: candidateId,
        finding_id: decision.finding_id,
        source_session_id: decision.source_session_id,
        source_decision_id: decision.decision_id,
        queue_status: resolveCandidateQueueStatusFromPromotionDecision(decision),
        target_ref: decision.target_ref,
        candidate_capability_ids: [...finding.related_capability_ids],
        candidate_claim_shape: buildCandidateClaimShape(finding),
        supporting_evidence_refs: [...supportingEvidenceRefs],
        supporting_transition_refs: [...supportingTransitionRefs],
        review_notes: [...reviewNotes],
        updated_at: decision.reviewed_at,
      },
    ].sort((left, right) => left.candidate_id.localeCompare(right.candidate_id)),
  })
}

function updateSurfaceCatalogCandidateQueue(queue, review) {
  const existingItem = queue.items.find((item) => item.candidate_id === review.candidate_id)
  if (!existingItem) {
    throw new Error(`Unknown surface catalog candidate: ${review.candidate_id}`)
  }
  if (
    existingItem.target_ref.target_class !== review.target_ref.target_class
    || existingItem.target_ref.target_identity !== review.target_ref.target_identity
    || existingItem.target_ref.target_version !== review.target_ref.target_version
  ) {
    throw new Error(`Surface catalog candidate ${review.candidate_id} target_ref mismatch`)
  }

  assertLegalSurfaceCatalogCandidateTransition(existingItem.queue_status, review.queue_status)

  const supportingEvidenceRefs = new Set([
    ...existingItem.supporting_evidence_refs,
    ...review.supporting_evidence_refs,
  ])
  const supportingTransitionRefs = new Set([
    ...existingItem.supporting_transition_refs,
    ...review.supporting_transition_refs,
  ])
  const reviewNotes = new Set([
    ...existingItem.review_notes,
    review.rationale,
  ])

  return validateSurfaceCatalogCandidateQueue({
    target_ref: queue.target_ref,
    items: [
      ...queue.items.filter((item) => item.candidate_id !== review.candidate_id),
      {
        ...existingItem,
        queue_status: review.queue_status,
        supporting_evidence_refs: [...supportingEvidenceRefs],
        supporting_transition_refs: [...supportingTransitionRefs],
        review_notes: [...reviewNotes],
        updated_at: review.reviewed_at,
      },
    ].sort((left, right) => left.candidate_id.localeCompare(right.candidate_id)),
  })
}

async function readDiscoveryLedgerFromArtifactsRoot(artifactsRoot, sourceSessionId) {
  const filePath = path.join(path.resolve(artifactsRoot), sourceSessionId, 'checkpoints', 'discovery-finding-ledger.json')
  try {
    return JSON.parse(await readFile(filePath, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

function buildPreHookProposal({ actionRequest = {}, executionContext = {} } = {}) {
  const explicitProposal = executionContext.proposal ?? {}
  return {
    proposal_id: explicitProposal.proposal_id
      ?? actionRequest.action_id
      ?? executionContext.frontierItem?.frontier_id
      ?? `proposal-${Date.now()}`,
    action_kind: explicitProposal.action_kind ?? actionRequest.action_kind ?? executionContext.frontierItem?.action_kind ?? null,
    requested_lane: explicitProposal.requested_lane ?? executionContext.frontierItem?.origin ?? 'unknown',
    target_ref: explicitProposal.target_ref ?? actionRequest.target_ref ?? executionContext.frontierItem?.target_ref ?? null,
    payload: explicitProposal.payload ?? actionRequest.payload ?? {},
    postcondition_intent: explicitProposal.postcondition_intent ?? null,
    visual_hints: Array.isArray(explicitProposal.visual_hints) ? explicitProposal.visual_hints : [],
    risk_class: explicitProposal.risk_class ?? 'low',
  }
}

function buildLaneRefusalRecord({
  proposal,
  decision,
  boundaryPolicy,
  evidenceRefs = [],
} = {}) {
  const requestedLane = proposal.requested_lane ?? 'unknown'
  return {
    refused_proposal_ref: proposal.proposal_id,
    requested_lane: requestedLane,
    refusal_code: decision.reason_code,
    blocking_reasons: [decision.reason_code],
    target_ref: proposal.target_ref ?? null,
    action_kind: proposal.action_kind ?? null,
    surface_classification: boundaryPolicy.surface_classification ?? null,
    evidence_refs: [...evidenceRefs],
    refused_at: new Date().toISOString(),
  }
}

export function createSessionMutationRuntime({
  store,
  sessionId = store?.sessionId,
  providerKind = 'unknown',
  rehydrate = false,
  specsRoot = defaultSpecsRoot,
  loadClaimSpecs = loadVerificationClaimSpecs,
} = {}) {
  if (!store) {
    throw new Error('createSessionMutationRuntime requires a store')
  }

  const state = {
    runContract: null,
    preflight: null,
    startupFailure: null,
    discoveryAdapters: {
      observe: null,
      execute: null,
    },
    observations: [],
    evidence: [],
    transitions: [],
    claimResults: [],
    reviews: [],
    discoveryFindings: [],
    preHookDecisions: [],
    laneRefusals: [],
    secretIngressRecords: [],
    turns: [],
    finalDisposition: null,
  }

  function deriveSessionStatus() {
    if (state.finalDisposition) {
      return 'finalized'
    }
    if (state.startupFailure) {
      return 'startup_failed'
    }
    if (
      state.observations.length > 0
      || state.transitions.length > 0
      || state.claimResults.length > 0
      || state.reviews.length > 0
      || state.discoveryFindings.length > 0
      || state.preHookDecisions.length > 0
      || state.laneRefusals.length > 0
      || state.secretIngressRecords.length > 0
      || state.turns.length > 0
      || state.evidence.length > 0
    ) {
      return 'in_progress'
    }
    if (state.preflight) {
      if (state.preflight.status === 'startup_pending') {
        return 'startup_pending'
      }
      return 'preflight_recorded'
    }
    if (state.runContract) {
      return 'startup_pending'
    }
    return 'uninitialized'
  }

  async function rehydrateJsonDirectory(relativeDir, validator, options = {}) {
    const { recursive = true } = options
    let files = []
    try {
      files = await store.listRelativeFiles(relativeDir)
    } catch (error) {
      if (error?.code === 'ENOENT') {
        return []
      }
      throw error
    }
    const entries = []
    for (const relativePath of files) {
      if (!relativePath.endsWith('.json')) {
        continue
      }
      if (!recursive) {
        const relativeSuffix = relativePath.startsWith(`${relativeDir}/`)
          ? relativePath.slice(relativeDir.length + 1)
          : relativePath
        if (relativeSuffix.includes('/')) {
          continue
        }
      }
      const value = await store.readJson(relativePath)
      if (value == null) {
        continue
      }
      entries.push(validator(value))
    }
    return entries
  }

  async function rehydrateState() {
    state.runContract = await store.readJson('checkpoints/run-contract.json')
    state.preflight = await store.readJson('checkpoints/preflight.json')
    state.startupFailure = await store.readJson('checkpoints/startup-failure.json')
    state.finalDisposition = await store.readJson('final/disposition.json')

    const stateRegistry = await store.readJson('checkpoints/state-registry.json')
    state.observations = Array.isArray(stateRegistry?.states)
      ? stateRegistry.states.map((entry) => ({ ...entry }))
      : []

    const transitionLedger = await store.readJson('checkpoints/transition-ledger.json')
    state.transitions = Array.isArray(transitionLedger?.transitions)
      ? transitionLedger.transitions.map((entry) => ({ ...entry }))
      : []

    state.evidence = await rehydrateJsonDirectory('evidence', (entry) => entry, { recursive: false })
    if (state.transitions.length === 0) {
      state.transitions = state.evidence
        .filter((entry) => isObject(entry) && typeof entry.details?.transition_id === 'string')
        .map((entry) => ({
          transition_id: entry.details.transition_id,
          kind: entry.kind ?? 'state-transition',
          summary: entry.summary ?? 'Recorded transition',
          evidence_refs: Array.isArray(entry.details?.evidence_refs) ? entry.details.evidence_refs : [],
        }))
    }
    state.claimResults = await rehydrateJsonDirectory('claims', validateClaimResult)
    state.reviews = await rehydrateJsonDirectory('reviews', validateReviewAssessment)
    const discoveryLedger = await store.readJson('checkpoints/discovery-finding-ledger.json')
    state.discoveryFindings = Array.isArray(discoveryLedger?.findings)
      ? discoveryLedger.findings.map((entry) => discoveryFindingSchema.parse(entry))
      : []
    const preHookLedger = await store.readJson('checkpoints/prehook-decisions.json')
    state.preHookDecisions = Array.isArray(preHookLedger?.entries)
      ? preHookLedger.entries.map((entry) => ({ ...entry }))
      : []
    const secretIngressLedger = await store.readJson('checkpoints/secret-ingress.json')
    state.secretIngressRecords = Array.isArray(secretIngressLedger?.entries)
      ? secretIngressLedger.entries.map((entry) => ({ ...entry }))
      : []
    const turnIndex = await store.readJson('turns/index.json')
    state.turns = Array.isArray(turnIndex?.entries)
      ? turnIndex.entries.map((entry) => ({ ...entry }))
      : []
    state.laneRefusals = await rehydrateJsonDirectory('checkpoints/lane-refusals', (entry) => entry)
    await store.refreshArtifacts()
  }

  async function syncSessionState() {
    await store.writeJson('runtime/session-state.json', {
      session_id: sessionId,
      provider_kind: providerKind,
      session_status: deriveSessionStatus(),
      has_run_contract: state.runContract != null,
      preflight_status: state.preflight?.status ?? null,
      startup_failure_reason: state.startupFailure?.reason_code ?? null,
      observation_count: state.observations.length,
      transition_count: state.transitions.length,
      claim_result_count: state.claimResults.length,
      review_count: state.reviews.length,
      discovery_finding_count: state.discoveryFindings.length,
      prehook_decision_count: state.preHookDecisions.length,
      blocked_action_count: state.laneRefusals.length,
      secret_ingress_count: state.secretIngressRecords.length,
      turn_count: state.turns.length,
      final_outcome: state.finalDisposition?.outcome ?? null,
      updated_at: new Date().toISOString(),
    }, 'Session runtime state')
  }

  async function syncStateRegistry() {
    await store.writeJson('checkpoints/state-registry.json', {
      session_id: sessionId,
      state_count: state.observations.length,
      states: state.observations.map((entry) => ({ ...entry })),
    }, 'Session state registry')
  }

  async function syncTransitionLedger() {
    await store.writeJson('checkpoints/transition-ledger.json', {
      session_id: sessionId,
      transitions: state.transitions.map((entry) => ({ ...entry })),
    }, 'Session transition ledger')
  }

  async function syncPreHookDecisionLedger() {
    await store.writeJson('checkpoints/prehook-decisions.json', {
      session_id: sessionId,
      entries: state.preHookDecisions.map((entry) => ({ ...entry })),
    }, 'Session pre-hook decision ledger')
  }

  async function syncSecretIngressLedger() {
    await store.writeJson('checkpoints/secret-ingress.json', {
      session_id: sessionId,
      entries: state.secretIngressRecords.map((entry) => ({ ...entry })),
    }, 'Session secret ingress ledger')
  }

  async function syncTurnIndex() {
    await store.writeJson('turns/index.json', validateTurnIndex({
      session_id: sessionId,
      entries: state.turns.map((entry) => ({ ...entry })),
    }), 'Session turn index')
  }

  async function syncCurrentGraphDeltaView() {
    const latestTransition = state.transitions[state.transitions.length - 1] ?? null
    await store.writeJson('checkpoints/current-graph-delta-view.json', validateCurrentGraphDeltaView({
      session_id: sessionId,
      transition_count: state.transitions.length,
      recent_transition_ids: state.transitions.slice(-5).map((entry) => entry.transition_id),
      latest_transition: latestTransition ? { ...latestTransition } : null,
    }), 'Current graph delta view')
  }

  async function syncPostRunClosurePhase({
    phase,
    reconciliationStatus = null,
  } = {}) {
    await store.refreshArtifacts()
    const artifacts = new Set(store.listArtifacts().map((artifact) => artifact.path))
    if (!artifacts.has('checkpoints/current-phase.json') && !artifacts.has('checkpoints/current-turn-context.json')) {
      return
    }

    const existingPhase = artifacts.has('checkpoints/current-phase.json')
      ? await store.readJson('checkpoints/current-phase.json')
      : null
    const stopReason = existingPhase?.stop_reason ?? null
    const runtimeStopReason = existingPhase?.runtime_stop_reason ?? null
    const outcome = state.finalDisposition?.outcome ?? existingPhase?.outcome ?? null

    const phaseState = {
      session_id: sessionId,
      phase,
      outcome,
      reconciliation_status: reconciliationStatus,
      stop_reason: stopReason,
      runtime_stop_reason: runtimeStopReason,
    }

    if (artifacts.has('checkpoints/current-phase.json')) {
      await persistCurrentPhase(store, phaseState)
    }

    if (artifacts.has('checkpoints/current-turn-context.json')) {
      const currentObservation = artifacts.has('checkpoints/current-runtime-observation.json')
        ? await readCurrentObservation(store)
        : null
      const turnEntries = artifacts.has('turns/index.json')
        ? await readTurnIndex(store)
        : []
      const currentTurnEntry = turnEntries.at(-1) ?? null
      const readBeforeAct = artifacts.has('checkpoints/read-before-act-snapshot.json')
        ? await store.readJson('checkpoints/read-before-act-snapshot.json')
        : null
      const runContract = state.runContract ?? (
        artifacts.has('checkpoints/run-contract.json')
          ? await store.readJson('checkpoints/run-contract.json')
          : null
      )
      await persistCurrentTurnContext(store, buildCurrentTurnContext({
        sessionId,
        phaseState,
        runContract,
        readBeforeAct,
        currentObservation,
        currentTurnId: currentTurnEntry?.turn_id ?? null,
        currentTurnEntry,
        nextTurnId: null,
        stopReason,
        runtimeStopReason,
      }))
    }
  }

  function buildSessionManifest({ effectiveProviderKind } = {}) {
    const artifacts = new Set(store.listArtifacts().map((artifact) => artifact.path))
    const turnManifestRefs = state.turns
      .map((entry) => entry.manifest_ref)
      .filter((value, index, values) => typeof value === 'string' && value.length > 0 && values.indexOf(value) === index)

    return {
      session_id: sessionId,
      provider_kind: effectiveProviderKind ?? providerKind,
      route_id: discoverySessionCanonicalRouteId,
      run_contract_ref: artifacts.has('checkpoints/run-contract.json') ? 'checkpoints/run-contract.json' : null,
      preflight_ref: artifacts.has('checkpoints/preflight.json') ? 'checkpoints/preflight.json' : null,
      read_before_act_snapshot_ref: artifacts.has('checkpoints/read-before-act-snapshot.json')
        ? 'checkpoints/read-before-act-snapshot.json'
        : null,
      discovery_summary_ref: artifacts.has('checkpoints/discovery-summary.json') ? 'checkpoints/discovery-summary.json' : null,
      reconciliation_status_ref: artifacts.has('checkpoints/reconciliation-status.json')
        ? 'checkpoints/reconciliation-status.json'
        : null,
      campaign_synthesis_status_ref: artifacts.has('checkpoints/campaign-synthesis-status.json')
        ? 'checkpoints/campaign-synthesis-status.json'
        : null,
      turn_index_ref: artifacts.has('turns/index.json') ? 'turns/index.json' : null,
      turn_manifest_refs: turnManifestRefs,
      disposition_ref: 'final/disposition.json',
      summary_ref: 'final/summary.md',
      bundle_ref: 'final/bundle.json',
      artifact_index_ref: 'index.json',
      finalized_at: new Date().toISOString(),
    }
  }

  const initialization = rehydrate ? rehydrateState() : Promise.resolve()
  const claimSpecsPromise = loadClaimSpecs({ specsRoot })

  async function ensureReady() {
    await initialization
  }

  async function resolveDiscoveryFindingForDecision(decision) {
    if (decision.source_session_id === sessionId) {
      const finding = state.discoveryFindings.find((entry) => entry.finding_id === decision.finding_id)
      if (finding) {
        return finding
      }
    }

    const discoveryLedger = await readDiscoveryLedgerFromArtifactsRoot(store.artifactsRoot, decision.source_session_id)
    const finding = discoveryLedger?.findings?.find((entry) => entry.finding_id === decision.finding_id)
    if (!finding) {
      throw new Error(`Cannot promote unknown discovery finding: ${decision.finding_id}`)
    }
    return discoveryFindingSchema.parse(finding)
  }

  async function syncLedgers() {
    await ensureReady()
    const verificationEntries = deriveVerificationEntries(state.claimResults, state.discoveryFindings)
    const claimSpecs = await claimSpecsPromise
    const capabilityEntries = deriveCapabilityEntries(verificationEntries, state.discoveryFindings, claimSpecs)
    const existingNetworkIngress = await readNetworkIngressState({
      artifactsRoot: store.artifactsRoot,
      sessionId: store.sessionId,
    })
    const existingProxyIngressStatus = await readProxyIngressStatusState({
      artifactsRoot: store.artifactsRoot,
      sessionId: store.sessionId,
    })
    const networkIngressState = deriveNetworkIngressState({
      runContract: state.runContract,
      preflight: state.preflight,
      discoveryFindings: state.discoveryFindings,
      capabilityEntries,
      existingNetworkIngress,
      existingProxyIngressStatus,
    })
    const proxyIngressStatus = deriveProxyIngressStatus({
      runContract: state.runContract,
      discoveryFindings: state.discoveryFindings,
      capabilityEntries,
      existingStatus: existingProxyIngressStatus,
    })
    await syncCurrentGraphDeltaView()
    await writeDiscoveryLedgers({
      store,
      verificationEntries,
      discoveryFindings: state.discoveryFindings,
      capabilityEntries,
    })
    if (networkIngressState) {
      await writeNetworkIngressState({
        artifactsRoot: store.artifactsRoot,
        sessionId: store.sessionId,
        state: networkIngressState,
      })
    }
    if (proxyIngressStatus) {
      await writeProxyIngressStatusState({
        artifactsRoot: store.artifactsRoot,
        sessionId: store.sessionId,
        state: proxyIngressStatus,
      })
    }
    await writeSessionDiscoveryModel(capabilityEntries, proxyIngressStatus)
    return {
      verificationEntries,
      capabilityEntries,
      proxyIngressStatus,
    }
  }

  async function writeSessionDiscoveryModel(capabilityEntries = [], proxyIngressStatus = null) {
    const effectiveProxyIngressStatus = proxyIngressStatus ?? await readProxyIngressStatusState({
      artifactsRoot: store.artifactsRoot,
      sessionId: store.sessionId,
    })
    const effectiveNetworkIngress = await readNetworkIngressState({
      artifactsRoot: store.artifactsRoot,
      sessionId: store.sessionId,
    })
    await store.writeJson(
      'checkpoints/session-discovery-model.json',
      validateSessionDiscoveryModel(buildSessionDiscoveryModel({
        sessionId,
        runContract: state.runContract,
        claimResults: state.claimResults,
        discoveryFindings: state.discoveryFindings,
        capabilityEntries,
        networkIngress: effectiveNetworkIngress,
        proxyIngressStatus: effectiveProxyIngressStatus,
        preflight: state.preflight,
      })),
      'Unified session discovery model',
    )
  }

  async function persistIngressProviderProbe(ingressProviderProbe = null) {
    if (!ingressProviderProbe) {
      return null
    }

    const validatedProbe = validateIngressProviderProbe(ingressProviderProbe)
    await writeIngressProviderProbeState({
      artifactsRoot: store.artifactsRoot,
      sessionId: store.sessionId,
      state: validatedProbe,
    })

    const existingNetworkIngress = await readNetworkIngressState({
      artifactsRoot: store.artifactsRoot,
      sessionId: store.sessionId,
    })
    const nextNetworkIngress = applyIngressProviderProbeToNetworkIngress({
      existingNetworkIngress,
      ingressProviderProbe: validatedProbe,
    })
    if (nextNetworkIngress) {
      await writeNetworkIngressState({
        artifactsRoot: store.artifactsRoot,
        sessionId: store.sessionId,
        state: nextNetworkIngress,
      })
    }
    return validatedProbe
  }

  async function readNetworkIngressRuntimeState() {
    return mergeNetworkIngressRuntimeState(null, await store.readJson(networkIngressRuntimeStatePath))
  }

  async function writeNetworkIngressRuntimeState(runtimeState = null) {
    const existingRuntimeState = await readNetworkIngressRuntimeState()
    const nextRuntimeState = mergeNetworkIngressRuntimeState(existingRuntimeState, runtimeState)
    await store.writeJson(
      networkIngressRuntimeStatePath,
      nextRuntimeState,
      'Runtime-owned network ingress state',
    )
    return nextRuntimeState
  }

  async function persistRuntimeOwnedIngressExecution(execution = {}) {
    let persisted = false

    if (execution?.ingress_provider_probe) {
      await persistIngressProviderProbe(execution.ingress_provider_probe)
      persisted = true
    }

    if (execution?.network_ingress) {
      await writeNetworkIngressState({
        artifactsRoot: store.artifactsRoot,
        sessionId: store.sessionId,
        state: validateNetworkIngress(execution.network_ingress),
      })
      persisted = true
    }

    if (Object.prototype.hasOwnProperty.call(execution ?? {}, 'network_ingress_runtime_state')) {
      await writeNetworkIngressRuntimeState(execution.network_ingress_runtime_state)
      persisted = true
    }

    if (persisted) {
      await writeSessionDiscoveryModel()
      await syncSessionState()
    }
  }

  async function persistObservationRecord(snapshot = {}) {
    const validatedSnapshot = observationIntentSchema.parse(snapshot)
    const observationId = validatedSnapshot.observation_id ?? validatedSnapshot.snapshot_id ?? `observation-${Date.now()}`
    const evidence = Array.isArray(validatedSnapshot.evidence) ? validatedSnapshot.evidence : []
    state.observations = [
      ...state.observations.filter((entry) => entry.observation_id !== observationId),
      {
        observation_id: observationId,
        summary: validatedSnapshot.summary ?? 'Recorded observation',
        observed_at: validatedSnapshot.observed_at ?? new Date().toISOString(),
        evidence_refs: evidence
          .map((entry) => entry?.id)
          .filter((entry) => typeof entry === 'string'),
      },
    ]
    state.evidence.push(...evidence)
    for (const entry of evidence) {
      await persistEvidenceEntry(store, entry)
    }
    const emittedDiscoveryFindings = evidence
      .map((entry) => toDiscoveryFindingFromEvidence(entry))
      .filter(Boolean)
    if (emittedDiscoveryFindings.length > 0) {
      const nextDiscoveryFindings = [
        ...state.discoveryFindings.filter(
          (existingFinding) => !emittedDiscoveryFindings.some((finding) => finding.finding_id === existingFinding.finding_id),
        ),
        ...emittedDiscoveryFindings,
      ]
      state.discoveryFindings = nextDiscoveryFindings
      await syncLedgers()
    }
    else {
      await writeSessionDiscoveryModel()
    }
    await syncStateRegistry()
    await syncSessionState()
    return {
      ...validatedSnapshot,
      emitted_discovery_findings: emittedDiscoveryFindings,
    }
  }

  function upsertTurnEntry(turnId, patch = {}) {
    if (!turnId) {
      return null
    }
    const existing = state.turns.find((entry) => entry.turn_id === turnId) ?? { turn_id: turnId }
    const next = {
      ...existing,
      ...patch,
      turn_id: turnId,
    }
    state.turns = [
      ...state.turns.filter((entry) => entry.turn_id !== turnId),
      next,
    ].sort((left, right) => left.turn_id.localeCompare(right.turn_id))
    return next
  }

  async function persistTurnArtifact(turnId, key, value, description) {
    if (!turnId) {
      return null
    }
    const relativePath = buildTurnArtifactPaths(turnId)[key]
    const validatedValue = (() => {
      switch (key) {
        case 'manifest':
          return validateTurnManifest(value)
        case 'observation':
          return validateTurnObservation(value)
        case 'proposal':
          return validateTurnProposal(value)
        case 'prehook':
          return validateTurnPreHook(value)
        case 'execution':
          return validateTurnExecution(value)
        case 'refusal':
          return validateTurnRefusal(value)
        case 'verification':
          return validateTurnVerification(value)
        case 'findings':
          return validateTurnFindings(value)
        case 'transition':
          return validateTurnTransition(value)
        case 'outcome':
          return validateTurnOutcome(value)
        default:
          return value
      }
    })()
    await store.writeJson(relativePath, validatedValue, description)
    return relativePath
  }

  function getTurnEntry(turnId) {
    return state.turns.find((entry) => entry.turn_id === turnId) ?? null
  }

  function getLatestTurnObservationRef(turnId) {
    const candidates = state.turns
      .filter((entry) => entry.turn_id !== turnId && typeof entry.observation_ref === 'string')
      .sort((left, right) => left.turn_id.localeCompare(right.turn_id))
    return candidates.at(-1)?.observation_ref ?? null
  }

  async function syncTurnManifest(turnId) {
    if (!turnId) {
      return null
    }
    const entry = getTurnEntry(turnId)
    if (!entry) {
      return null
    }
    const manifest = validateTurnManifest({
      session_id: sessionId,
      turn_id: turnId,
      action_id: entry.action_id ?? null,
      action_kind: entry.action_kind ?? null,
      target_ref: entry.target_ref ?? null,
      requested_lane: entry.requested_lane ?? null,
      execution_provider: entry.execution_provider ?? null,
      verification_status: entry.verification_status ?? null,
      verification_mode: entry.verification_mode ?? null,
      verification_basis: entry.verification_basis ?? null,
      verification_outcome: entry.verification_outcome ?? null,
      outcome_kind: entry.outcome_kind ?? null,
      route_diagnostic_count: entry.route_diagnostic_count ?? 0,
      finding_count: entry.finding_count ?? 0,
      finding_ids: Array.isArray(entry.finding_ids) ? [...entry.finding_ids] : [],
      evidence_refs: uniqueStringValues(
        entry.observation_evidence_refs ?? [],
        entry.execution_evidence_refs ?? [],
        entry.verification_evidence_refs ?? [],
        entry.findings_evidence_refs ?? [],
        entry.transition_evidence_refs ?? [],
        entry.outcome_evidence_refs ?? [],
      ),
      observation_ref: entry.observation_ref ?? null,
      proposal_ref: entry.proposal_ref ?? null,
      proposal_artifact_ref: entry.proposal_artifact_ref ?? null,
      prehook_ref: entry.prehook_ref ?? null,
      execution_ref: entry.execution_ref ?? null,
      refusal_ref: entry.refusal_ref ?? null,
      verification_ref: entry.verification_ref ?? null,
      findings_ref: entry.findings_ref ?? null,
      transition_ref: entry.transition_ref ?? null,
      outcome_ref: entry.outcome_ref ?? null,
      status: entry.status ?? null,
    })
    const manifestRef = await persistTurnArtifact(turnId, 'manifest', manifest, 'Turn manifest artifact')
    upsertTurnEntry(turnId, {
      manifest_ref: manifestRef,
    })
    return manifestRef
  }

  async function finalizeTurnTracking(turnId) {
    if (!turnId) {
      return null
    }
    await syncTurnManifest(turnId)
    await syncTurnIndex()
    await syncSessionState()
    return getTurnEntry(turnId)
  }

  async function persistTurnObservationArtifact(turnId, snapshot = {}) {
    if (!turnId) {
      return null
    }
    const artifact = validateTurnObservation({
      session_id: sessionId,
      turn_id: turnId,
      observation_id: snapshot.observation_id ?? snapshot.snapshot_id ?? `observation-${Date.now()}`,
      summary: snapshot.summary ?? 'Recorded observation',
      observed_at: snapshot.observed_at ?? new Date().toISOString(),
      previous_observation_ref: getLatestTurnObservationRef(turnId),
      evidence_refs: Array.isArray(snapshot.evidence)
        ? snapshot.evidence.map((entry) => entry?.id).filter((entry) => typeof entry === 'string')
        : [],
      surface_classification: snapshot.surface_classification ?? null,
      target_window: snapshot.target_window ?? null,
      state_hash: snapshot.state_hash ?? null,
      screenshot_ref: snapshot.screenshot_ref ?? null,
    })
    const observationRef = await persistTurnArtifact(turnId, 'observation', artifact, 'Turn observation artifact')
    upsertTurnEntry(turnId, {
      observation_id: artifact.observation_id,
      observation_ref: observationRef,
      observation_evidence_refs: [...artifact.evidence_refs],
    })
    await finalizeTurnTracking(turnId)
    return observationRef
  }

  async function persistTurnProposalArtifact(turnId, actionRequest = {}, proposal = {}) {
    if (!turnId) {
      return null
    }
    const artifact = validateTurnProposal({
      session_id: sessionId,
      turn_id: turnId,
      proposal_id: proposal.proposal_id ?? actionRequest.action_id ?? null,
      requested_lane: proposal.requested_lane ?? null,
      action_id: actionRequest.action_id ?? null,
      action_kind: actionRequest.action_kind ?? null,
      target_ref: actionRequest.target_ref ?? null,
      frontier_id: actionRequest.frontier_id ?? null,
      based_on_observation_ref: getLatestTurnObservationRef(turnId),
      payload: actionRequest.payload ?? proposal.payload ?? {},
      postcondition_intent: proposal.postcondition_intent ?? null,
      visual_hints: Array.isArray(proposal.visual_hints) ? proposal.visual_hints : [],
      risk_class: proposal.risk_class ?? 'low',
    })
    const proposalRef = await persistTurnArtifact(turnId, 'proposal', artifact, 'Turn proposal artifact')
    upsertTurnEntry(turnId, {
      proposal_ref: artifact.proposal_id,
      proposal_artifact_ref: proposalRef,
      requested_lane: artifact.requested_lane,
      action_id: artifact.action_id,
      action_kind: artifact.action_kind,
      target_ref: artifact.target_ref,
      frontier_id: artifact.frontier_id,
    })
    await finalizeTurnTracking(turnId)
    return proposalRef
  }

  async function persistTurnPreHookArtifact(turnId, decision = {}) {
    if (!turnId) {
      return null
    }
    const artifact = validateTurnPreHook({
      session_id: sessionId,
      turn_id: turnId,
      ...decision,
    })
    const prehookRef = await persistTurnArtifact(turnId, 'prehook', artifact, 'Turn pre-hook artifact')
    upsertTurnEntry(turnId, {
      prehook_ref: prehookRef,
    })
    await finalizeTurnTracking(turnId)
    return prehookRef
  }

  async function persistTurnExecutionArtifact(turnId, execution = {}) {
    if (!turnId) {
      return null
    }
    const currentEntry = getTurnEntry(turnId)
    const artifact = validateTurnExecution({
      session_id: sessionId,
      turn_id: turnId,
      execution_provider: execution.execution_provider ?? null,
      verification_outcome: execution.verification_outcome ?? null,
      diagnosis_code: execution.diagnosis_code ?? null,
      diagnosis_summary: execution.diagnosis_summary ?? null,
      targeting_mode: execution.targeting_mode ?? null,
      focus_drift: execution.focus_drift ?? null,
      text_entry_observed: execution.text_entry_observed ?? null,
      verifier_blindspot: execution.verifier_blindspot ?? null,
      host_refused: execution.host_refused ?? null,
      proposal_ref: currentEntry?.proposal_ref ?? null,
      requested_lane: currentEntry?.requested_lane ?? null,
      executed_lane: currentEntry?.requested_lane ?? null,
      before_observation_ref: currentEntry?.observation_ref ?? getLatestTurnObservationRef(turnId),
      verification_ref: currentEntry?.verification_ref ?? null,
      evidence_refs: Array.isArray(execution.evidence_refs) ? execution.evidence_refs : [],
      route_diagnostics: Array.isArray(execution.route_diagnostics) ? execution.route_diagnostics : [],
      executed_at: execution.executed_at ?? new Date().toISOString(),
    })
    const executionRef = await persistTurnArtifact(turnId, 'execution', artifact, 'Turn execution artifact')
    upsertTurnEntry(turnId, {
      execution_ref: executionRef,
      execution_provider: artifact.execution_provider,
      verification_outcome: artifact.verification_outcome,
      route_diagnostic_count: artifact.route_diagnostics.length,
      execution_evidence_refs: [...artifact.evidence_refs],
    })
    await finalizeTurnTracking(turnId)
    return executionRef
  }

  async function persistTurnRefusalArtifact(turnId, refusal = {}) {
    if (!turnId) {
      return null
    }
    const artifact = validateTurnRefusal({
      session_id: sessionId,
      turn_id: turnId,
      ...refusal,
    })
    const refusalRef = await persistTurnArtifact(turnId, 'refusal', artifact, 'Turn refusal artifact')
    upsertTurnEntry(turnId, {
      refusal_ref: refusalRef,
    })
    await finalizeTurnTracking(turnId)
    return refusalRef
  }

  async function persistTurnVerificationArtifact(turnId, verification = {}) {
    if (!turnId) {
      return null
    }
    const currentEntry = getTurnEntry(turnId)
    const artifact = validateTurnVerification({
      session_id: sessionId,
      turn_id: turnId,
      proposal_ref: currentEntry?.proposal_ref ?? null,
      status: verification.status ?? verification.verification_outcome ?? 'not_checked',
      verification_mode: verification.verification_mode ?? 'runtime_execution_outcome',
      verification_basis: verification.verification_basis ?? null,
      diagnosis_code: verification.diagnosis_code ?? null,
      diagnosis_summary: verification.diagnosis_summary ?? null,
      targeting_mode: verification.targeting_mode ?? null,
      focus_drift: verification.focus_drift ?? null,
      text_entry_observed: verification.text_entry_observed ?? null,
      verifier_blindspot: verification.verifier_blindspot ?? null,
      host_refused: verification.host_refused ?? null,
      expected_postcondition: verification.expected_postcondition ?? null,
      observed_effects: Array.isArray(verification.observed_effects) ? verification.observed_effects : [],
      evidence_refs: Array.isArray(verification.evidence_refs) ? verification.evidence_refs : [],
      verified_at: verification.verified_at ?? new Date().toISOString(),
    })
    const verificationRef = await persistTurnArtifact(turnId, 'verification', artifact, 'Turn verification artifact')
    upsertTurnEntry(turnId, {
      verification_ref: verificationRef,
      verification_status: artifact.status,
      verification_mode: artifact.verification_mode,
      verification_basis: artifact.verification_basis ?? null,
      verification_evidence_refs: [...artifact.evidence_refs],
    })
    await finalizeTurnTracking(turnId)
    return verificationRef
  }

  async function persistTurnFindingsArtifact(turnId, findings = []) {
    if (!turnId || findings.length === 0) {
      return null
    }
    const currentArtifact = await store.readJson(buildTurnArtifactPaths(turnId).findings)
    const currentFindings = Array.isArray(currentArtifact?.findings) ? currentArtifact.findings : []
    const nextFindings = [
      ...currentFindings.filter(
        (entry) => !findings.some((finding) => finding.finding_id === entry.finding_id),
      ),
      ...findings.map((finding) => ({
        ...finding,
        session_id: sessionId,
        turn_id: turnId,
      })),
    ]
    const artifact = validateTurnFindings({
      session_id: sessionId,
      turn_id: turnId,
      findings: nextFindings,
    })
    const findingsRef = await persistTurnArtifact(turnId, 'findings', artifact, 'Turn findings artifact')
    upsertTurnEntry(turnId, {
      findings_ref: findingsRef,
      finding_count: nextFindings.length,
      finding_ids: nextFindings
        .map((finding) => finding.finding_id)
        .filter((findingId) => typeof findingId === 'string' && findingId.length > 0),
      findings_evidence_refs: uniqueStringValues(
        ...nextFindings.map((finding) => finding.evidence_refs ?? []),
      ),
    })
    await finalizeTurnTracking(turnId)
    return findingsRef
  }

  async function persistTurnTransitionArtifact(turnId, transition = {}) {
    if (!turnId) {
      return null
    }
    const artifact = validateTurnTransition({
      session_id: sessionId,
      turn_id: turnId,
      ...transition,
    })
    const transitionRef = await persistTurnArtifact(turnId, 'transition', artifact, 'Turn transition artifact')
    upsertTurnEntry(turnId, {
      transition_ref: transitionRef,
      transition_id: artifact.transition_id ?? null,
      transition_evidence_refs: Array.isArray(artifact.evidence_refs) ? [...artifact.evidence_refs] : [],
    })
    await finalizeTurnTracking(turnId)
    return transitionRef
  }

  async function persistTurnOutcomeArtifact(turnId, outcome = {}) {
    if (!turnId) {
      return null
    }
    const artifact = validateTurnOutcome({
      session_id: sessionId,
      turn_id: turnId,
      ...outcome,
    })
    const outcomeRef = await persistTurnArtifact(turnId, 'outcome', artifact, 'Turn outcome artifact')
    upsertTurnEntry(turnId, {
      outcome_ref: outcomeRef,
      status: outcome.outcome_kind ?? null,
      outcome_kind: artifact.outcome_kind ?? null,
      outcome_evidence_refs: Array.isArray(artifact.evidence_refs) ? [...artifact.evidence_refs] : [],
    })
    await finalizeTurnTracking(turnId)
    return outcomeRef
  }

  async function persistActionCheckpoint(actionRequest = {}) {
    const validatedActionRequest = actionIntentSchema.parse(actionRequest)
    await store.writeJson(
      `checkpoints/actions/${sanitizeArtifactName(validatedActionRequest.action_id ?? `action-${Date.now()}`)}.json`,
      validatedActionRequest,
      'Recorded action request',
    )
    await syncSessionState()
    return validatedActionRequest
  }

  async function persistPreHookDecision(decision = {}) {
    const proposalRef = decision.proposal_ref ?? `proposal-${Date.now()}`
    state.preHookDecisions = [
      ...state.preHookDecisions.filter((entry) => entry.proposal_ref !== proposalRef),
      {
        ...decision,
        proposal_ref: proposalRef,
      },
    ]
    await syncPreHookDecisionLedger()
    await syncSessionState()
    return decision
  }

  async function persistLaneRefusal(refusal = {}) {
    const proposalRef = refusal.refused_proposal_ref ?? `proposal-${Date.now()}`
    state.laneRefusals = [
      ...state.laneRefusals.filter((entry) => entry.refused_proposal_ref !== proposalRef),
      {
        ...refusal,
        refused_proposal_ref: proposalRef,
      },
    ]
    await store.writeJson(
      `checkpoints/lane-refusals/${sanitizeArtifactName(proposalRef)}.json`,
      {
        ...refusal,
        refused_proposal_ref: proposalRef,
      },
      'Lane refusal record',
    )
    await syncSessionState()
    return refusal
  }

  async function persistSecretIngressRecord(record = {}) {
    const secretIngressId = record.secret_ingress_id ?? `secret-${Date.now()}`
    state.secretIngressRecords = [
      ...state.secretIngressRecords.filter((entry) => entry.secret_ingress_id !== secretIngressId),
      {
        ...record,
        secret_ingress_id: secretIngressId,
      },
    ]
    await syncSecretIngressLedger()
    await syncSessionState()
    return record
  }

  async function executeRuntimeOwnedObservation({
    observeImpl,
    observationContext = {},
    observationId,
    turnId,
    summary = 'Recorded runtime-owned observation evidence',
    persistGuard = null,
    persistResult = true,
  } = {}) {
    const resolvedObserveImpl = observeImpl ?? state.discoveryAdapters.observe
    if (typeof resolvedObserveImpl !== 'function') {
      throw new Error('openreverse_observe_state requires a configured runtime-owned observation adapter.')
    }
    const observation = await resolvedObserveImpl(observationContext)
    if (typeof persistGuard === 'function') {
      const shouldPersist = await persistGuard({
        observation,
        observationContext,
        observationId,
        turnId,
      })
      if (shouldPersist !== true) {
        return {
          ...observation,
          persistence_skipped: true,
        }
      }
    }
    if (persistResult !== true) {
      return observation
    }
    const emittedEvidence = Array.isArray(observation?.emitted_evidence) ? observation.emitted_evidence : []
    const persistedObservation = await persistObservationRecord({
      observation_id: observationId ?? observation?.sessionId ?? `observation-${Date.now()}`,
      summary,
      ...(observation?.timestamp ? { observed_at: observation.timestamp } : {}),
      evidence: emittedEvidence,
      surface_classification: observation?.surface_classification ?? null,
      target_window: observation?.target_window ?? observation?.targetWindow ?? null,
      state_hash: observation?.state_hash ?? null,
      screenshot_ref: observation?.visual?.screenshotRef ?? observation?.screenshot_ref ?? null,
    })
    await persistTurnObservationArtifact(turnId, persistedObservation)
    await persistTurnFindingsArtifact(turnId, persistedObservation.emitted_discovery_findings ?? [])
    return observation
  }

  async function executeRuntimeOwnedAction({
    executeImpl,
    actionRequest = {},
    executionContext = {},
    observationId,
    turnId,
    summary = 'Recorded runtime-owned execution evidence',
    persistGuard = null,
    preHook = {},
  } = {}) {
    const resolvedExecuteImpl = executeImpl ?? state.discoveryAdapters.execute
    if (typeof resolvedExecuteImpl !== 'function') {
      throw new Error('openreverse_execute_action requires a configured runtime-owned execution adapter for main-path execution.')
    }
    async function shouldPersistTurnMutation(extra = {}) {
      if (typeof persistGuard !== 'function') {
        return true
      }
      return (await persistGuard({
        actionRequest,
        executionContext,
        observationId,
        turnId,
        ...extra,
      })) === true
    }

    async function returnIfPersistenceLost(result = {}, extra = {}) {
      if (await shouldPersistTurnMutation(extra)) {
        return null
      }
      return {
        ...result,
        persistence_skipped: true,
      }
    }

    const validatedActionRequest = await persistActionCheckpoint(actionRequest)
    const proposal = buildPreHookProposal({
      actionRequest: validatedActionRequest,
      executionContext,
    })
    await persistTurnProposalArtifact(turnId, validatedActionRequest, proposal)
    {
      const skippedResult = await returnIfPersistenceLost({
        proposal_ref: proposal.proposal_id ?? null,
      }, {
        phase: 'proposal',
        proposal,
      })
      if (skippedResult) {
        return skippedResult
      }
    }
    const boundaryObservation = {
      surface_classification: preHook.boundaryObservation?.surface_classification ?? 'target_main_window',
      caused_by_target_action: preHook.boundaryObservation?.caused_by_target_action ?? false,
      policy_allows_system_dialog: preHook.boundaryObservation?.policy_allows_system_dialog ?? false,
    }
    const boundaryPolicy = classifySurfacePolicy(boundaryObservation)
    const secretIngress = preHook.secretIngress
      ? createSecretIngressRecord({
        sessionId,
        turnId,
        kind: preHook.secretIngress.kind,
        deliveryTarget: preHook.secretIngress.deliveryTarget,
        consumedByPreHookRef: proposal.proposal_id,
        evidenceRefs: preHook.evidenceRefs ?? [],
      })
      : null

    let preHookDecision = decidePreHook({
      proposal,
      boundaryScope: boundaryPolicy.scope === 'out_of_scope' ? 'out_of_scope' : 'in_scope',
      highImpactAction: preHook.highImpactAction ?? null,
      requiresSecretRedaction: preHook.requiresSecretRedaction === true,
      evidenceRefs: preHook.evidenceRefs ?? [],
    })
    if (boundaryPolicy.scope === 'conditional_scope') {
      preHookDecision = {
        ...preHookDecision,
        decision: 'confirm',
        reason_code: boundaryPolicy.reason_code,
      }
    }
    const targetActionabilityReminder = buildTargetActionabilityReminder({
      proposal,
      executionContext,
    })
    const persistedPreHookDecision = await persistPreHookDecision({
      ...preHookDecision,
      ...(targetActionabilityReminder ? { reminder: targetActionabilityReminder } : {}),
      proposal_ref: proposal.proposal_id,
      requested_lane: proposal.requested_lane,
      surface_classification: boundaryPolicy.surface_classification,
      scope: boundaryPolicy.scope,
      boundary_reason_code: boundaryPolicy.reason_code,
      requires_secret_kind: secretIngress?.kind ?? null,
    })
    await persistTurnPreHookArtifact(turnId, persistedPreHookDecision)
    {
      const skippedResult = await returnIfPersistenceLost({
        proposal_ref: proposal.proposal_id ?? null,
        prehook_decision: persistedPreHookDecision,
      }, {
        phase: 'prehook',
        proposal,
        prehookDecision: persistedPreHookDecision,
      })
      if (skippedResult) {
        return skippedResult
      }
    }

    if (secretIngress) {
      await persistSecretIngressRecord(secretIngress)
      {
        const skippedResult = await returnIfPersistenceLost({
          proposal_ref: proposal.proposal_id ?? null,
          prehook_decision: persistedPreHookDecision,
          secret_ingress: secretIngress,
        }, {
          phase: 'prehook-secret-ingress',
          proposal,
          prehookDecision: persistedPreHookDecision,
          secretIngress,
        })
        if (skippedResult) {
          return skippedResult
        }
      }
    }

    if (persistedPreHookDecision.decision === 'block' || persistedPreHookDecision.decision === 'confirm') {
      const skippedResult = await returnIfPersistenceLost({
        proposal_ref: proposal.proposal_id ?? null,
        prehook_decision: persistedPreHookDecision,
        ...(secretIngress ? { secret_ingress: secretIngress } : {}),
      }, {
        phase: 'prehook-refusal',
        proposal,
        prehookDecision: persistedPreHookDecision,
        secretIngress,
      })
      if (skippedResult) {
        return skippedResult
      }
      const laneRefusal = await persistLaneRefusal(buildLaneRefusalRecord({
        proposal,
        decision: persistedPreHookDecision,
        boundaryPolicy,
        evidenceRefs: preHook.evidenceRefs ?? [],
      }))
      await persistTurnRefusalArtifact(turnId, laneRefusal)
      const routeDiagnostic = createDiagnosticEnvelope({
        sessionId,
        routeId: proposal.proposal_id,
        category: 'prehook-refusal',
        primaryProvider: proposal.requested_lane ?? 'unknown',
        triggerType: 'prehook',
        reasonCode: laneRefusal.refusal_code,
        reasonMessage: `Pre-hook ${persistedPreHookDecision.decision} prevented execution.`,
        outcome: 'not-attempted',
        timestamp: laneRefusal.refused_at,
        evidenceRefs: laneRefusal.evidence_refs,
      })
      await persistTurnOutcomeArtifact(turnId, {
        outcome_kind: 'refused',
        refusal_code: laneRefusal.refusal_code,
        verification_outcome: 'blocked',
        route_diagnostics: [routeDiagnostic],
        decided_at: persistedPreHookDecision.decided_at ?? null,
      })
      await persistTurnVerificationArtifact(turnId, {
        status: 'blocked',
        verification_mode: 'prehook_refusal',
        evidence_refs: laneRefusal.evidence_refs,
        verified_at: laneRefusal.refused_at,
      })
      return {
        execution_provider: 'runtime-prehook',
        verification_outcome: 'blocked',
        route_diagnostics: [routeDiagnostic],
        evidence_refs: laneRefusal.evidence_refs,
        prehook_decision: persistedPreHookDecision,
        lane_refusal: laneRefusal,
        ...(secretIngress ? { secret_ingress: secretIngress } : {}),
        stop_reason: persistedPreHookDecision.decision === 'confirm'
          ? 'prehook-confirm-required'
          : 'prehook-blocked',
      }
    }

    const execution = await resolvedExecuteImpl(executionContext)
    {
      const skippedResult = await returnIfPersistenceLost({
        ...execution,
        prehook_decision: persistedPreHookDecision,
        ...(secretIngress ? { secret_ingress: secretIngress } : {}),
      }, {
        phase: 'execute-result',
        proposal,
        prehookDecision: persistedPreHookDecision,
        secretIngress,
        execution,
      })
      if (skippedResult) {
        return skippedResult
      }
    }
    const verificationBasis = inferVerificationBasis(execution)
    const emittedEvidence = Array.isArray(execution?.emitted_evidence) ? execution.emitted_evidence : []
    if (emittedEvidence.length > 0) {
      const persistedObservation = await persistObservationRecord({
        observation_id: observationId ?? validatedActionRequest.action_id ?? `execution-${Date.now()}`,
        summary,
        ...(execution?.executed_at ? { observed_at: execution.executed_at } : {}),
        evidence: emittedEvidence,
      })
      await persistTurnFindingsArtifact(turnId, persistedObservation.emitted_discovery_findings ?? [])
      {
        const skippedResult = await returnIfPersistenceLost({
          ...execution,
          prehook_decision: persistedPreHookDecision,
          ...(secretIngress ? { secret_ingress: secretIngress } : {}),
        }, {
          phase: 'execution-evidence',
          proposal,
          prehookDecision: persistedPreHookDecision,
          secretIngress,
          execution,
        })
        if (skippedResult) {
          return skippedResult
        }
      }
    }

    if (execution?.lane_refusal) {
      {
        const skippedResult = await returnIfPersistenceLost({
          ...execution,
          prehook_decision: persistedPreHookDecision,
          ...(secretIngress ? { secret_ingress: secretIngress } : {}),
        }, {
          phase: 'lane-refusal',
          proposal,
          prehookDecision: persistedPreHookDecision,
          secretIngress,
          execution,
        })
        if (skippedResult) {
          return skippedResult
        }
      }
      const laneRefusal = await persistLaneRefusal({
        ...execution.lane_refusal,
        refused_proposal_ref: execution.lane_refusal.refused_proposal_ref ?? proposal.proposal_id,
        requested_lane: execution.lane_refusal.requested_lane ?? proposal.requested_lane,
        target_ref: execution.lane_refusal.target_ref ?? proposal.target_ref ?? null,
        action_kind: execution.lane_refusal.action_kind ?? proposal.action_kind ?? null,
        evidence_refs: Array.isArray(execution.lane_refusal.evidence_refs)
          ? execution.lane_refusal.evidence_refs
          : (Array.isArray(execution?.evidence_refs) ? execution.evidence_refs : []),
        refused_at: execution.lane_refusal.refused_at ?? execution.executed_at ?? new Date().toISOString(),
      })
      await persistTurnRefusalArtifact(turnId, laneRefusal)
      await persistTurnVerificationArtifact(turnId, {
        status: 'blocked',
        verification_mode: 'lane_refusal',
        verification_basis: verificationBasis,
        diagnosis_code: execution?.diagnosis_code ?? null,
        diagnosis_summary: execution?.diagnosis_summary ?? null,
        targeting_mode: execution?.targeting_mode ?? null,
        focus_drift: execution?.focus_drift ?? null,
        text_entry_observed: execution?.text_entry_observed ?? null,
        verifier_blindspot: execution?.verifier_blindspot ?? null,
        host_refused: execution?.host_refused ?? null,
        expected_postcondition: execution?.expected_postcondition ?? null,
        observed_effects: Array.isArray(execution?.observed_effects) ? execution.observed_effects : [],
        evidence_refs: Array.isArray(execution?.evidence_refs) ? execution.evidence_refs : [],
        verified_at: laneRefusal.refused_at,
      })
      await persistTurnOutcomeArtifact(turnId, {
        outcome_kind: 'refused',
        refusal_code: laneRefusal.refusal_code,
        verification_outcome: 'blocked',
        evidence_refs: Array.isArray(execution?.evidence_refs) ? execution.evidence_refs : [],
        route_diagnostics: Array.isArray(execution?.route_diagnostics) ? execution.route_diagnostics : [],
        decided_at: laneRefusal.refused_at,
      })
      return {
        ...execution,
        lane_refusal: laneRefusal,
        prehook_decision: persistedPreHookDecision,
        ...(secretIngress ? { secret_ingress: secretIngress } : {}),
      }
    }

    {
      const skippedResult = await returnIfPersistenceLost({
        ...execution,
        prehook_decision: persistedPreHookDecision,
        ...(secretIngress ? { secret_ingress: secretIngress } : {}),
      }, {
        phase: 'execution-success',
        proposal,
        prehookDecision: persistedPreHookDecision,
        secretIngress,
        execution,
      })
      if (skippedResult) {
        return skippedResult
      }
    }
    await persistTurnVerificationArtifact(turnId, {
      status: execution?.verification_outcome ?? 'not_checked',
      verification_mode: 'execution_result',
      verification_basis: verificationBasis,
      diagnosis_code: execution?.diagnosis_code ?? null,
      diagnosis_summary: execution?.diagnosis_summary ?? null,
      targeting_mode: execution?.targeting_mode ?? null,
      focus_drift: execution?.focus_drift ?? null,
      text_entry_observed: execution?.text_entry_observed ?? null,
      verifier_blindspot: execution?.verifier_blindspot ?? null,
      host_refused: execution?.host_refused ?? null,
      expected_postcondition: execution?.expected_postcondition ?? null,
      observed_effects: Array.isArray(execution?.observed_effects) ? execution.observed_effects : [],
      evidence_refs: Array.isArray(execution?.evidence_refs) ? execution.evidence_refs : [],
      verified_at: execution?.executed_at ?? null,
    })
    await persistTurnExecutionArtifact(turnId, execution)
    await persistTurnOutcomeArtifact(turnId, {
      outcome_kind: 'executed',
      execution_provider: execution?.execution_provider ?? null,
      verification_outcome: execution?.verification_outcome ?? null,
      evidence_refs: Array.isArray(execution?.evidence_refs) ? execution.evidence_refs : [],
      route_diagnostics: Array.isArray(execution?.route_diagnostics) ? execution.route_diagnostics : [],
      executed_at: execution?.executed_at ?? null,
    })
    return {
      ...execution,
      prehook_decision: persistedPreHookDecision,
      ...(secretIngress ? { secret_ingress: secretIngress } : {}),
    }
  }

  async function persistVerifiedTransitionIntent(transitionIntent = {}) {
    const validatedTransitionIntent = verifiedTransitionIntentSchema.parse(transitionIntent)
    state.transitions = [
      ...state.transitions.filter((entry) => entry.transition_id !== validatedTransitionIntent.transition_id),
      {
        transition_id: validatedTransitionIntent.transition_id,
        kind: validatedTransitionIntent.kind ?? 'state-transition',
        summary: validatedTransitionIntent.summary ?? 'Recorded transition',
        evidence_refs: validatedTransitionIntent.evidence_refs ?? [],
        action_ref: validatedTransitionIntent.action_ref ?? null,
        verification_outcome: validatedTransitionIntent.verification_outcome ?? null,
      },
    ]
    const transitionEvidence = {
      id: validatedTransitionIntent.transition_id,
      kind: validatedTransitionIntent.kind ?? 'state-transition',
      summary: validatedTransitionIntent.summary ?? 'Recorded transition',
      details: {
        transition_id: validatedTransitionIntent.transition_id,
        evidence_refs: validatedTransitionIntent.evidence_refs ?? [],
      },
    }
    state.evidence.push(transitionEvidence)
    await persistEvidenceEntry(store, transitionEvidence)
    await syncTransitionLedger()
    await syncCurrentGraphDeltaView()
    await syncLedgers()
    await syncSessionState()
    return validatedTransitionIntent
  }

  return {
    async configureRuntimeOwnedDiscovery({
      observeImpl = null,
      executeImpl = null,
      client = null,
      cuaProvider = null,
      brokerEndpoint = null,
      sessionId: runtimeSessionId = sessionId,
      targetWindow = null,
      goalTemplate = null,
      stepBudget = null,
    } = {}) {
      await ensureReady()
      state.discoveryAdapters.observe = typeof observeImpl === 'function'
        ? observeImpl
        : (client
          ? createRuntimeOwnedBrokerObservation({
            sessionId: runtimeSessionId,
            targetWindow,
            client,
          })
          : null)
      state.discoveryAdapters.execute = typeof executeImpl === 'function'
        ? executeImpl
        : ((client || cuaProvider)
          ? createRuntimeOwnedActionResolver({
            sessionId: runtimeSessionId,
            targetWindow,
            client,
            cuaProvider,
            brokerEndpoint,
            goalTemplate,
            stepBudget,
          })
          : null)
      return {
        has_observe_adapter: typeof state.discoveryAdapters.observe === 'function',
        has_execute_adapter: typeof state.discoveryAdapters.execute === 'function',
      }
    },

    async openreverse_start_session(runContract = {}) {
      await ensureReady()
      const parsedRunContract = startSessionIntentSchema.parse(runContract)
      const { normalizedRunContract, snapshotArtifacts } = await resolveSessionContract({
        runContract: parsedRunContract,
        specsRoot,
        artifactsRoot: store.artifactsRoot,
      })
      await store.writeJsonBatchAtomic([
        {
          relativePath: 'checkpoints/pack-contract.snapshot.json',
          value: snapshotArtifacts.pack,
          description: 'Session pack contract snapshot',
        },
        {
          relativePath: 'checkpoints/verification-surface-catalog.snapshot.json',
          value: snapshotArtifacts.verification_surface_catalog,
          description: 'Session verification surface catalog snapshot',
        },
        {
          relativePath: 'checkpoints/workflow-family-contract.snapshot.json',
          value: snapshotArtifacts.workflow_family,
          description: 'Session workflow family contract snapshot',
        },
        {
          relativePath: 'checkpoints/knowledge-snapshot.json',
          value: snapshotArtifacts.knowledge,
          description: 'Session target knowledge snapshot',
        },
      ])
      state.runContract = normalizedRunContract
      await store.writeJson('checkpoints/run-contract.json', normalizedRunContract, 'Session run contract')
      await writeSessionDiscoveryModel()
      await syncSessionState()
      return normalizedRunContract
    },

    async openreverse_record_preflight(preflightResult = {}) {
      await ensureReady()
      const validatedPreflight = preflightIntentSchema.parse(preflightResult)
      state.preflight = validatedPreflight
      await store.writeJson('checkpoints/preflight.json', validatedPreflight, 'Session preflight result')
      const existingNetworkIngress = await readNetworkIngressState({
        artifactsRoot: store.artifactsRoot,
        sessionId: store.sessionId,
      })
      const compatProxyIngress = validatedPreflight.proxy_ingress
        ? validateProxyIngressStatus({
          ...validatedPreflight.proxy_ingress,
          source: 'session_runtime',
        })
        : null
      const preflightIngressProviderProbe = validatedPreflight.ingress_provider_probe
        ? validateIngressProviderProbe(validatedPreflight.ingress_provider_probe)
        : null
      const preflightNetworkIngress = validatedPreflight.network_ingress
        ? validateNetworkIngress({
          ...validatedPreflight.network_ingress,
          source: 'session_runtime',
        })
        : buildExplicitProxyNetworkIngressFromStatus({
          proxyIngressStatus: compatProxyIngress,
          existingNetworkIngress,
          preflight: validatedPreflight,
          source: 'session_runtime',
        })
      const networkIngress = applyIngressProviderProbeToNetworkIngress({
        existingNetworkIngress: preflightNetworkIngress,
        ingressProviderProbe: preflightIngressProviderProbe,
      })
      if (networkIngress) {
        await writeNetworkIngressState({
          artifactsRoot: store.artifactsRoot,
          sessionId: store.sessionId,
          state: networkIngress,
        })
      }
      if (compatProxyIngress) {
        await writeProxyIngressStatusState({
          artifactsRoot: store.artifactsRoot,
          sessionId: store.sessionId,
          state: compatProxyIngress,
        })
      }
      if (preflightIngressProviderProbe) {
        await writeIngressProviderProbeState({
          artifactsRoot: store.artifactsRoot,
          sessionId: store.sessionId,
          state: preflightIngressProviderProbe,
        })
      }
      if (Object.prototype.hasOwnProperty.call(validatedPreflight, 'network_ingress_runtime_state')) {
        await writeNetworkIngressRuntimeState(validatedPreflight.network_ingress_runtime_state)
      }
      await writeSessionDiscoveryModel()
      await syncSessionState()
      return validatedPreflight
    },

    async openreverse_record_ingress_provider_probe(ingressProviderProbe = {}) {
      await ensureReady()
      const validatedProbe = await persistIngressProviderProbe(ingressProviderProbe)
      await writeSessionDiscoveryModel()
      await syncSessionState()
      return validatedProbe
    },

    async openreverse_record_startup_failure(startupFailure = {}) {
      await ensureReady()
      const validatedStartupFailure = startupFailureIntentSchema.parse(startupFailure)
      state.startupFailure = validatedStartupFailure
      await store.writeJson(
        'checkpoints/startup-failure.json',
        validatedStartupFailure,
        'Discovery startup failure',
      )
      await syncSessionState()
      return validatedStartupFailure
    },

    async openreverse_record_observation(snapshot = {}) {
      await ensureReady()
      return persistObservationRecord(snapshot)
    },

    async openreverse_observe_state(_snapshot = {}, options = {}) {
      await ensureReady()
      return executeRuntimeOwnedObservation(options)
    },

    async openreverse_execute_action(actionRequest = {}, options = {}) {
      await ensureReady()
      if (
        options.mainPath === true
        || options.executeImpl != null
        || options.executionContext != null
        || options.observationId != null
      ) {
        return executeRuntimeOwnedAction({
          ...options,
          actionRequest,
        })
      }
      return persistActionCheckpoint(actionRequest)
    },

    async runRuntimeOwnedObservation({
      observeImpl,
      observationContext = {},
      observationId,
      turnId,
      summary = 'Recorded runtime-owned observation evidence',
    } = {}) {
      await ensureReady()
      return executeRuntimeOwnedObservation({
        observeImpl,
        observationContext,
        observationId,
        turnId,
        summary,
      })
    },

    async runRuntimeOwnedAction({
      executeImpl,
      actionRequest = {},
      executionContext = {},
      observationId,
      turnId,
      summary = 'Recorded runtime-owned execution evidence',
      persistGuard = null,
      preHook = {},
    } = {}) {
      await ensureReady()
      return executeRuntimeOwnedAction({
        executeImpl,
        actionRequest,
        executionContext,
        observationId,
        turnId,
        summary,
        persistGuard,
        preHook,
      })
    },

    async runRuntimeOwnedIngressAction({
      networkProvider = null,
      actionRequest = {},
      executionContext = {},
      observationId,
      turnId,
      summary = 'Recorded runtime-owned ingress execution evidence',
      persistGuard = null,
    } = {}) {
      await ensureReady()
      if (!networkProvider || typeof networkProvider.runIngressProviderAction !== 'function') {
        throw new Error('runRuntimeOwnedIngressAction requires a networkProvider with runIngressProviderAction().')
      }

      const execution = await executeRuntimeOwnedAction({
        actionRequest,
        executionContext,
        observationId,
        turnId,
        summary,
        persistGuard,
        executeImpl: async (providerExecutionContext = {}) => {
          const networkIngress = await readNetworkIngressState({
            artifactsRoot: store.artifactsRoot,
            sessionId: store.sessionId,
          })
          const ingressProviderProbe = await readIngressProviderProbeState({
            artifactsRoot: store.artifactsRoot,
            sessionId: store.sessionId,
          })
          const runtimeState = await readNetworkIngressRuntimeState()
          const providerActionPayload = resolveRuntimeOwnedIngressProviderPayload({
            actionRequest,
            runtimeState,
            ingressProviderProbe,
          })
          const response = await networkProvider.runIngressProviderAction({
            sessionId,
            actionClass: providerExecutionContext.runtimeActionClass ?? executionContext.runtimeActionClass ?? null,
            probeId: actionRequest.action_id ?? null,
            actionRequest,
            ...providerActionPayload,
            networkIngress,
            ingressProviderProbe,
            runtimeState,
            ...providerExecutionContext,
          })

          if (response?.success === true) {
            return response.result ?? {}
          }

          return {
            execution_provider: 'openreverse-network-provider',
            verification_outcome: 'blocked',
            lane_refusal: {
              refusal_code: response?.refusal_reason ?? 'ingress_provider_action_failed',
              evidence_refs: [],
            },
            executed_at: new Date().toISOString(),
          }
        },
      })

      if (!execution?.lane_refusal && execution?.persistence_skipped !== true) {
        await persistRuntimeOwnedIngressExecution(execution)
      }

      return execution
    },

    async runRuntimeOwnedTurnFailure({
      turnId,
      stage = 'execution',
      error,
      execution = null,
    } = {}) {
      await ensureReady()
      const reasonMessage = readRuntimeErrorMessage(error)
      const classified = typeof error?.reason_code === 'string' && error.reason_code.trim().length > 0
        ? { reason_code: error.reason_code.trim() }
        : classifyDiscoveryReadinessReason(reasonMessage, { fallback: 'transport_error' })
      const reasonCode = classified.reason_code ?? 'transport_error'
      const hostRefused = reasonCode === 'host_refused' ? true : false
      const currentEntry = getTurnEntry(turnId)

      if (!currentEntry?.execution_ref) {
        await persistTurnExecutionArtifact(turnId, {
          execution_provider: execution?.execution_provider ?? null,
          verification_outcome: 'failed',
          diagnosis_code: reasonCode,
          diagnosis_summary: reasonMessage,
          host_refused: hostRefused,
          evidence_refs: Array.isArray(execution?.evidence_refs) ? execution.evidence_refs : [],
          route_diagnostics: Array.isArray(execution?.route_diagnostics) ? execution.route_diagnostics : [],
          executed_at: execution?.executed_at ?? new Date().toISOString(),
        })
      }

      await persistTurnVerificationArtifact(turnId, {
        status: 'failed',
        verification_mode: 'runtime_exception',
        verification_basis: 'runtime_exception',
        diagnosis_code: reasonCode,
        diagnosis_summary: reasonMessage,
        host_refused: hostRefused,
        evidence_refs: Array.isArray(execution?.evidence_refs) ? execution.evidence_refs : [],
        verified_at: new Date().toISOString(),
      })
      await persistTurnOutcomeArtifact(turnId, {
        outcome_kind: 'failed',
        execution_provider: execution?.execution_provider ?? currentEntry?.execution_provider ?? null,
        verification_outcome: 'failed',
        evidence_refs: Array.isArray(execution?.evidence_refs) ? execution.evidence_refs : [],
        route_diagnostics: Array.isArray(execution?.route_diagnostics) ? execution.route_diagnostics : [],
        failure_stage: stage,
        reason_code: reasonCode,
        reason_message: reasonMessage,
      })

      return {
        execution_provider: execution?.execution_provider ?? currentEntry?.execution_provider ?? null,
        verification_outcome: 'failed',
        reason_code: reasonCode,
        reason_message: reasonMessage,
        host_refused: hostRefused,
      }
    },

    async runRuntimeOwnedProposalRefusal({
      turnId,
      proposal = {},
      refusalCode = 'requested_lane_not_allowed',
      refusalMessage = 'Proposal was refused before execution.',
      evidenceRefs = [],
    } = {}) {
      await ensureReady()
      const actionRequest = await persistActionCheckpoint({
        action_id: proposal.proposal_id ?? `proposal-${Date.now()}`,
        action_kind: proposal.action_kind ?? null,
        target_ref: proposal.target_ref ?? null,
        payload: proposal.payload ?? {},
      })
      await persistTurnProposalArtifact(turnId, actionRequest, proposal)
      const laneRefusal = await persistLaneRefusal({
        refused_proposal_ref: proposal.proposal_id ?? actionRequest.action_id,
        requested_lane: proposal.requested_lane ?? 'unknown',
        refusal_code: refusalCode,
        blocking_reasons: [refusalCode],
        target_ref: proposal.target_ref ?? null,
        action_kind: proposal.action_kind ?? null,
        surface_classification: null,
        evidence_refs: evidenceRefs,
        refused_at: new Date().toISOString(),
      })
      await persistTurnRefusalArtifact(turnId, laneRefusal)
      await persistTurnOutcomeArtifact(turnId, {
        outcome_kind: 'refused',
        refusal_code: refusalCode,
        verification_outcome: 'blocked',
        route_diagnostics: [],
        reason_message: refusalMessage,
        refused_at: laneRefusal.refused_at,
      })
      await persistTurnVerificationArtifact(turnId, {
        status: 'blocked',
        verification_mode: 'lane_policy_refusal',
        evidence_refs: evidenceRefs,
        verified_at: laneRefusal.refused_at,
      })
      return {
        execution_provider: 'runtime-lane-policy',
        verification_outcome: 'blocked',
        route_diagnostics: [],
        evidence_refs: evidenceRefs,
        lane_refusal: laneRefusal,
        stop_reason: null,
      }
    },

    async runRuntimeOwnedClaimAssessment({
      claimResult = null,
      assessImpl = null,
      claimContext = {},
    } = {}) {
      await ensureReady()
      let resolvedClaimResult = claimResult
      if (!resolvedClaimResult) {
        if (typeof assessImpl !== 'function') {
          throw new Error('runRuntimeOwnedClaimAssessment requires claimResult or assessImpl.')
        }
        resolvedClaimResult = await assessImpl(claimContext)
      }
      return this.openreverse_record_claim_assessment(resolvedClaimResult)
    },

    async runRuntimeOwnedClaimReview({
      claimResult = null,
      reviewResult = null,
      reviewImpl = reviewRuntimeClaim,
      reviewContext = {},
    } = {}) {
      await ensureReady()
      let resolvedReview = reviewResult
      if (!resolvedReview) {
        if (typeof reviewImpl !== 'function') {
          throw new Error('runRuntimeOwnedClaimReview requires reviewResult or reviewImpl.')
        }
        resolvedReview = await reviewImpl({
          ...reviewContext,
          claimResult,
        })
      }
      return this.openreverse_finalize_review(resolvedReview)
    },

    async runRuntimeOwnedTransition(transitionInput = {}) {
      await ensureReady()
      const recorded = recordTransition(transitionInput)
      const persistedTransition = await persistVerifiedTransitionIntent({
        transition_id: recorded.transition.details.transition_id ?? recorded.transition.id,
        kind: recorded.transition.kind,
        summary: recorded.transition.summary,
        action_ref: recorded.transition.details.action_ref,
        verification_outcome: recorded.transition.details.verification_outcome,
        evidence_refs: recorded.transition.details.evidence_refs ?? [],
      })
      await persistTurnTransitionArtifact(transitionInput.turnId, persistedTransition)
      return recorded
    },

    async openreverse_record_verified_transition(transitionIntent = {}) {
      await ensureReady()
      return persistVerifiedTransitionIntent(transitionIntent)
    },

    async openreverse_record_claim_assessment(claimAssessmentIntent = {}) {
      await ensureReady()
      const claimResult = validateClaimResult(claimAssessmentIntent)
      state.claimResults = [
        ...state.claimResults.filter((entry) => entry.claim_id !== claimResult.claim_id),
        claimResult,
      ]
      await store.writeJson(`claims/${sanitizeArtifactName(claimResult.claim_id)}.json`, claimResult, `Claim ${claimResult.claim_id}`)
      await syncLedgers()
      await syncSessionState()
      return claimResult
    },

    async openreverse_record_discovery_finding(findingIntent = {}) {
      await ensureReady()
      const finding = discoveryFindingSchema.parse(findingIntent)
      state.discoveryFindings = [
        ...state.discoveryFindings.filter((entry) => entry.finding_id !== finding.finding_id),
        finding,
      ]
      await syncLedgers()
      await syncSessionState()
      return finding
    },

    async openreverse_review_discovery_finding(reviewIntent = {}) {
      await ensureReady()
      const decision = validateDiscoveryPromotionDecision({
        ...reviewDiscoveryFindingIntentSchema.parse(reviewIntent),
        source_session_id: reviewIntent.source_session_id ?? sessionId,
        reviewed_at: reviewIntent.reviewed_at ?? new Date().toISOString(),
      })

      const knowledgePrefix = buildKnowledgePrefix(decision.target_ref)
      const finding = (
        decision.requested_target === 'surface_catalog_candidate'
        || decision.decision === 'accepted'
      )
        ? await resolveDiscoveryFindingForDecision(decision)
        : null

      if (decision.decision === 'accepted' && decision.requested_target === 'target_knowledge') {
        const existingKnowledge = await readExistingTargetKnowledgeArtifacts(store, knowledgePrefix)
        const nextIndex = validateTargetKnowledgeIndex({
          target_id: decision.target_ref.target_identity,
          version: decision.target_ref.target_version,
          findings: upsertTargetKnowledgeFinding({
            findings: existingKnowledge.findings,
          }, finding, decision),
          workflows: existingKnowledge.workflows,
          design_hypotheses: existingKnowledge.design_hypotheses,
        })

        await persistTargetKnowledgeArtifacts(store, knowledgePrefix, nextIndex)
      }

      if (decision.requested_target === 'surface_catalog_candidate') {
        const existingQueue = await readExistingSurfaceCatalogCandidateQueue(store, knowledgePrefix, decision.target_ref)
        const nextQueue = upsertSurfaceCatalogCandidateQueue(existingQueue, decision, finding)
        await store.writeGlobalJson(
          `${knowledgePrefix}/surface-catalog-candidate-queue.json`,
          nextQueue,
        )
      }

      await store.writeGlobalJson(
        `${knowledgePrefix}/promotion-decisions/${sanitizeArtifactName(decision.decision_id)}.json`,
        decision,
      )

      await syncSessionState()
      return decision
    },

    async openreverse_upsert_target_workflow(workflowIntent = {}) {
      await ensureReady()
      const intent = upsertTargetWorkflowIntentSchema.parse(workflowIntent)
      const knowledgePrefix = buildKnowledgePrefix(intent.target_ref)
      const existingKnowledge = await readExistingTargetKnowledgeArtifacts(store, knowledgePrefix)
      const nextIndex = validateTargetKnowledgeIndex({
        target_id: intent.target_ref.target_identity,
        version: intent.target_ref.target_version,
        findings: existingKnowledge.findings,
        workflows: upsertTargetWorkflow(existingKnowledge.workflows, intent.workflow),
        design_hypotheses: existingKnowledge.design_hypotheses,
      })

      await persistTargetKnowledgeArtifacts(store, knowledgePrefix, nextIndex)
      await syncSessionState()
      return intent.workflow
    },

    async openreverse_upsert_target_design_hypothesis(designHypothesisIntent = {}) {
      await ensureReady()
      const intent = upsertTargetDesignHypothesisIntentSchema.parse(designHypothesisIntent)
      const knowledgePrefix = buildKnowledgePrefix(intent.target_ref)
      const existingKnowledge = await readExistingTargetKnowledgeArtifacts(store, knowledgePrefix)
      const nextIndex = validateTargetKnowledgeIndex({
        target_id: intent.target_ref.target_identity,
        version: intent.target_ref.target_version,
        findings: existingKnowledge.findings,
        workflows: existingKnowledge.workflows,
        design_hypotheses: upsertTargetDesignHypothesis(
          existingKnowledge.design_hypotheses,
          intent.design_hypothesis,
        ),
      })

      await persistTargetKnowledgeArtifacts(store, knowledgePrefix, nextIndex)
      await syncSessionState()
      return intent.design_hypothesis
    },

    async openreverse_update_surface_catalog_candidate(reviewIntent = {}) {
      await ensureReady()
      const review = validateSurfaceCatalogCandidateReview({
        ...updateSurfaceCatalogCandidateIntentSchema.parse(reviewIntent),
        reviewed_at: reviewIntent.reviewed_at ?? new Date().toISOString(),
        previous_queue_status: null,
      })

      const knowledgePrefix = buildKnowledgePrefix(review.target_ref)
      const existingQueue = await readExistingSurfaceCatalogCandidateQueue(store, knowledgePrefix, review.target_ref)
      const existingItem = existingQueue.items.find((item) => item.candidate_id === review.candidate_id)
      if (!existingItem) {
        throw new Error(`Unknown surface catalog candidate: ${review.candidate_id}`)
      }
      const finalizedReview = validateSurfaceCatalogCandidateReview({
        ...review,
        previous_queue_status: existingItem.queue_status,
      })
      const nextQueue = updateSurfaceCatalogCandidateQueue(existingQueue, finalizedReview)

      await store.writeGlobalJson(
        `${knowledgePrefix}/surface-catalog-candidate-reviews/${sanitizeArtifactName(finalizedReview.review_id)}.json`,
        finalizedReview,
      )
      await store.writeGlobalJson(
        `${knowledgePrefix}/surface-catalog-candidate-queue.json`,
        nextQueue,
      )

      await syncSessionState()
      return finalizedReview
    },

    async openreverse_finalize_review(reviewResult = {}) {
      await ensureReady()
      const review = validateReviewAssessment(reviewResult)
      state.reviews = [
        ...state.reviews.filter((entry) => entry.claim_id !== review.claim_id),
        review,
      ]
      await store.writeJson(
        `reviews/${sanitizeArtifactName(review.claim_id)}.review.json`,
        review,
        `Review ${review.claim_id}`,
      )
      await syncSessionState()
      return review
    },

    async reconcileSessionFindings(options = {}) {
      await ensureReady()
      const result = await reconcileSessionFindingsImpl({
        store,
        sessionId,
        campaignId: options.campaignId,
        reviewerKind: options.reviewerKind,
        reviewFinding: (input) => this.openreverse_review_discovery_finding(input),
      })
      await store.refreshArtifacts()
      if (store.listArtifacts().some((artifact) => artifact.path === 'final/session-manifest.json')) {
      await store.writeJson(
          'final/session-manifest.json',
          buildSessionManifest(),
          'Final session manifest',
        )
      }
      await syncPostRunClosurePhase({
        phase: 'reconciliation_completed',
        reconciliationStatus: 'reconciliation_completed',
      })
      await syncCurrentPacketPair(store)
      await syncSessionState()
      return result
    },

    async runCampaignSynthesis(options = {}) {
      await ensureReady()
      const synthesis = await runCampaignSynthesisImpl({
        campaignId: options.campaignId,
        targetRef: options.targetRef ?? state.runContract?.target_ref ?? state.runContract?.knowledge_ref ?? null,
        promotedKnowledgeRefs: options.promotedKnowledgeRefs ?? [],
        artifactsRoot: store.artifactsRoot,
      })
      await store.writeJson(
        'checkpoints/campaign-synthesis-status.json',
        {
          session_id: sessionId,
          campaign_id: synthesis.campaign_id,
          status: 'campaign_synthesis_completed',
          target_ref: { ...synthesis.target_ref },
          input_knowledge_refs: [...synthesis.input_knowledge_refs],
          synthesis_output_ref: `knowledge/${synthesis.target_ref.target_class}/${synthesis.target_ref.target_identity}/${synthesis.target_ref.target_version}/campaign-synthesis-output.json`,
          summary_ref: synthesis.summary_ref,
          workflow_model_ref: synthesis.workflow_model_ref,
          state_model_ref: synthesis.state_model_ref,
          design_hypotheses_ref: synthesis.design_hypotheses_ref,
          completed_at: synthesis.generated_at,
        },
        'Campaign synthesis status',
      )
      await store.refreshArtifacts()
      if (store.listArtifacts().some((artifact) => artifact.path === 'final/session-manifest.json')) {
      await store.writeJson(
          'final/session-manifest.json',
          buildSessionManifest(),
          'Final session manifest',
        )
      }
      await syncPostRunClosurePhase({
        phase: 'campaign_synthesis_completed',
        reconciliationStatus: 'reconciliation_completed',
      })
      await syncCurrentPacketPair(store)
      await syncSessionState()
      return synthesis
    },

    async openreverse_finalize_session(finalizationRequest = {}) {
      await ensureReady()
      const validatedFinalizationRequest = finalizeSessionIntentSchema.parse(finalizationRequest)
      const { verificationEntries } = await syncLedgers()
      const disposition = validatedFinalizationRequest.disposition ?? finalizeRuntimeVerification({
        requiredClaims: validatedFinalizationRequest.requiredClaims ?? [],
        claimResults: state.claimResults,
        reviewAssessments: state.reviews,
      })
      const summary = validatedFinalizationRequest.summaryText ?? summarizeRuntimeDisposition({
        disposition,
        claimResults: state.claimResults,
        reviewAssessments: state.reviews,
      })

      state.finalDisposition = disposition
      await store.writeJson('final/disposition.json', disposition, 'Final disposition')
      await store.writeText('final/summary.md', summary, 'Final summary')
      await syncSessionState()

      const synthesisIntermediates = buildSynthesisIntermediates({
        sessionId,
        runContract: state.runContract,
        observations: state.observations,
        transitions: state.transitions,
        claimResults: state.claimResults,
        discoveryFindings: state.discoveryFindings,
        routeGaps: validatedFinalizationRequest.routeGaps ?? [],
        routeDiagnostics: validatedFinalizationRequest.routeDiagnostics ?? [],
      })
      await store.writeJson(
        'checkpoints/state-families.json',
        validateStateFamilies(synthesisIntermediates.state_families),
        'Session state families',
      )
      await store.writeJson(
        'checkpoints/transition-motifs.json',
        validateTransitionMotifs(synthesisIntermediates.transition_motifs),
        'Session transition motifs',
      )
      await store.writeJson(
        'checkpoints/workflow-skeleton.json',
        validateWorkflowSkeleton(synthesisIntermediates.workflow_skeleton),
        'Session workflow skeleton',
      )
      await store.writeJson(
        'checkpoints/protocol-clusters.json',
        validateProtocolClusters(synthesisIntermediates.protocol_clusters),
        'Session protocol clusters',
      )
      await store.writeJson(
        'checkpoints/hypothesis-set.json',
        validateHypothesisSet(synthesisIntermediates.hypothesis_set),
        'Session hypothesis set',
      )
      await store.writeJson(
        'checkpoints/contradiction-set.json',
        validateContradictionSet(synthesisIntermediates.contradiction_set),
        'Session contradiction set',
      )
      await store.writeJson(
        'checkpoints/open-question-set.json',
        validateOpenQuestionSet(synthesisIntermediates.open_question_set),
        'Session open question set',
      )

      const artifacts = [...new Set([
        ...store.listArtifacts().map((artifact) => artifact.path),
        'final/bundle.json',
        'final/session-manifest.json',
        'index.json',
      ])]
      const sessionManifest = buildSessionManifest({
        effectiveProviderKind: validatedFinalizationRequest.providerKind ?? providerKind,
      })
      const canonical = aggregateEvidence({
        sessionId,
        providerKind: validatedFinalizationRequest.providerKind ?? providerKind,
        evidence: [...state.evidence, ...(validatedFinalizationRequest.evidence ?? [])],
        claimResults: state.claimResults,
        reviewAssessments: state.reviews,
        discoveryFindings: state.discoveryFindings,
        disposition,
        routeDiagnostics: validatedFinalizationRequest.routeDiagnostics ?? [],
        routeGaps: validatedFinalizationRequest.routeGaps ?? [],
        proposedRoutes: validatedFinalizationRequest.proposedRoutes ?? [],
        eventLog: validatedFinalizationRequest.eventLog ?? [],
        artifacts,
        synthesisIntermediates,
      })

      const bundle = validateBundle({
        session_id: sessionId,
        claims: state.claimResults,
        reviews: state.reviews,
        disposition,
        artifacts,
        session_manifest_ref: 'final/session-manifest.json',
        turn_index_ref: sessionManifest.turn_index_ref,
        turn_manifest_refs: sessionManifest.turn_manifest_refs,
        discovery_summary_ref: sessionManifest.discovery_summary_ref,
        reconciliation_status_ref: sessionManifest.reconciliation_status_ref,
        metadata: canonical.metadata,
        layers: canonical.layers,
      })
      await store.writeJson('final/bundle.json', bundle, 'Final verification bundle')
      await store.writeJson('final/session-manifest.json', sessionManifest, 'Final session manifest')

      const index = validateArtifactIndex({
        session_id: sessionId,
        artifacts: store.listArtifacts(),
      })
      await store.writeJson('index.json', index, 'Artifact index')

      return {
        disposition,
        summary,
        bundle,
        sessionManifest,
        verificationEntries,
        claimResults: [...state.claimResults],
        reviewAssessments: [...state.reviews],
        discoveryFindings: [...state.discoveryFindings],
      }
    },
  }
}
