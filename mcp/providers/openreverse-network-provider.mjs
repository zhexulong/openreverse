import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer as createNetServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'

import {
  buildMitmdumpRuntimeArgs,
  inspectMitmproxyRuntime,
  inspectWindowsMitmdumpRuntime,
  isMitmdumpProcessAlive,
  isWslEnvironment,
  resolveNetworkCaptureLane,
  resolveWindowsLocalCaptureProcessName,
  spawnMitmproxyRuntime,
  stopMitmdumpProcessById,
  stopMitmproxyRuntime,
} from './mitmproxy-runtime.mjs'
import {
  normalizeFlowDetail,
  normalizeFlowSummaryEntry,
  normalizeFlowSummaryView,
} from './network-flow-normalization.mjs'
import { createRecordedLocalPathDescriptor } from './network-binding-diagnostics.mjs'
import { createOpenReverseNetworkHostRuntime } from './openreverse-network-host-runtime.mjs'
import { createWindowsNetworkWorkerClient } from './windows-network-worker-client.mjs'
import {
  evaluateMihomoRestoreConvergenceViaProxyCapture,
  runMihomoIngressCaptureProof,
} from './network-ingress/mihomo-live-capture-proof.mjs'
import { discoverWindowsMihomoIngressHints as discoverDefaultWindowsMihomoIngressHints } from './network-ingress/windows-mihomo-hint-discovery.mjs'
import { discoverWindowsMihomoRestorePath as discoverDefaultWindowsMihomoRestorePath } from './network-ingress/windows-mihomo-restore-path-discovery.mjs'
import {
  allocateNetworkCaptureId,
  claimNetworkActiveCaptureStart,
  clearNetworkActiveCaptureState,
  listNetworkActiveCaptureStates,
  readNetworkActiveCaptureState,
  releaseNetworkActiveCaptureStartClaim,
  writeNetworkActiveCaptureState,
} from '../../evidence/checkpoints/network-active-capture-state.mjs'
import {
  clearNetworkPreparedWorkerState,
  listNetworkPreparedWorkerStates,
  readNetworkPreparedWorkerState,
  writeNetworkPreparedWorkerState,
} from '../../evidence/checkpoints/network-prepared-worker-state.mjs'
import { appendNetworkCaptureIndexEntry, readLatestNetworkCaptureIndexEntry } from '../../evidence/indexes/network-capture-index.mjs'
import { createIngressProviderActionRunner } from './network-ingress/provider-action-runner.mjs'
import {
  externalManagedProviderKinds,
  networkIngressKinds,
  validateIngressProviderProbe,
  validateNetworkIngress,
} from '../../orchestration/runtime/network-ingress-contract.mjs'

function refusal(refusal_reason, result = null, logs = []) {
  return {
    success: false,
    refusal_reason,
    result,
    review: null,
    logs,
  }
}

function success(result) {
  return {
    success: true,
    refusal_reason: undefined,
    result,
    review: null,
    logs: [],
  }
}

function createProxyIngressBaseline() {
  return createCompatProxyIngressFromNetworkIngress(createNetworkIngressBaseline())
}

const defaultProxyAcceptedIngressFamilies = ['external_managed_ingress', 'explicit_proxy_ingress']
const defaultProxyPreferredIngressFamily = 'external_managed_ingress'
const defaultNonProxyAcceptedIngressFamilies = ['explicit_proxy_ingress']
const defaultNonProxyPreferredIngressFamily = 'explicit_proxy_ingress'

function createNetworkIngressBaseline({ proxyEndpoint = null } = {}) {
  return {
    ingress_kind: 'explicit_proxy_ingress',
    activation_state: 'activation_required',
    verification_status: 'not_verified',
    reason_codes: ['proxy_ingress_activation_required'],
    scope_mode: 'proxy_configuration_surface',
    scope_target: null,
    target_hints: {},
    proxy_endpoint: {
      host: proxyEndpoint?.host ?? '127.0.0.1',
      port: proxyEndpoint?.port ?? 9080,
    },
    trust_preconditions: {},
    exclusion_set: [],
    restore_strategy: 'target_owned_manual_restore',
    source: 'provider_baseline',
    activation_requirements: ['configure_target_to_use_session_proxy_endpoint'],
  }
}

function createCompatProxyIngressFromNetworkIngress(networkIngress) {
  if (!networkIngress || networkIngress.ingress_kind !== 'explicit_proxy_ingress') {
    return null
  }
  return {
    ingress_family: 'explicit_proxy_ingress',
    state: networkIngress.activation_state,
    blocking_reasons: [...networkIngress.reason_codes],
    activation_requirements: [...networkIngress.activation_requirements],
    verification_status: networkIngress.verification_status,
    source: networkIngress.source,
  }
}

function resolveNetworkIngressProxyEndpoint({
  proxyPath = null,
  workerEndpoint = null,
} = {}) {
  if (
    proxyPath?.proxy_endpoint
    && typeof proxyPath.proxy_endpoint.host === 'string'
    && Number.isInteger(proxyPath.proxy_endpoint.port)
  ) {
    return {
      host: proxyPath.proxy_endpoint.host,
      port: proxyPath.proxy_endpoint.port,
    }
  }

  if (typeof workerEndpoint === 'string' && workerEndpoint.length > 0) {
    try {
      const url = new URL(workerEndpoint)
      const port = Number(url.port)
      if (url.hostname && Number.isInteger(port) && port > 0) {
        return {
          host: url.hostname,
          port,
        }
      }
    } catch {}
  }

  return null
}

function normalizePreflightIngressFamily(value, fieldName) {
  if (typeof value !== 'string' || !networkIngressKinds.includes(value)) {
    throw new Error(`${fieldName} must be one of ${networkIngressKinds.join(', ')}`)
  }
  return value
}

function normalizePreflightAcceptedIngressFamilies(value, fallback) {
  const source = value ?? fallback
  if (!Array.isArray(source) || source.length === 0) {
    throw new Error('accepted ingress families must be a non-empty array')
  }
  return [...new Set(source.map((entry) => normalizePreflightIngressFamily(entry, 'accepted ingress families')))]
}

function normalizePreflightExternalManagedProviderHints(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('external managed provider hints must be an object')
  }
  const providerKinds = value.provider_kinds
  if (providerKinds == null) {
    return {}
  }
  if (!Array.isArray(providerKinds)) {
    throw new Error('external managed provider hints.provider_kinds must be an array when present')
  }
  return {
    provider_kinds: [...new Set(providerKinds.map((entry) => {
      if (typeof entry !== 'string' || !externalManagedProviderKinds.includes(entry)) {
        throw new Error(
          `external managed provider hints.provider_kinds must use ${externalManagedProviderKinds.join(', ')}`,
        )
      }
      return entry
    }))],
  }
}

function resolvePreflightIngressDeclarations(input = {}, captureLane = 'proxy') {
  const acceptedFallback = captureLane === 'proxy'
    ? defaultProxyAcceptedIngressFamilies
    : defaultNonProxyAcceptedIngressFamilies
  const preferredFallback = captureLane === 'proxy'
    ? defaultProxyPreferredIngressFamily
    : defaultNonProxyPreferredIngressFamily
  const acceptedIngressFamilies = normalizePreflightAcceptedIngressFamilies(
    input.acceptedIngressFamilies ?? input.accepted_ingress_families,
    acceptedFallback,
  )
  const preferredIngressFamily = normalizePreflightIngressFamily(
    input.preferredIngressFamily ?? input.preferred_ingress_family ?? preferredFallback,
    'preferred ingress family',
  )
  if (!acceptedIngressFamilies.includes(preferredIngressFamily)) {
    throw new Error('preferred ingress family must be included in accepted ingress families')
  }

  const externalManagedProviderHints = normalizePreflightExternalManagedProviderHints(
    input.externalManagedProviderHints ?? input.external_managed_provider_hints ?? {},
  )
  if (
    Array.isArray(externalManagedProviderHints.provider_kinds)
    && externalManagedProviderHints.provider_kinds.length > 0
    && !acceptedIngressFamilies.includes('external_managed_ingress')
  ) {
    throw new Error(
      'external managed provider hints require accepted ingress families to include external_managed_ingress',
    )
  }

  return {
    accepted_ingress_families: acceptedIngressFamilies,
    preferred_ingress_family: preferredIngressFamily,
    external_managed_provider_hints: externalManagedProviderHints,
  }
}

function resolvePreflightScopeTarget(input = {}) {
  const attachedProcessNames = normalizeLocalCaptureProcessNameList(
    input.targetProcessNames ?? (input.targetProcessName ? [input.targetProcessName] : []),
  )
  return input.scopeTarget
    ?? input.scope_target
    ?? input.process_name
    ?? input.targetProcessName
    ?? attachedProcessNames[0]
    ?? null
}

function normalizeWindowsExecutableProcessName(processName) {
  if (typeof processName !== 'string') {
    return processName ?? null
  }
  const trimmed = processName.trim()
  if (trimmed.length === 0) {
    return null
  }
  if (/\.[^\\/]+$/.test(trimmed)) {
    return trimmed
  }
  return `${trimmed}.exe`
}

function normalizePreflightControllerCandidates(input = {}) {
  const controllerTransport = input.controllerTransport ?? input.controller_transport ?? null
  if (typeof controllerTransport !== 'string' || controllerTransport.length === 0) {
    return []
  }
  return [{
    provider_instance_identity:
      input.providerInstanceIdentity
      ?? input.provider_instance_identity
      ?? null,
    controller_transport: controllerTransport,
    socket_path: input.controllerSocketPath ?? input.controller_socket_path ?? null,
    endpoint: input.controllerEndpoint ?? input.controller_endpoint ?? null,
    secret: input.controllerSecret ?? input.controller_secret ?? null,
  }]
}

function projectDiscoveredMihomoControllerCandidates(discoveredHints = {}) {
  const discoveredCandidates = Array.isArray(discoveredHints?.candidates)
    ? discoveredHints.candidates
    : []
  const normalizedCandidates = discoveredCandidates
    .filter((candidate) => candidate && typeof candidate === 'object')
    .map((candidate) => ({
      provider_instance_identity: candidate.provider_instance_identity ?? null,
      controller_transport: candidate.controller_transport ?? 'unknown',
      socket_path: candidate.controller_socket_path ?? null,
      endpoint: candidate.controller_endpoint ?? null,
      secret: candidate.secret ?? null,
    }))
    .filter((candidate) => typeof candidate.controller_transport === 'string' && candidate.controller_transport.length > 0)

  if (normalizedCandidates.length > 0) {
    return normalizedCandidates
  }

  const recommendedCandidate = discoveredHints?.recommended_candidate
  if (!recommendedCandidate || typeof recommendedCandidate !== 'object') {
    return []
  }

  return [{
    provider_instance_identity: recommendedCandidate.provider_instance_identity ?? null,
    controller_transport: recommendedCandidate.controller_transport ?? 'unknown',
    socket_path: recommendedCandidate.controller_socket_path ?? null,
    endpoint: recommendedCandidate.controller_endpoint ?? null,
    secret: recommendedCandidate.secret ?? null,
  }]
}

function resolveDiscoveredMihomoRestorePath({
  discoveredHints = null,
  providerInstanceIdentity = null,
} = {}) {
  const discoveredCandidates = Array.isArray(discoveredHints?.candidates)
    ? discoveredHints.candidates
    : []
  const matchedCandidate = typeof providerInstanceIdentity === 'string' && providerInstanceIdentity.length > 0
    ? discoveredCandidates.find((candidate) => candidate?.provider_instance_identity === providerInstanceIdentity)
    : null
  const candidate = matchedCandidate
    ?? discoveredHints?.recommended_candidate
    ?? discoveredCandidates[0]
    ?? null
  const selectedPath = candidate?.restore_path_discovery?.selected_path ?? null
  return typeof selectedPath === 'string' && selectedPath.length > 0
    ? selectedPath
    : null
}

function resolveControllerSocketPath({
  controllerCandidates = [],
  providerInstanceIdentity = null,
} = {}) {
  const normalizedControllerCandidates = Array.isArray(controllerCandidates)
    ? controllerCandidates.filter((candidate) => candidate && typeof candidate === 'object')
    : []
  const matchedCandidate = typeof providerInstanceIdentity === 'string' && providerInstanceIdentity.length > 0
    ? normalizedControllerCandidates.find((candidate) => candidate.provider_instance_identity === providerInstanceIdentity)
    : null
  const candidate = matchedCandidate ?? normalizedControllerCandidates[0] ?? null
  return typeof candidate?.socket_path === 'string' && candidate.socket_path.length > 0
    ? candidate.socket_path
    : null
}

function createPreflightRuntimeIngressState({
  providerKind = 'mihomo',
  providerInstanceIdentity = null,
  controllerCandidates = [],
  restorePath = null,
} = {}) {
  const normalizedControllerCandidates = Array.isArray(controllerCandidates)
    ? controllerCandidates
      .filter((candidate) => candidate && typeof candidate === 'object')
      .map((candidate) => ({
        provider_instance_identity: candidate.provider_instance_identity ?? null,
        controller_transport: candidate.controller_transport ?? 'unknown',
        socket_path: candidate.socket_path ?? null,
        endpoint: candidate.endpoint ?? null,
        secret: candidate.secret ?? null,
      }))
      .filter((candidate) => typeof candidate.controller_transport === 'string' && candidate.controller_transport.length > 0)
    : []

  if (normalizedControllerCandidates.length === 0) {
    return null
  }

  return {
    restore_context: typeof restorePath === 'string' && restorePath.length > 0
      ? { restore_path: restorePath }
      : null,
    controller_resolution: {
      provider_kind: providerKind,
      provider_instance_identity:
        providerInstanceIdentity
        ?? normalizedControllerCandidates[0].provider_instance_identity
        ?? null,
      controller_candidates: normalizedControllerCandidates,
    },
  }
}

function synthesizeExternalManagedNetworkIngress({
  scopeTarget = null,
  proxyEndpoint = null,
  ingressProviderProbe = null,
} = {}) {
  const degraded = Array.isArray(ingressProviderProbe?.reason_codes) && ingressProviderProbe.reason_codes.length > 0
  return validateNetworkIngress({
    ingress_kind: 'external_managed_ingress',
    activation_state: degraded ? 'degraded' : 'provider_ready',
    verification_status: 'not_verified',
    reason_codes: degraded
      ? [...ingressProviderProbe.reason_codes]
      : ['external_managed_ingress_overlay_activation_required'],
    scope_mode: 'process_name',
    scope_target: scopeTarget,
    target_hints: {
      process_name: scopeTarget,
      process_path: null,
    },
    proxy_endpoint: {
      host: proxyEndpoint?.host ?? '127.0.0.1',
      port: proxyEndpoint?.port ?? 9080,
    },
    trust_preconditions: {},
    exclusion_set: [],
    restore_strategy: 'session_teardown_restore',
    source: 'provider_baseline',
    provider_kind: ingressProviderProbe?.provider_kind ?? 'mihomo',
    provider_mode: ingressProviderProbe?.provider_mode ?? 'mixed_proxy_only',
    ownership_mode: 'shared_existing_provider',
    coexistence_mode: 'shared_existing_provider',
    controller_transport: ingressProviderProbe?.controller_transport ?? 'unknown',
    probe_status: degraded ? 'degraded' : 'read_path_verified',
    overlay_mode: 'bounded_overlay',
    restore_convergence_state: 'unknown',
    shared_data_plane_reuse: ingressProviderProbe?.shared_data_plane_reuse ?? 'unknown',
    shared_control_plane_reuse: ingressProviderProbe?.shared_control_plane_reuse ?? 'unknown',
    route_control_confidence: ingressProviderProbe?.route_control_confidence ?? 'low',
  })
}

function buildPreflightTargetActionability(networkIngress = null) {
  if (!networkIngress) {
    return {
      runtime_state: 'blocked',
      blocking_reasons: ['network_ingress_unresolved'],
      blocked_goal: 'request_send_and_capture',
      recommended_probe_kind: 'prerequisite_probe',
      source: 'target_actionability',
    }
  }

  const isReady = networkIngress.ingress_kind === 'explicit_proxy_ingress'
    ? (
      networkIngress.activation_state === 'observed_endpoint_applied'
      || networkIngress.activation_state === 'verified'
    )
    : (
      networkIngress.activation_state === 'overlay_applied'
      || networkIngress.activation_state === 'verified'
    )

  if (isReady) {
    return {
      runtime_state: 'ready',
      blocking_reasons: [],
      blocked_goal: null,
      recommended_probe_kind: null,
      source: 'target_actionability',
    }
  }

  return {
    runtime_state: 'blocked',
    blocking_reasons: Array.isArray(networkIngress.reason_codes) && networkIngress.reason_codes.length > 0
      ? [...networkIngress.reason_codes]
      : ['proxy_ingress_activation_required'],
    blocked_goal: 'request_send_and_capture',
    recommended_probe_kind: 'prerequisite_probe',
    source: 'target_actionability',
  }
}

async function readJsonIfPresent(filePath) {
  if (!existsSync(filePath)) {
    return null
  }

  return JSON.parse(await readFile(filePath, 'utf8'))
}

function getArtifactsRoot(options = {}) {
  return options.artifactsRoot ?? path.join(os.tmpdir(), 'openreverse-artifacts')
}

function getCaptureRoot({ artifactsRoot, sessionId, captureId }) {
  return path.join(artifactsRoot, sessionId, 'evidence', 'network', captureId)
}

function getCaptureSpoolRoot({ artifactsRoot, sessionId, captureId }) {
  return path.join(getCaptureRoot({ artifactsRoot, sessionId, captureId }), 'spool')
}

function createCaptureRefs({ sessionId, captureId }) {
  return {
    summary_ref: `openreverse://session/${sessionId}/network/summary/${captureId}`,
    report_ref: `openreverse://session/${sessionId}/network/report/${captureId}`,
    requests_ref: `openreverse://session/${sessionId}/network/requests/${captureId}`,
    flow_summary_ref: `openreverse://session/${sessionId}/network/flow-summary/${captureId}`,
    flow_report_ref: `openreverse://session/${sessionId}/network/flow-report/${captureId}`,
    flows_ref: `openreverse://session/${sessionId}/network/flows/${captureId}`,
    har_ref: `openreverse://session/${sessionId}/network/har/${captureId}`,
  }
}

async function writeJsonArtifact(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

async function readArtifactsFromRoot(rootPath) {
  const summary = await readJsonIfPresent(path.join(rootPath, 'summary.json'))
  const report = await readJsonIfPresent(path.join(rootPath, 'report.json'))
  const requests = await readJsonIfPresent(path.join(rootPath, 'requests.index.json'))
  const flowSummary = await readJsonIfPresent(path.join(rootPath, 'flow-summary.json'))
  const flowReport = await readJsonIfPresent(path.join(rootPath, 'flow-report.json'))
  const flows = await readJsonIfPresent(path.join(rootPath, 'flows.index.json'))
  const har = await readJsonIfPresent(path.join(rootPath, 'capture.har'))

  return {
    rootPath,
    summary,
    report,
    requests: Array.isArray(requests) ? requests : [],
    flowSummary,
    flowReport,
    flows: Array.isArray(flows) ? flows : [],
    har,
  }
}

async function readCaptureArtifacts({ artifactsRoot, sessionId, captureId }) {
  const captureRoot = getCaptureRoot({ artifactsRoot, sessionId, captureId })
  const artifacts = await readArtifactsFromRoot(captureRoot)
  return {
    captureRoot,
    ...artifacts,
  }
}

async function readActiveCaptureArtifacts({ artifactsRoot, sessionId, captureId }) {
  const spoolRoot = getCaptureSpoolRoot({ artifactsRoot, sessionId, captureId })
  const artifacts = await readArtifactsFromRoot(spoolRoot)
  return {
    captureRoot: spoolRoot,
    ...artifacts,
  }
}

async function readRequestDetailArtifact(filePath) {
  return readJsonIfPresent(filePath)
}

async function readActiveRequestDetail({ artifactsRoot, sessionId, captureId, requestId }) {
  return readRequestDetailArtifact(
    path.join(
      getCaptureSpoolRoot({ artifactsRoot, sessionId, captureId }),
      `request-${requestId}.json`,
    ),
  )
}

async function readCanonicalRequestDetail({ artifactsRoot, sessionId, captureId, requestId }) {
  return readRequestDetailArtifact(
    path.join(
      getCaptureRoot({ artifactsRoot, sessionId, captureId }),
      `request-${requestId}.json`,
    ),
  )
}

async function readFlowDetailArtifact(filePath) {
  return readJsonIfPresent(filePath)
}

async function readActiveFlowDetail({ artifactsRoot, sessionId, captureId, flowId }) {
  return readFlowDetailArtifact(
    path.join(
      getCaptureSpoolRoot({ artifactsRoot, sessionId, captureId }),
      `flow-${flowId}.json`,
    ),
  )
}

async function readCanonicalFlowDetail({ artifactsRoot, sessionId, captureId, flowId }) {
  return readFlowDetailArtifact(
    path.join(
      getCaptureRoot({ artifactsRoot, sessionId, captureId }),
      `flow-${flowId}.json`,
    ),
  )
}

function normalizeLogicalPayloadPath(logicalPath) {
  const normalizedInput = String(logicalPath ?? '').replaceAll('\\', '/').trim().replace(/^\/+/, '')
  if (!normalizedInput) {
    return null
  }

  const normalizedPath = path.posix.normalize(normalizedInput)
  if (!normalizedPath || normalizedPath === '.' || normalizedPath.startsWith('../') || path.posix.isAbsolute(normalizedPath)) {
    return null
  }

  return normalizedPath
}

function collectFlowPayloadPaths(flowDetails = []) {
  const logicalPaths = []
  const seen = new Set()

  for (const detail of flowDetails) {
    for (const payloadRef of Array.isArray(detail?.payload_refs) ? detail.payload_refs : []) {
      const logicalPath = normalizeLogicalPayloadPath(payloadRef?.path)
      if (!logicalPath || seen.has(logicalPath)) {
        continue
      }

      seen.add(logicalPath)
      logicalPaths.push(logicalPath)
    }
  }

  return logicalPaths
}

async function copyCanonicalPayloadFilesFromRoot({
  captureRoot,
  sourceRoot,
  logicalPaths = [],
}) {
  await Promise.all(logicalPaths.map(async (logicalPath) => {
    const normalizedPath = normalizeLogicalPayloadPath(logicalPath)
    if (!normalizedPath) {
      return
    }

    const sourcePath = path.join(sourceRoot, normalizedPath)
    if (!existsSync(sourcePath)) {
      return
    }

    const destinationPath = path.join(captureRoot, normalizedPath)
    await mkdir(path.dirname(destinationPath), { recursive: true })
    await copyFile(sourcePath, destinationPath)
  }))
}

async function writeCanonicalPayloadFiles({
  captureRoot,
  files = [],
  allowedLogicalPaths = [],
}) {
  const allowedSet = new Set(allowedLogicalPaths.map((logicalPath) => normalizeLogicalPayloadPath(logicalPath)).filter(Boolean))

  await Promise.all(files.map(async (file) => {
    const logicalPath = normalizeLogicalPayloadPath(file?.logicalPath ?? file?.path)
    if (!logicalPath || (allowedSet.size > 0 && !allowedSet.has(logicalPath))) {
      return
    }

    let content = null
    if (file?.encoding === 'base64' || typeof file?.contentBase64 === 'string') {
      content = Buffer.from(String(file.contentBase64 ?? ''), 'base64')
    } else if (typeof file?.content === 'string') {
      content = Buffer.from(file.content, 'utf8')
    } else if (Buffer.isBuffer(file?.content)) {
      content = file.content
    }

    if (!content) {
      return
    }

    const destinationPath = path.join(captureRoot, logicalPath)
    await mkdir(path.dirname(destinationPath), { recursive: true })
    await writeFile(destinationPath, content)
  }))
}

async function pullWorkerPayloadFiles({
  workerClient,
  sessionId,
  captureId,
  flowDetails = [],
}) {
  const payloadPaths = collectFlowPayloadPaths(flowDetails)
  if (!payloadPaths.length || typeof workerClient?.getSpoolManifest !== 'function' || typeof workerClient?.pullSpool !== 'function') {
    return []
  }

  const manifest = await workerClient.getSpoolManifest({ sessionId, captureId })
  const manifestEntries = Array.isArray(manifest?.entries) ? manifest.entries : []
  const availablePaths = new Set(manifestEntries.map((entry) => normalizeLogicalPayloadPath(entry.logicalPath)).filter(Boolean))
  const requestedPaths = payloadPaths.filter((logicalPath) => availablePaths.has(logicalPath))
  if (!requestedPaths.length) {
    return []
  }

  const pulled = await workerClient.pullSpool({
    sessionId,
    captureId,
    entries: requestedPaths,
  })
  const files = Array.isArray(pulled?.files) ? pulled.files : []
  return files.filter((file) => requestedPaths.includes(normalizeLogicalPayloadPath(file?.logicalPath ?? file?.path)))
}

function resolvePersistedCaptureMode(payload = {}) {
  return payload.capture_mode ?? payload.capture_lane ?? null
}

function createCaptureModeFields(captureMode) {
  return {
    capture_mode: captureMode ?? null,
    capture_lane: captureMode ?? null,
  }
}

function resolveRuntimePrivilege({ captureMode, runtimeTopology, isWslHost, privilegeEvidence = [] }) {
  const normalizedEvidence = new Set(privilegeEvidence.filter(Boolean))
  if (normalizedEvidence.has('wsl_local_unsupported') || normalizedEvidence.has('host_unsupported')) {
    return 'unsupported'
  }
  if (normalizedEvidence.has('elevation_required_by_runtime')) {
    return 'elevation_required'
  }
  if (captureMode === 'proxy') {
    return 'user_mode'
  }
  if (captureMode === 'local') {
    if (isWslHost && !isWslToWindowsTopology(runtimeTopology)) {
      return 'unsupported'
    }
    return 'elevation_may_be_required'
  }
  return null
}

function createRuntimeMetadata({ captureMode, runtimeTopology, isWslHost, privilegeEvidence = [] }) {
  const hostConstraints = []
  const normalizedPrivilegeEvidence = privilegeEvidence.filter(Boolean)
  if (isWslHost && isWslToWindowsTopology(runtimeTopology)) {
    hostConstraints.push('wsl_local_unsupported')
  }
  return {
    runtime_topology: runtimeTopology ?? null,
    runtime_privilege: resolveRuntimePrivilege({
      captureMode,
      runtimeTopology,
      isWslHost,
      privilegeEvidence: normalizedPrivilegeEvidence,
    }),
    diagnostics: {
      capture_mode: captureMode ?? null,
      worker_host: 'windows',
      host_constraints: hostConstraints,
      privilege_evidence: normalizedPrivilegeEvidence,
    },
  }
}

function normalizePathReadinessFromLocalLaneState(localLaneState) {
  if (localLaneState === 'ready' || localLaneState === 'prepared') {
    return 'ready'
  }
  if (localLaneState === 'unsupported') {
    return 'blocked'
  }
  return 'blocked'
}

function createProxyPathDescriptor({
  sessionId = null,
  readinessState = 'ready',
  bindingStatus = 'unknown',
  proxyEndpoint = null,
  bindingConfidence = null,
  evidenceRefs = [],
  limitations = [],
  blockingReasons = [],
} = {}) {
  return {
    path_kind: 'proxy',
    ...(sessionId ? { session_id: sessionId } : {}),
    readiness_state: readinessState,
    binding_status: bindingStatus,
    proxy_endpoint: proxyEndpoint,
    ...(bindingConfidence ? { binding_confidence: bindingConfidence } : {}),
    ...(evidenceRefs.length > 0 ? { evidence_refs: evidenceRefs } : {}),
    limitations,
    blocking_reasons: blockingReasons,
  }
}

function createFormalProxyBindingDescriptor({
  sessionId = null,
  proxyEndpoint = null,
  evidenceRefs = [],
} = {}) {
  return createProxyPathDescriptor({
    sessionId,
    readinessState: 'ready',
    bindingStatus: 'bound',
    proxyEndpoint,
    bindingConfidence: 'high',
    evidenceRefs,
    limitations: [],
    blockingReasons: [],
  })
}

function createLocalPathDescriptor({
  sessionId = null,
  readinessState = 'blocked',
  attachmentMode = 'unbound',
  bindingStrategy = null,
  membershipStability = null,
  rootTarget = null,
  attachedPids = [],
  attachedProcessNames = [],
  mediatedByLocalProxy = false,
  mediatorPids = [],
  sameHostPath = false,
  bindingConfidence = null,
  limitations = [],
  blockingReasons = [],
} = {}) {
  const normalizedMediatorPids = normalizeLocalCapturePidList(mediatorPids)
  return {
    path_kind: 'local',
    ...(sessionId ? { session_id: sessionId } : {}),
    readiness_state: readinessState,
    attachment_mode: attachmentMode,
    ...(bindingStrategy ? { binding_strategy: bindingStrategy } : {}),
    ...(membershipStability ? { membership_stability: membershipStability } : {}),
    ...(rootTarget ? { root_target: rootTarget } : {}),
    attached_pids: attachedPids,
    attached_process_names: attachedProcessNames,
    ...(mediatedByLocalProxy === true ? { mediated_by_local_proxy: true } : {}),
    ...(normalizedMediatorPids.length > 0 ? { mediator_pids: normalizedMediatorPids } : {}),
    ...(sameHostPath === true ? { same_host_path: true } : {}),
    ...(bindingConfidence ? { binding_confidence: bindingConfidence } : {}),
    limitations,
    blocking_reasons: blockingReasons,
  }
}

function normalizeLocalCapturePidList(values = []) {
  return [...new Set(values
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0))]
}

function normalizeLocalCaptureProcessNameList(values = []) {
  return [...new Set(values
    .map((value) => String(value ?? '').trim())
    .filter(Boolean)
    .map((value) => value.replace(/\.exe$/i, '')))]
}

function deriveLocalBindingStrategy({ attachmentMode = null, attachedPids = [], attachedProcessNames = [] } = {}) {
  const explicitAttachmentMode = String(attachmentMode ?? '').trim()
  if (explicitAttachmentMode === 'single_process_name' || explicitAttachmentMode === 'process_name_set') {
    return 'process_name_match'
  }
  if (explicitAttachmentMode === 'single_pid' || explicitAttachmentMode === 'pid_set') {
    return 'pid_snapshot'
  }
  if (attachedPids.length > 0) {
    return 'pid_snapshot'
  }
  if (attachedProcessNames.length > 0) {
    return 'process_name_match'
  }
  return null
}

function deriveLocalMembershipStability(bindingStrategy = null) {
  if (bindingStrategy === 'process_name_match') {
    return 'stable'
  }
  if (bindingStrategy === 'pid_snapshot') {
    return 'unknown'
  }
  return null
}

function createCaptureLocalPathDescriptor(input = {}) {
  const attachedPids = normalizeLocalCapturePidList(input.attachedPids ?? input.targetPids ?? (input.targetPid != null ? [input.targetPid] : []))
  const attachedProcessNames = normalizeLocalCaptureProcessNameList(input.attachedProcessNames ?? input.targetProcessNames ?? (input.targetProcessName ? [input.targetProcessName] : []))
  const attachmentMode = input.attachmentMode
    ?? (attachedPids.length > 1 ? 'pid_set'
      : attachedPids.length === 1 ? 'single_pid'
        : attachedProcessNames.length > 1 ? 'process_name_set'
          : attachedProcessNames.length === 1 ? 'single_process_name'
            : 'unbound')
  const bindingStrategy = input.bindingStrategy
    ?? deriveLocalBindingStrategy({ attachmentMode, attachedPids, attachedProcessNames })
  const membershipStability = input.membershipStability
    ?? deriveLocalMembershipStability(bindingStrategy)
  const limitations = [...new Set([
    ...(Array.isArray(input.limitations) ? input.limitations : []),
    ...(bindingStrategy === 'pid_snapshot' ? ['process_membership_may_drift'] : []),
  ])]

  return createLocalPathDescriptor({
    sessionId: input.sessionId,
    readinessState: input.readinessState ?? 'ready',
    attachmentMode,
    bindingStrategy,
    membershipStability,
    rootTarget: input.rootTarget ?? {
      pid: attachedPids[0] ?? input.targetPid ?? null,
      process_name: attachedProcessNames[0] ?? input.targetProcessName ?? null,
    },
    attachedPids,
    attachedProcessNames,
    mediatedByLocalProxy: input.mediatedByLocalProxy === true,
    mediatorPids: normalizeLocalCapturePidList(input.mediatorPids ?? []),
    sameHostPath: input.sameHostPath === true,
    bindingConfidence: input.bindingConfidence ?? (attachedPids.length > 0 || attachedProcessNames.length > 0 ? 'medium' : 'low'),
    limitations,
    blockingReasons: Array.isArray(input.blockingReasons) ? [...input.blockingReasons] : [],
  })
}

function resolveRuntimeLocalPathDescriptor({
  input = {},
  localLaneState,
  blockingReasons = [],
  baseLocalPath = null,
} = {}) {
  const readinessState = normalizePathReadinessFromLocalLaneState(localLaneState)
  const source = baseLocalPath
    ? {
      sessionId: baseLocalPath.session_id ?? input.sessionId ?? null,
      targetPid: baseLocalPath.root_target?.pid ?? null,
      targetProcessName: baseLocalPath.root_target?.process_name ?? null,
      targetPids: baseLocalPath.attached_pids ?? [],
      targetProcessNames: baseLocalPath.attached_process_names ?? [],
      mediatedByLocalProxy: baseLocalPath.mediated_by_local_proxy === true,
      mediatorPids: baseLocalPath.mediator_pids ?? [],
      sameHostPath: baseLocalPath.same_host_path === true,
      bindingConfidence: baseLocalPath.binding_confidence,
      bindingStrategy: baseLocalPath.binding_strategy,
      membershipStability: baseLocalPath.membership_stability,
      limitations: baseLocalPath.limitations ?? [],
      blockingReasons: baseLocalPath.blocking_reasons ?? [],
    }
    : {
      sessionId: input.sessionId ?? null,
      targetPid: input.targetPid ?? null,
      targetProcessName: input.targetProcessName ?? null,
      targetPids: input.targetPids ?? [],
      targetProcessNames: input.targetProcessNames ?? [],
      mediatedByLocalProxy: false,
      mediatorPids: [],
      sameHostPath: false,
      bindingConfidence: null,
      limitations: [],
      blockingReasons: [],
    }
  const hasAttachmentTarget = normalizeLocalCapturePidList(source.targetPids ?? (source.targetPid != null ? [source.targetPid] : [])).length > 0
    || normalizeLocalCaptureProcessNameList(source.targetProcessNames ?? (source.targetProcessName ? [source.targetProcessName] : [])).length > 0

  if (!hasAttachmentTarget) {
    return createLocalPathDescriptor({
      sessionId: source.sessionId,
      readinessState,
      attachmentMode: 'unbound',
      limitations: blockingReasons,
      blockingReasons,
    })
  }

  return createCaptureLocalPathDescriptor({
    ...source,
    readinessState,
    limitations: [...new Set([...(source.limitations ?? []), ...blockingReasons])],
    blockingReasons,
  })
}

function createCaptureProxyPathDescriptor({
  sessionId = null,
  captureLane = null,
  stateLabel = null,
  proxyEndpoint = null,
  requestCount = 0,
  flowCount = 0,
  summaryRef = null,
  reportRef = null,
} = {}) {
  if (captureLane !== 'proxy') {
    return createProxyPathDescriptor({
      sessionId,
      readinessState: 'not_applicable',
      bindingStatus: 'not_applicable',
      proxyEndpoint: null,
      limitations: [],
      blockingReasons: [],
    })
  }

  const evidenceRefs = [summaryRef, reportRef].filter(Boolean)
  return createProxyPathDescriptor({
    sessionId,
    readinessState: 'ready',
    bindingStatus: 'unknown',
    proxyEndpoint,
    bindingConfidence: stateLabel === 'running' ? 'low' : null,
    evidenceRefs,
    limitations: [],
    blockingReasons: [],
  })
}

async function resolveCaptureEntry({ artifactsRoot, sessionId, captureId }) {
  if (captureId) {
    const refs = createCaptureRefs({ sessionId, captureId })
    const artifacts = await readCaptureArtifacts({ artifactsRoot, sessionId, captureId })
    const hasCapture = Boolean(
      artifacts.summary
      || artifacts.report
      || artifacts.requests.length > 0
      || artifacts.flowSummary
      || artifacts.flowReport
      || artifacts.flows.length > 0
      || artifacts.har,
    )
    if (!hasCapture) {
      return null
    }

    return {
      captureId,
      capture_mode: resolvePersistedCaptureMode(artifacts.report ?? {}),
      capture_lane: artifacts.report?.capture_lane ?? artifacts.report?.capture_mode ?? null,
      proxy_endpoint: artifacts.report?.proxy_endpoint ?? null,
      proxy_path: artifacts.report?.proxy_path ?? createCaptureProxyPathDescriptor({
        sessionId,
        captureLane: artifacts.report?.capture_lane ?? artifacts.report?.capture_mode ?? null,
        stateLabel: artifacts.report?.state_label ?? 'completed',
        proxyEndpoint: artifacts.report?.proxy_endpoint ?? null,
        requestCount: artifacts.summary?.request_count ?? artifacts.report?.request_count ?? artifacts.requests.length,
        flowCount: artifacts.flowSummary?.flow_count ?? artifacts.flowReport?.flow_count ?? artifacts.flows.length,
        summaryRef: refs.summary_ref,
        reportRef: refs.report_ref,
      }),
      local_path: artifacts.report?.local_path ?? createCaptureLocalPathDescriptor({
        sessionId,
        targetPid: artifacts.report?.target_process?.pid ?? null,
        targetProcessName: artifacts.report?.target_process?.process_name ?? null,
        targetPids: artifacts.report?.target_process?.pids ?? [],
        targetProcessNames: artifacts.report?.target_process?.process_names ?? [],
        mediatedByLocalProxy: artifacts.report?.local_path?.mediated_by_local_proxy === true,
        mediatorPids: artifacts.report?.local_path?.mediator_pids ?? [],
        sameHostPath: artifacts.report?.local_path?.same_host_path === true,
        bindingConfidence: artifacts.report?.local_path?.binding_confidence,
        limitations: artifacts.report?.local_path?.limitations ?? [],
        blockingReasons: artifacts.report?.local_path?.blocking_reasons ?? [],
      }),
      state_label: artifacts.report?.state_label ?? 'completed',
      request_count: artifacts.summary?.request_count ?? artifacts.report?.request_count ?? artifacts.requests.length,
      flow_count: artifacts.flowSummary?.flow_count ?? artifacts.flowReport?.flow_count ?? artifacts.flows.length,
      summary_ref: refs.summary_ref,
      report_ref: refs.report_ref,
      flow_summary_ref: refs.flow_summary_ref,
      flow_report_ref: refs.flow_report_ref,
      har_ref: artifacts.har ? refs.har_ref : null,
      artifacts,
    }
  }

  try {
    const entry = await readLatestNetworkCaptureIndexEntry({ artifactsRoot, sessionId })
    if (!entry) {
      return null
    }
    const artifacts = await readCaptureArtifacts({ artifactsRoot, sessionId, captureId: entry.captureId })

    return {
      ...entry,
      proxy_path: artifacts.report?.proxy_path ?? entry.proxy_path ?? createCaptureProxyPathDescriptor({
        sessionId,
        captureLane: entry.capture_lane ?? entry.capture_mode ?? artifacts.report?.capture_lane ?? artifacts.report?.capture_mode ?? null,
        stateLabel: entry.state_label ?? artifacts.report?.state_label ?? 'completed',
        proxyEndpoint: entry.proxy_endpoint ?? artifacts.report?.proxy_endpoint ?? null,
        requestCount: artifacts.summary?.request_count ?? entry.request_count ?? artifacts.requests.length,
        flowCount: artifacts.flowSummary?.flow_count ?? entry.flow_count ?? artifacts.flows.length,
        summaryRef: entry.summary_ref,
        reportRef: entry.report_ref,
      }),
      local_path: entry.local_path ?? artifacts.report?.local_path ?? createCaptureLocalPathDescriptor({
        sessionId,
        targetPid: artifacts.report?.target_process?.pid ?? null,
        targetProcessName: artifacts.report?.target_process?.process_name ?? null,
        targetPids: artifacts.report?.target_process?.pids ?? [],
        targetProcessNames: artifacts.report?.target_process?.process_names ?? [],
        mediatedByLocalProxy: artifacts.report?.local_path?.mediated_by_local_proxy === true,
        mediatorPids: artifacts.report?.local_path?.mediator_pids ?? [],
        sameHostPath: artifacts.report?.local_path?.same_host_path === true,
        bindingConfidence: artifacts.report?.local_path?.binding_confidence,
        limitations: artifacts.report?.local_path?.limitations ?? [],
        blockingReasons: artifacts.report?.local_path?.blocking_reasons ?? [],
      }),
      artifacts,
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'capture_index_corrupt') {
      return { capture_index_corrupt: true }
    }
    throw error
  }
}

function applyRequestFilters(requests, input = {}) {
  const normalizedMethod = input.method?.toUpperCase()

  let filtered = requests.filter((request) => {
    if (input.hostContains && !String(request.host ?? '').includes(input.hostContains)) {
      return false
    }

    if (input.pathContains && !String(request.path ?? '').includes(input.pathContains)) {
      return false
    }

    if (normalizedMethod && String(request.method ?? '').toUpperCase() !== normalizedMethod) {
      return false
    }

    if (input.statusCode && Number(request.status_code) !== Number(input.statusCode)) {
      return false
    }

    return true
  })

  if (input.limit) {
    filtered = filtered.slice(0, input.limit)
  }

  return filtered
}

function applyFlowFilters(flows, input = {}) {
  const normalizedProtocol = String(input.protocol ?? '').trim().toLowerCase()
  const normalizedDirection = String(input.direction ?? '').trim().toLowerCase()

  let filtered = flows.filter((flow) => {
    const normalizedFlow = normalizeFlowSummaryEntry(flow)

    if (input.hostContains && !String(normalizedFlow.host ?? normalizedFlow.endpoint?.host ?? '').includes(input.hostContains)) {
      return false
    }

    if (
      normalizedProtocol
      && String(normalizedFlow.protocol_family ?? normalizedFlow.protocol ?? '').trim().toLowerCase() !== normalizedProtocol
    ) {
      return false
    }

    if (normalizedDirection && String(normalizedFlow.direction ?? '').trim().toLowerCase() !== normalizedDirection) {
      return false
    }

    return true
  }).map((flow) => normalizeFlowSummaryEntry(flow))

  if (input.limit) {
    filtered = filtered.slice(0, input.limit)
  }

  return filtered
}

function resolveBodyCaptureEnabled(input = {}) {
  if (typeof input.scope?.captureHttpBodies === 'boolean') {
    return input.scope.captureHttpBodies
  }

  return input.scope?.mode === 'http_observe_with_bodies'
}

function resolveBodyLimitBytes(input = {}) {
  if (typeof input.scope?.bodySizeLimitBytes === 'number' && input.scope.bodySizeLimitBytes >= 0) {
    return input.scope.bodySizeLimitBytes
  }

  return 32768
}

const DEFAULT_PROXY_HOST = '127.0.0.1'

async function allocateLoopbackPort(options = {}) {
  const createServerImpl = options.createServerImpl ?? createNetServer

  return new Promise((resolve, reject) => {
    const server = createServerImpl()
    server.once('error', reject)
    server.listen(0, DEFAULT_PROXY_HOST, () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : null
      server.close((error) => {
        if (error) {
          reject(error)
          return
        }
        if (!port) {
          reject(new Error('proxy_port_unavailable'))
          return
        }
        resolve(port)
      })
    })
  })
}

async function resolveProxyEndpoint(input = {}, options = {}) {
  const host = String(input.proxy?.host ?? options.defaultProxyHost ?? DEFAULT_PROXY_HOST).trim() || DEFAULT_PROXY_HOST
  const explicitPort = Number(input.proxy?.port ?? options.defaultProxyPort)
  const port = Number.isInteger(explicitPort) && explicitPort > 0
    ? explicitPort
    : await (options.allocateLoopbackPort ?? allocateLoopbackPort)(options)

  return {
    scheme: 'http',
    host,
    port,
  }
}

function createCaptureTarget(input = {}, captureLane) {
  if (captureLane !== 'local') {
    return null
  }

  const attachedPids = normalizeLocalCapturePidList(input.targetPids ?? (input.targetPid != null ? [input.targetPid] : []))
  const attachedProcessNames = normalizeLocalCaptureProcessNameList(input.targetProcessNames ?? (input.targetProcessName ? [input.targetProcessName] : []))

  return {
    process_name: input.targetProcessName ?? attachedProcessNames[0] ?? null,
    pid: input.targetPid ?? attachedPids[0] ?? null,
    process_names: attachedProcessNames,
    pids: attachedPids,
  }
}

function normalizeCaptureTargetProcess(input = {}) {
  if (!input || typeof input !== 'object') {
    return null
  }

  const attachedPids = normalizeLocalCapturePidList(
    input.pids
      ?? input.targetPids
      ?? ((input.pid ?? input.targetPid) != null ? [input.pid ?? input.targetPid] : []),
  )
  const attachedProcessNames = normalizeLocalCaptureProcessNameList(
    input.process_names
      ?? input.targetProcessNames
      ?? ((input.process_name ?? input.targetProcessName) ? [input.process_name ?? input.targetProcessName] : []),
  )
  const pid = Number(input.pid ?? input.targetPid)
  const hasPid = Number.isInteger(pid) && pid > 0
  const processName = normalizeLocalCaptureProcessNameList([input.process_name ?? input.targetProcessName])[0] ?? null

  if (!hasPid && attachedPids.length === 0 && attachedProcessNames.length === 0 && !processName) {
    return null
  }

  return {
    process_name: processName ?? attachedProcessNames[0] ?? null,
    pid: hasPid ? pid : attachedPids[0] ?? null,
    process_names: attachedProcessNames,
    pids: attachedPids,
  }
}

function createUnsupportedHostLogs(captureLane) {
  if (captureLane !== 'local') {
    return []
  }

  return [{
    message: 'WSL detected. OpenReverse local capture is unsupported on WSL 1/2. Use scope.captureLane="proxy" or run the local lane on a native host.',
  }]
}

function resolveRuntimeTopology(options = {}) {
  return options.runtimeTopology ?? 'windows_hosted'
}

function isWslToWindowsTopology(runtimeTopology) {
  return runtimeTopology === 'wsl_to_windows'
}

function resolveWorkerRequestTimeoutMs(input = {}, options = {}) {
  if (Number.isFinite(input.workerRequestTimeoutMs)) {
    return input.workerRequestTimeoutMs
  }
  if (Number.isFinite(input.requestTimeoutMs)) {
    return input.requestTimeoutMs
  }
  if (Number.isFinite(input.timeoutMs)) {
    return input.timeoutMs
  }
  return options.workerRequestTimeoutMs
}

function normalizeWorkerState(payload = {}, fallback = 'running') {
  return payload.stateLabel ?? payload.state_label ?? payload.status ?? fallback
}

function normalizeWorkerRequestCount(payload = {}) {
  return payload.requestCount
    ?? payload.request_count
    ?? payload.summary?.request_count
    ?? 0
}

function normalizeWorkerProxyEndpoint(payload = {}, fallback = null) {
  return payload.proxyEndpoint ?? payload.proxy_endpoint ?? fallback
}

function normalizeWorkerTargetProcess(payload = {}, fallback = null) {
  return payload.targetProcess ?? payload.target_process ?? fallback
}

function normalizeWorkerLocalPath(payload = {}, fallback = null) {
  return payload.localPath ?? payload.local_path ?? fallback
}

function normalizeAuthoritativeWorkerLocalPath(localPath, sessionId = null) {
  if (!localPath || typeof localPath !== 'object') {
    return null
  }

  return createCaptureLocalPathDescriptor({
    sessionId: localPath.session_id ?? sessionId ?? null,
    readinessState: localPath.readiness_state ?? 'ready',
    attachmentMode: localPath.attachment_mode,
    rootTarget: localPath.root_target ?? null,
    attachedPids: localPath.attached_pids ?? [],
    attachedProcessNames: localPath.attached_process_names ?? [],
    mediatedByLocalProxy: localPath.mediated_by_local_proxy === true,
    mediatorPids: localPath.mediator_pids ?? [],
    sameHostPath: localPath.same_host_path === true,
    bindingConfidence: localPath.binding_confidence,
    bindingStrategy: localPath.binding_strategy,
    membershipStability: localPath.membership_stability,
    limitations: localPath.limitations ?? [],
    blockingReasons: localPath.blocking_reasons ?? [],
  })
}

function createTargetProcessFromLocalPath(localPath = null) {
  if (!localPath || typeof localPath !== 'object') {
    return null
  }

  return normalizeCaptureTargetProcess({
    process_name: localPath.root_target?.process_name ?? null,
    pid: localPath.root_target?.pid ?? null,
    process_names: localPath.attached_process_names ?? [],
    pids: localPath.attached_pids ?? [],
  })
}

function hasBoundWorkerLocalAttachmentTruth(localPath = null) {
  if (!localPath || typeof localPath !== 'object') {
    return false
  }

  const attachmentMode = String(localPath.attachment_mode ?? '').trim()
  if (attachmentMode && attachmentMode !== 'unbound') {
    return true
  }

  return normalizeCaptureTargetProcess({
    process_name: localPath.root_target?.process_name ?? null,
    pid: localPath.root_target?.pid ?? null,
    process_names: localPath.attached_process_names ?? [],
    pids: localPath.attached_pids ?? [],
  }) !== null
}

function resolveManagedWorkerLocalCaptureTruth(workerResult = {}, sessionId = null) {
  const explicitLocalPath = normalizeAuthoritativeWorkerLocalPath(
    normalizeWorkerLocalPath(workerResult, null),
    sessionId,
  )
  const explicitTargetProcess = normalizeCaptureTargetProcess(
    normalizeWorkerTargetProcess(workerResult, null),
  )

  if (explicitLocalPath?.attachment_mode === 'unbound') {
    return {
      targetProcess: explicitTargetProcess ?? createTargetProcessFromLocalPath(explicitLocalPath),
      localPath: explicitLocalPath,
      hasAttachmentTruth: false,
      truthReason: 'explicitly_unbound',
    }
  }

  if (hasBoundWorkerLocalAttachmentTruth(explicitLocalPath)) {
    return {
      targetProcess: explicitTargetProcess ?? createTargetProcessFromLocalPath(explicitLocalPath),
      localPath: explicitLocalPath,
      hasAttachmentTruth: true,
      truthReason: 'worker_local_path',
    }
  }

  if (explicitTargetProcess) {
    return {
      targetProcess: explicitTargetProcess,
      localPath: createCaptureLocalPathDescriptor({
        sessionId,
        targetPid: explicitTargetProcess.pid ?? null,
        targetProcessName: explicitTargetProcess.process_name ?? null,
        targetPids: explicitTargetProcess.pids ?? [],
        targetProcessNames: explicitTargetProcess.process_names ?? [],
      }),
      hasAttachmentTruth: true,
      truthReason: 'worker_target_process',
    }
  }

  return {
    targetProcess: null,
    localPath: null,
    hasAttachmentTruth: false,
    truthReason: explicitLocalPath ? 'effectively_unbound' : 'missing',
  }
}

function createManagedWorkerLocalCaptureUnboundResult({
  captureId,
  sessionId,
  workerResult = {},
  targetProcess = null,
  localPath = null,
  refusalReason = 'local_capture_unbound',
  runtimeTopology,
  isWslHost,
}) {
  const normalizedTargetProcess = normalizeCaptureTargetProcess(targetProcess)
  const normalizedLocalPath = createLocalPathDescriptor({
    sessionId,
    readinessState: 'blocked',
    attachmentMode: 'unbound',
    rootTarget: localPath?.root_target ?? (normalizedTargetProcess
      ? {
        process_name: normalizedTargetProcess.process_name ?? null,
        pid: normalizedTargetProcess.pid ?? null,
      }
      : null),
    attachedPids: localPath?.attached_pids ?? [],
    attachedProcessNames: localPath?.attached_process_names ?? [],
    mediatedByLocalProxy: localPath?.mediated_by_local_proxy === true,
    mediatorPids: localPath?.mediator_pids ?? [],
    sameHostPath: localPath?.same_host_path === true,
    bindingConfidence: localPath?.binding_confidence ?? 'low',
    limitations: [...new Set([...(localPath?.limitations ?? []), refusalReason])],
    blockingReasons: [...new Set([...(localPath?.blocking_reasons ?? []), refusalReason])],
  })

  return {
    capture_id: captureId,
    ...createCaptureModeFields('local'),
    ...createRuntimeMetadata({
      captureMode: 'local',
      runtimeTopology,
      isWslHost,
    }),
    state_label: 'attachment_unbound',
    started_at: workerResult.startedAt ?? workerResult.started_at ?? null,
    target_process: normalizedTargetProcess,
    proxy_endpoint: normalizeWorkerProxyEndpoint(workerResult, null),
    local_path: normalizedLocalPath,
    proxy_path: createCaptureProxyPathDescriptor({
      sessionId,
      captureLane: 'local',
      stateLabel: 'attachment_unbound',
      proxyEndpoint: null,
    }),
    summary_ref: null,
    report_ref: null,
  }
}

function normalizeWorkerListRequests(payload = {}) {
  if (Array.isArray(payload)) {
    return payload
  }
  return Array.isArray(payload.requests) ? payload.requests : []
}

function summarizeRequests(requests = []) {
  const summary = {
    request_count: requests.length,
    hosts: {},
    methods: {},
    status_buckets: {},
    content_types: {},
    websocket_count: 0,
    first_seen_at: null,
    last_seen_at: null,
  }

  for (const request of requests) {
    const host = String(request.host ?? '').trim()
    if (host) {
      summary.hosts[host] = (summary.hosts[host] ?? 0) + 1
    }

    const method = String(request.method ?? '').trim().toUpperCase()
    if (method) {
      summary.methods[method] = (summary.methods[method] ?? 0) + 1
    }

    const statusCode = Number(request.status_code ?? request.statusCode)
    if (Number.isFinite(statusCode) && statusCode > 0) {
      const bucket = `${Math.floor(statusCode / 100)}xx`
      summary.status_buckets[bucket] = (summary.status_buckets[bucket] ?? 0) + 1
    }

    const contentType = String(request.content_type ?? request.contentType ?? '').trim()
    if (contentType) {
      summary.content_types[contentType] = (summary.content_types[contentType] ?? 0) + 1
    }

    if (request.websocket_messages?.length || request.is_websocket === true || request.isWebSocket === true) {
      summary.websocket_count += 1
    }

    const capturedAt = String(request.captured_at ?? request.capturedAt ?? '').trim()
    if (capturedAt) {
      if (!summary.first_seen_at || capturedAt < summary.first_seen_at) {
        summary.first_seen_at = capturedAt
      }
      if (!summary.last_seen_at || capturedAt > summary.last_seen_at) {
        summary.last_seen_at = capturedAt
      }
    }
  }

  return summary
}

function summarizeFlows(flows = []) {
  const summary = {
    flow_count: flows.length,
    protocol_buckets: {},
    protocol_family_buckets: {},
    transport_buckets: {},
    direction_buckets: {},
    first_seen_at: null,
    last_seen_at: null,
    started_at: null,
    finished_at: null,
  }

  for (const flow of flows) {
    const normalizedFlow = normalizeFlowSummaryEntry(flow)
    const protocol = String(normalizedFlow.protocol_family ?? '').trim().toLowerCase()
    incrementBucket(summary.protocol_buckets, protocol)
    incrementBucket(summary.protocol_family_buckets, protocol)

    incrementBucket(summary.transport_buckets, normalizedFlow.transport)

    const direction = String(normalizedFlow.direction ?? '').trim().toLowerCase()
    incrementBucket(summary.direction_buckets, direction)

    const firstSeenAt = String(normalizedFlow.started_at ?? normalizedFlow.first_seen_at ?? '').trim()
    if (firstSeenAt) {
      if (!summary.first_seen_at || firstSeenAt < summary.first_seen_at) {
        summary.first_seen_at = firstSeenAt
      }
      if (!summary.started_at || firstSeenAt < summary.started_at) {
        summary.started_at = firstSeenAt
      }
    }

    const lastSeenAt = String(normalizedFlow.finished_at ?? normalizedFlow.last_seen_at ?? '').trim()
    if (lastSeenAt) {
      if (!summary.last_seen_at || lastSeenAt > summary.last_seen_at) {
        summary.last_seen_at = lastSeenAt
      }
      if (!summary.finished_at || lastSeenAt > summary.finished_at) {
        summary.finished_at = lastSeenAt
      }
    }
  }

  return summary
}


async function materializeCanonicalCaptureArtifacts({
  artifactsRoot,
  sessionId,
  captureId,
  captureLane,
  proxyEndpoint,
  proxyPath = null,
  localPath = null,
  stateLabel,
  requests,
  requestDetails,
  flows = [],
  flowDetails = [],
  flowSummary = null,
  flowReport = null,
  spoolPayloadRoot = null,
  payloadFiles = [],
}) {
  const captureRoot = getCaptureRoot({ artifactsRoot, sessionId, captureId })
  await mkdir(captureRoot, { recursive: true })

  const summary = summarizeRequests(requests)
  const canonicalFlowSummary = flowSummary ?? summarizeFlows(flows)
  const refs = createCaptureRefs({ sessionId, captureId })
  const resolvedProxyPath = proxyPath ?? createCaptureProxyPathDescriptor({
    sessionId,
    captureLane,
    stateLabel,
    proxyEndpoint,
    requestCount: summary.request_count,
    flowCount: canonicalFlowSummary.flow_count,
    summaryRef: refs.summary_ref,
    reportRef: refs.report_ref,
  })
  const report = {
    capture_id: captureId,
    capture_mode: captureLane,
    capture_lane: captureLane,
    proxy_endpoint: proxyEndpoint,
    proxy_path: resolvedProxyPath,
    ...(localPath ? { local_path: localPath } : {}),
    state_label: stateLabel,
    request_count: summary.request_count,
    summary,
  }
  const canonicalFlowReport = flowReport ?? {
    capture_id: captureId,
    capture_mode: captureLane,
    capture_lane: captureLane,
    proxy_endpoint: proxyEndpoint,
    state_label: stateLabel,
    flow_count: canonicalFlowSummary.flow_count,
    flow_summary: canonicalFlowSummary,
  }

  await writeJsonArtifact(path.join(captureRoot, 'summary.json'), summary)
  await writeJsonArtifact(path.join(captureRoot, 'report.json'), report)
  await writeJsonArtifact(path.join(captureRoot, 'requests.index.json'), requests)
  await writeFile(
    path.join(captureRoot, 'requests.jsonl'),
    requests.map((entry) => JSON.stringify(entry)).join('\n') + (requests.length > 0 ? '\n' : ''),
    'utf8',
  )

  await Promise.all(requestDetails.map(async (detail) => {
    await writeJsonArtifact(path.join(captureRoot, `request-${detail.request_id}.json`), detail)
  }))
  await writeJsonArtifact(path.join(captureRoot, 'flow-summary.json'), canonicalFlowSummary)
  await writeJsonArtifact(path.join(captureRoot, 'flow-report.json'), canonicalFlowReport)
  await writeJsonArtifact(path.join(captureRoot, 'flows.index.json'), flows)
  await writeFile(
    path.join(captureRoot, 'flows.jsonl'),
    flows.map((entry) => JSON.stringify(entry)).join('\n') + (flows.length > 0 ? '\n' : ''),
    'utf8',
  )
  await Promise.all(flowDetails.map(async (detail) => {
    await writeJsonArtifact(path.join(captureRoot, `flow-${detail.flow_id}.json`), detail)
  }))
  const payloadPaths = collectFlowPayloadPaths(flowDetails)
  if (payloadFiles.length > 0) {
    await writeCanonicalPayloadFiles({
      captureRoot,
      files: payloadFiles,
      allowedLogicalPaths: payloadPaths,
    })
  } else if (spoolPayloadRoot && payloadPaths.length > 0) {
    await copyCanonicalPayloadFilesFromRoot({
      captureRoot,
      sourceRoot: spoolPayloadRoot,
      logicalPaths: payloadPaths,
    })
  }

  return {
    captureRoot,
    summary,
    report,
    requests,
    flowSummary: canonicalFlowSummary,
    flowReport: canonicalFlowReport,
    flows,
    flowDetails,
  }
}

const MAX_RUNTIME_LOG_LINES = 50

function appendRuntimeLog(runtimeLogs, rawMessage) {
  const message = String(rawMessage ?? '').trim()
  if (!message) {
    return
  }

  runtimeLogs.push(message)
  if (runtimeLogs.length > MAX_RUNTIME_LOG_LINES) {
    runtimeLogs.splice(0, runtimeLogs.length - MAX_RUNTIME_LOG_LINES)
  }
}

function attachRuntimeOutput(runtimeLogs, stream) {
  if (!stream?.on) {
    return
  }

  let buffer = ''
  stream.on('data', (chunk) => {
    buffer += Buffer.from(chunk).toString('utf8')
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      appendRuntimeLog(runtimeLogs, line)
    }
  })
  stream.on('end', () => {
    if (buffer) {
      appendRuntimeLog(runtimeLogs, buffer)
    }
  })
}

function resolveRuntimeFailureReason(capture) {
  if (typeof capture?.failure_reason === 'string' && capture.failure_reason.trim()) {
    return capture.failure_reason
  }

  const text = capture.runtimeLogs.join('\n')
  if (/elevat(?:e|ing) privileges|sudo:|password is required/i.test(text)) {
    return 'mitmproxy_elevation_required'
  }

  return 'mitmproxy_runtime_exited'
}

function createActiveCaptureStateFromCapture(capture) {
  return {
    session_id: capture.sessionId,
    capture_id: capture.captureId,
    state_label: capture.stateLabel ?? 'running',
    capture_mode: capture.captureLane,
    capture_lane: capture.captureLane,
    runtime_topology: capture.runtimeTopology,
    started_at: capture.startedAt,
    proxy_endpoint: capture.proxyEndpoint ?? null,
    proxy_path: createCaptureProxyPathDescriptor({
      sessionId: capture.sessionId,
      captureLane: capture.captureLane,
      stateLabel: capture.stateLabel ?? 'running',
      proxyEndpoint: capture.proxyEndpoint ?? null,
    }),
    local_path: capture.localPath ?? (capture.captureLane === 'local'
      ? createCaptureLocalPathDescriptor({
        sessionId: capture.sessionId,
        targetPid: capture.targetProcess?.pid ?? null,
        targetProcessName: capture.targetProcess?.process_name ?? null,
        targetPids: capture.targetProcess?.pids ?? [],
        targetProcessNames: capture.targetProcess?.process_names ?? [],
        mediatedByLocalProxy: capture.localPath?.mediated_by_local_proxy === true,
        mediatorPids: capture.localPath?.mediator_pids ?? [],
        sameHostPath: capture.localPath?.same_host_path === true,
        bindingConfidence: capture.localPath?.binding_confidence,
        limitations: capture.localPath?.limitations ?? [],
        blockingReasons: capture.localPath?.blocking_reasons ?? [],
      })
      : null),
    target_process: capture.targetProcess ?? null,
    transport: capture.transport,
    ...(capture.failure_reason ? { failure_reason: capture.failure_reason } : {}),
    ...(capture.failure_logs?.length ? { failure_logs: capture.failure_logs } : {}),
  }
}

function isRecoverableWorkerDetailReadError(error) {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /request_not_found|flow_not_found|Request not found|Flow not found/i.test(message)
}

async function readWorkerRequestDetailsBestEffort(capture, requests = []) {
  const settled = await Promise.allSettled(requests.map(async (request) => capture.workerClient.getRequest({
    sessionId: capture.sessionId,
    captureId: capture.captureId,
    requestId: request.request_id,
  })))
  const details = []
  for (const result of settled) {
    if (result.status === 'fulfilled') {
      details.push(result.value)
      continue
    }
    if (isRecoverableWorkerDetailReadError(result.reason)) {
      continue
    }
    throw result.reason
  }
  return details
}

async function readWorkerFlowDetailsBestEffort(capture, flows = []) {
  const settled = await Promise.allSettled(flows.map(async (flow) => capture.workerClient.getFlow({
    sessionId: capture.sessionId,
    captureId: capture.captureId,
    flowId: flow.flow_id,
  })))
  const details = []
  for (const result of settled) {
    if (result.status === 'fulfilled') {
      details.push(result.value)
      continue
    }
    if (isRecoverableWorkerDetailReadError(result.reason)) {
      continue
    }
    throw result.reason
  }
  return details
}

function createCaptureFromActiveState(state, extras = {}) {
  return {
    sessionId: state.session_id,
    captureId: state.capture_id,
    captureLane: state.capture_lane,
    runtimeTopology: state.runtime_topology,
    proxyEndpoint: state.proxy_endpoint ?? null,
    proxyPath: state.proxy_path ?? null,
    localPath: state.local_path ?? null,
    startedAt: state.started_at,
    targetProcess: state.target_process ?? null,
    stateLabel: state.state_label ?? 'running',
    transport: state.transport,
    ...extras,
  }
}

function createRuntimeFailureFromState(state, logs = [], reason = null) {
  const runtimeLogs = Array.isArray(logs)
    ? logs.map((entry) => String(entry ?? '').trim()).filter(Boolean)
    : []
  const failureReason = reason ?? state?.failure_reason ?? resolveRuntimeFailureReason({
    runtimeLogs,
  })
  return {
    sessionId: state.session_id,
    captureId: state.capture_id,
    captureLane: state.capture_lane,
    runtimeTopology: state.runtime_topology,
    proxyEndpoint: state.proxy_endpoint ?? null,
    startedAt: state.started_at ?? null,
    targetProcess: state.target_process ?? null,
    transport: state.transport,
    runtimeLogs,
    failure_reason: failureReason,
    exitCode: null,
    exitSignal: null,
  }
}

function hasActionableRuntimeFailure(capture) {
  const runtimeLogs = Array.isArray(capture?.runtimeLogs) ? capture.runtimeLogs : []
  if ((capture.exitCode !== null && capture.exitCode !== undefined) && capture.exitCode !== 0) {
    return true
  }

  if (capture.exitSignal && capture.exitSignal !== 'SIGTERM') {
    return true
  }

  return /error|failed|sudo:|not permitted/i.test(runtimeLogs.join('\n'))
}

function formatRuntimeFailureLogs(capture, options = {}) {
  const logs = [...capture.runtimeLogs]

  if (capture.exitCode !== null && capture.exitCode !== undefined) {
    logs.push(`mitmdump exited with code ${capture.exitCode}.`)
  } else if (capture.exitSignal) {
    logs.push(`mitmdump exited with signal ${capture.exitSignal}.`)
  } else if (capture.transport?.kind === 'windows_worker_http') {
    logs.push('Windows network worker could not continue serving the active capture.')
  } else {
    logs.push('mitmdump exited before OpenReverse observed any persisted capture artifacts.')
  }

  if (capture.captureLane === 'local' && isWslEnvironment(options)) {
    logs.push('Host note: WSL detected. OpenReverse currently starts mitmdump in local mode, and mitmproxy local capture is not supported on WSL 1/2.')
  }

  return logs.map((message) => ({ message }))
}

function classifyManagedWorkerStartError(error) {
  if (error?.code === 'windows_network_worker_timeout') {
    return {
      refusalReason: 'windows_network_worker_timeout',
      message: `Windows network worker startCapture request timed out: ${error.message}`,
    }
  }

  if (error?.code === 'capture_already_running' && error?.status === 409) {
    const payloadMessage = typeof error?.payload?.message === 'string' && error.payload.message.trim()
      ? error.payload.message.trim()
      : error.message
    return {
      refusalReason: 'worker_capture_already_running',
      message: `Windows network worker reported capture already running: ${payloadMessage}`,
    }
  }

  return null
}

function isWorkerCaptureNotFoundError(error) {
  const code = typeof error?.code === 'string' ? error.code.trim() : ''
  if (code === 'capture_not_found') {
    return true
  }

  const message = typeof error?.message === 'string' ? error.message.trim() : ''
  return /capture_not_found/i.test(message)
}

function formatActiveCaptureProbeFailureLogs(error) {
  return [{
    message: error instanceof Error ? error.message : String(error),
  }]
}

export function createOpenReverseNetworkProvider(options = {}) {
  const artifactsRoot = getArtifactsRoot(options)
  const inspectRuntime = options.inspectMitmproxyRuntime ?? inspectMitmproxyRuntime
  const spawnRuntime = options.spawnMitmproxyRuntime ?? spawnMitmproxyRuntime
  const stopRuntimeHandle = options.stopMitmproxyRuntime ?? stopMitmproxyRuntime
  const stopRuntimeByProcessId = options.stopMitmdumpProcessById ?? stopMitmdumpProcessById
  const isRuntimeProcessAlive = options.isMitmdumpProcessAlive ?? isMitmdumpProcessAlive
  const runtimeTopology = resolveRuntimeTopology(options)
  const isWslHost = isWslEnvironment(options)
  const networkHostRuntime = options.networkHostRuntime
    ?? (isWslToWindowsTopology(runtimeTopology)
      ? createOpenReverseNetworkHostRuntime({
        ...options.networkHostRuntimeOptions,
        execFileImpl: options.execFileImpl,
        fetchImpl: options.fetchImpl,
      })
      : null)
  const createWorkerClient = options.createWindowsNetworkWorkerClient
    ?? ((input = {}) => createWindowsNetworkWorkerClient({
      ...input,
      fetchImpl: input.fetchImpl ?? options.fetchImpl,
      requestTimeoutMs: resolveWorkerRequestTimeoutMs(input, options),
    }))
  let providerApi = null
  const evaluateMihomoCaptureVerification = options.evaluateMihomoCaptureVerification
    ?? (async (input = {}) => runMihomoIngressCaptureProof({
      ...options,
      ...input,
      provider: providerApi,
    }))
  const evaluateMihomoRestoreConvergence = options.evaluateMihomoRestoreConvergence
    ?? (async (input = {}) => evaluateMihomoRestoreConvergenceViaProxyCapture({
      ...options,
      ...input,
      provider: providerApi,
    }))
  const discoverWindowsMihomoIngressHints = options.discoverWindowsMihomoIngressHints
    ?? discoverDefaultWindowsMihomoIngressHints
  const discoverWindowsMihomoRestorePath = options.discoverWindowsMihomoRestorePath
    ?? discoverDefaultWindowsMihomoRestorePath
  const ingressActionRunner = createIngressProviderActionRunner({
    createMihomoControllerClient: options.createMihomoControllerClient,
    buildMihomoOverlayPayload: options.buildMihomoOverlayPayload,
    probeMihomoProvider: options.probeMihomoProvider,
    evaluateMihomoCaptureVerification,
    evaluateMihomoRestoreConvergence,
  })
  const runningCaptures = new Map()
  const runtimeFailures = new Map()
  let networkHostRuntimeHandle

async function resolveProxyLaneIngress(input = {}, {
  captureLane,
  proxyPath,
  workerEndpoint,
} = {}) {
    const declarations = resolvePreflightIngressDeclarations(input, captureLane)
    const proxyEndpoint = resolveNetworkIngressProxyEndpoint({
      proxyPath,
      workerEndpoint,
    })
    const explicitNetworkIngress = createNetworkIngressBaseline({ proxyEndpoint })
    const explicitProxyIngress = createCompatProxyIngressFromNetworkIngress(explicitNetworkIngress)

    if (!declarations.accepted_ingress_families.includes('external_managed_ingress')) {
      return {
        networkIngress: explicitNetworkIngress,
        proxyIngress: explicitProxyIngress,
        ingressProviderProbe: null,
        targetActionability: buildPreflightTargetActionability(explicitNetworkIngress),
      }
    }
    if (declarations.preferred_ingress_family === 'explicit_proxy_ingress') {
      return {
        networkIngress: explicitNetworkIngress,
        proxyIngress: explicitProxyIngress,
        ingressProviderProbe: null,
        targetActionability: buildPreflightTargetActionability(explicitNetworkIngress),
      }
    }

    const providerKinds = declarations.external_managed_provider_hints.provider_kinds ?? ['mihomo']
    if (!providerKinds.includes('mihomo')) {
      return {
        networkIngress: explicitNetworkIngress,
        proxyIngress: explicitProxyIngress,
        ingressProviderProbe: null,
        targetActionability: buildPreflightTargetActionability(explicitNetworkIngress),
      }
    }

    const scopeTarget = normalizeWindowsExecutableProcessName(resolvePreflightScopeTarget(input))
    let controllerCandidates = normalizePreflightControllerCandidates(input)
    let providerInstanceIdentity = input.providerInstanceIdentity ?? input.provider_instance_identity ?? null
    let ingressProviderProbe = null
    let networkIngressRuntimeState = null
    let discoveredMihomoHints = null
    let resolvedRestorePath = input.restorePath ?? input.restore_path ?? null

    if (controllerCandidates.length === 0) {
      try {
        discoveredMihomoHints = await discoverWindowsMihomoIngressHints({
          ...options,
          ...input,
          scopeTarget,
          includeProbe: false,
        })
        const discoveredControllerCandidates = projectDiscoveredMihomoControllerCandidates(discoveredMihomoHints)
        if (discoveredControllerCandidates.length > 0) {
          controllerCandidates = discoveredControllerCandidates
          if (
            !providerInstanceIdentity
            && discoveredControllerCandidates.length === 1
            && typeof discoveredControllerCandidates[0].provider_instance_identity === 'string'
            && discoveredControllerCandidates[0].provider_instance_identity.length > 0
          ) {
            providerInstanceIdentity = discoveredControllerCandidates[0].provider_instance_identity
          }
        }
      } catch {}
    }

    networkIngressRuntimeState = createPreflightRuntimeIngressState({
      providerKind: 'mihomo',
      providerInstanceIdentity,
      controllerCandidates,
      restorePath: resolvedRestorePath
        ?? resolveDiscoveredMihomoRestorePath({
          discoveredHints: discoveredMihomoHints,
          providerInstanceIdentity,
        }),
    })

    if (controllerCandidates.length > 0) {
      try {
        const probeAction = await ingressActionRunner.run({
          actionClass: 'provider_probe',
          sessionId: input.sessionId,
          providerInstanceIdentity,
          controllerCandidates,
        })
        if (probeAction?.success === true && probeAction.result?.ingress_provider_probe) {
          ingressProviderProbe = validateIngressProviderProbe(probeAction.result.ingress_provider_probe)
          if (
            !resolvedRestorePath
            && ingressProviderProbe.controller_transport === 'windows_named_pipe_controller'
            && probeAction.result?.read_path_truth?.configs
          ) {
            try {
              const restorePathDiscovery = await discoverWindowsMihomoRestorePath({
                ...options,
                ...input,
                configSummary: probeAction.result.read_path_truth.configs,
                controllerSocketPath: resolveControllerSocketPath({
                  controllerCandidates,
                  providerInstanceIdentity:
                    ingressProviderProbe.provider_instance_identity
                    ?? providerInstanceIdentity,
                }),
              })
              if (restorePathDiscovery?.status === 'resolved' && restorePathDiscovery.selected_path) {
                resolvedRestorePath = restorePathDiscovery.selected_path
              }
            } catch {}
          }
          networkIngressRuntimeState = createPreflightRuntimeIngressState({
            providerKind: 'mihomo',
            providerInstanceIdentity: ingressProviderProbe.provider_instance_identity ?? providerInstanceIdentity,
            controllerCandidates,
            restorePath: resolvedRestorePath
              ?? resolveDiscoveredMihomoRestorePath({
                discoveredHints: discoveredMihomoHints,
                providerInstanceIdentity:
                  ingressProviderProbe.provider_instance_identity
                  ?? providerInstanceIdentity,
              }),
          })
          const probeReasonCodes = ingressProviderProbe.reason_codes ?? []
          if (probeReasonCodes.length === 0 && probeAction.result?.read_path_truth?.configs) {
            const networkIngress = synthesizeExternalManagedNetworkIngress({
              scopeTarget,
              proxyEndpoint,
              ingressProviderProbe,
            })
            return {
              networkIngress,
              proxyIngress: null,
              ingressProviderProbe,
              networkIngressRuntimeState,
              targetActionability: buildPreflightTargetActionability(networkIngress),
            }
          }
        }
      } catch {}
    }

    const fallbackNetworkIngress = explicitNetworkIngress
    return {
      networkIngress: fallbackNetworkIngress,
      proxyIngress: explicitProxyIngress,
      ingressProviderProbe,
      networkIngressRuntimeState,
      targetActionability: buildPreflightTargetActionability(fallbackNetworkIngress),
    }
  }

  async function allocateCaptureId(sessionId) {
    return allocateNetworkCaptureId({
      artifactsRoot,
      sessionId,
    })
  }

  function resolveInMemoryActiveCapture(input = {}) {
    const capture = runningCaptures.get(input.sessionId)
    if (!capture) {
      return null
    }

    if (input.captureId && input.captureId !== capture.captureId) {
      return null
    }

    return capture
  }

  function readRunningCapture(input = {}) {
    return resolveInMemoryActiveCapture(input)
  }

  async function readCheckpointActiveCaptureState(input = {}) {
    const state = await readNetworkActiveCaptureState({
      artifactsRoot,
      sessionId: input.sessionId,
    })
    if (!state) {
      return null
    }

    if (input.captureId && input.captureId !== state.capture_id) {
      return null
    }

    return state
  }

  async function readAllCheckpointActiveCaptureStates() {
    return listNetworkActiveCaptureStates({ artifactsRoot })
  }

  async function clearActiveCaptureStateForSession(sessionId, captureId) {
    await clearNetworkActiveCaptureState({
      artifactsRoot,
      sessionId,
      captureId,
    })
  }

  async function persistActiveCaptureState(capture) {
    await writeNetworkActiveCaptureState({
      artifactsRoot,
      sessionId: capture.sessionId,
      state: createActiveCaptureStateFromCapture(capture),
    })
  }

  async function readCheckpointPreparedWorkerState(input = {}) {
    if (!input.sessionId) {
      return null
    }
    return readNetworkPreparedWorkerState({
      artifactsRoot,
      sessionId: input.sessionId,
    })
  }

  async function readAllCheckpointPreparedWorkerStates() {
    return listNetworkPreparedWorkerStates({ artifactsRoot })
  }

  async function clearPreparedWorkerStateForSession(sessionId) {
    if (!sessionId) {
      return false
    }
    return clearNetworkPreparedWorkerState({
      artifactsRoot,
      sessionId,
    })
  }

  async function clearPreparedWorkerStatesExcept(sessionId) {
    const states = await readAllCheckpointPreparedWorkerStates()
    await Promise.all(states
      .filter((state) => state.session_id !== sessionId)
      .map(async (state) => clearPreparedWorkerStateForSession(state.session_id)))
  }

  function createPreparedWorkerState({ sessionId, handle }) {
    return {
      session_id: sessionId,
      runtime_topology: runtimeTopology,
      host_state: 'started',
      local_lane_state: 'prepared',
      prepared_at: new Date().toISOString(),
      transport: {
        kind: 'windows_worker_http',
        endpoint: handle.endpoint,
        token: handle.token,
        worker_id: handle.health?.workerId ?? handle.workerId,
        process_id: handle.health?.processId ?? handle.pid,
      },
      local_path: handle.localPath ?? null,
      target_hint: handle.localPath?.root_target
        ? {
          target_process_name: handle.localPath.root_target.process_name ?? null,
          target_pid: handle.localPath.root_target.pid ?? null,
        }
        : null,
    }
  }

  async function persistPreparedWorkerState({ sessionId, handle }) {
    await clearPreparedWorkerStatesExcept(sessionId)
    await writeNetworkPreparedWorkerState({
      artifactsRoot,
      sessionId,
      state: createPreparedWorkerState({ sessionId, handle }),
    })
  }

  async function resolveCheckpointPreparedWorker(input = {}) {
    const state = await readCheckpointPreparedWorkerState(input)
    if (!state) {
      return { state: null, handle: null }
    }

    const workerClient = createWorkerClient({
      endpoint: state.transport.endpoint,
      token: state.transport.token,
      requestTimeoutMs: resolveWorkerRequestTimeoutMs(input, options),
    })
    try {
      const health = await workerClient.healthCheck()
      return {
        state,
        handle: decorateWorkerHandle({
          endpoint: state.transport.endpoint,
          token: state.transport.token,
          pid: health?.processId ?? state.transport.process_id,
          workerId: health?.workerId ?? state.transport.worker_id,
          health,
          localPath: state.local_path ?? null,
        }, { localLanePrepared: true }),
      }
    } catch {
      await clearPreparedWorkerStateForSession(state.session_id)
      return { state, handle: null }
    }
  }

  async function tryReattachLateManagedWorkerCapture(input = {}) {
    if (!isManagedWorkerBoundary(input) || !input.sessionId) {
      return null
    }

    let workerHandle = networkHostRuntimeHandle
    if (!workerHandle) {
      const checkpointPreparedWorker = await resolveCheckpointPreparedWorker(input)
      workerHandle = checkpointPreparedWorker.handle
    }
    if (!workerHandle) {
      return null
    }

    const workerClient = createWorkerClient({
      endpoint: workerHandle.endpoint,
      token: workerHandle.token,
      requestTimeoutMs: resolveWorkerRequestTimeoutMs(input, options),
    })

    let workerResult
    try {
      workerResult = await workerClient.getCaptureBySession({ sessionId: input.sessionId })
    } catch {
      return null
    }

    const captureId = workerResult.captureId ?? workerResult.capture_id
    if (!captureId) {
      return null
    }
    if (input.captureId && input.captureId !== captureId) {
      return null
    }

    const captureLane = workerResult.captureMode
      ?? workerResult.capture_mode
      ?? input.scope?.captureLane
      ?? input.scope?.mode
      ?? 'proxy'
    const persisted = await persistManagedWorkerRunningCapture({
      input,
      captureId,
      captureLane,
      workerClient,
      workerHandle,
      workerResult,
    })
    return persisted.capture ?? null
  }

  async function markCheckpointRuntimeFailure(state, failure) {
    const nextState = {
      ...state,
      state_label: 'runtime_exited',
      failure_reason: failure.failure_reason,
      failure_logs: failure.runtimeLogs,
    }
    runtimeFailures.set(state.session_id, failure)
    await writeNetworkActiveCaptureState({
      artifactsRoot,
      sessionId: state.session_id,
      state: nextState,
    })
    return failure
  }

  async function reconcileInMemoryRuntimeFailure(capture, { exitCode, exitSignal } = {}) {
    if (!capture || capture.stopRequested || capture.runtimeFailureRecorded) {
      return null
    }
    if (capture.transport?.kind !== 'local_process' && !capture.child) {
      return null
    }

    const childExitCode = capture.child?.exitCode
    const childExitSignal = capture.child?.signalCode ?? capture.child?.exitSignal ?? null
    if (exitCode !== undefined) {
      capture.exitCode = exitCode
    } else if (capture.exitCode == null && childExitCode != null) {
      capture.exitCode = childExitCode
    }
    if (exitSignal !== undefined) {
      capture.exitSignal = exitSignal
    } else if (capture.exitSignal == null && childExitSignal != null) {
      capture.exitSignal = childExitSignal
    }

    const exited = capture.exitCode != null || capture.exitSignal != null
    if (!exited && !hasActionableRuntimeFailure(capture)) {
      return null
    }

    capture.runtimeFailureRecorded = true
    const active = runningCaptures.get(capture.sessionId)
    if (active?.captureId === capture.captureId) {
      runningCaptures.delete(capture.sessionId)
    }
    return markCheckpointRuntimeFailure(
      createActiveCaptureStateFromCapture(capture),
      {
        sessionId: capture.sessionId,
        captureId: capture.captureId,
        args: capture.args,
        captureLane: capture.captureLane,
        proxyEndpoint: capture.proxyEndpoint,
        startedAt: capture.startedAt,
        targetProcess: capture.targetProcess,
        transport: capture.transport,
        runtimeLogs: [...capture.runtimeLogs],
        exitCode: capture.exitCode,
        exitSignal: capture.exitSignal,
        failure_reason: resolveRuntimeFailureReason(capture),
      },
    )
  }

  function createReattachedWorkerClient(state, input = {}) {
    return createWorkerClient({
      endpoint: state.transport.endpoint,
      token: state.transport.token,
      requestTimeoutMs: resolveWorkerRequestTimeoutMs(input, options),
    })
  }

  async function probeRunningManagedWorkerCheckpoint(state, input = {}) {
    const workerClient = createReattachedWorkerClient(state, input)

    try {
      await workerClient.getCaptureStatus({
        sessionId: state.session_id,
        captureId: state.capture_id,
      })

      return {
        status: 'live',
        capture: createCaptureFromActiveState(state, {
          workerClient,
          workerHandle: {
            endpoint: state.transport.endpoint,
            token: state.transport.token,
            pid: state.transport.process_id,
            workerId: state.transport.worker_id,
            health: null,
          },
        }),
      }
    } catch (error) {
      if (isWorkerCaptureNotFoundError(error)) {
        await clearActiveCaptureStateForSession(state.session_id, state.capture_id)
        runtimeFailures.delete(state.session_id)
        return { status: 'stale_not_found' }
      }

      return {
        status: 'probe_failed',
        error,
      }
    }
  }

  async function resolveCheckpointActiveCapture(input = {}) {
    const state = await readCheckpointActiveCaptureState(input)
    if (!state) {
      return { state: null, capture: null, failure: null, probeFailure: null }
    }

    if (state.state_label !== 'running') {
      const failure = createRuntimeFailureFromState(
        state,
        Array.isArray(state.failure_logs) ? state.failure_logs : [],
        state.failure_reason ?? null,
      )
      runtimeFailures.set(state.session_id, failure)
      return { state, capture: null, failure, probeFailure: null }
    }

    if (state.transport.kind === 'windows_worker_http') {
      const probed = await probeRunningManagedWorkerCheckpoint(state, input)
      if (probed.status === 'live') {
        return {
          state,
          capture: probed.capture,
          failure: null,
          probeFailure: null,
        }
      }
      if (probed.status === 'stale_not_found') {
        return { state, capture: null, failure: null, probeFailure: null }
      }
      return { state, capture: null, failure: null, probeFailure: probed.error }
    }

    const alive = await isRuntimeProcessAlive(state.transport.process_id, options)
    if (!alive) {
      const failure = await markCheckpointRuntimeFailure(
        state,
        createRuntimeFailureFromState(state, [
          `mitmdump process ${state.transport.process_id} is no longer running for active capture ${state.capture_id}.`,
        ]),
      )
      return { state, capture: null, failure, probeFailure: null }
    }

    return {
      state,
      capture: createCaptureFromActiveState(state),
      failure: null,
      probeFailure: null,
    }
  }

  function readRuntimeFailure(input = {}) {
    const failure = runtimeFailures.get(input.sessionId)
    if (!failure) {
      return null
    }

    if (input.captureId && input.captureId !== failure.captureId) {
      return null
    }

    return failure
  }

  async function resolveActiveCapture(input = {}) {
    const inMemoryCapture = resolveInMemoryActiveCapture(input)
    if (inMemoryCapture) {
      const failure = await reconcileInMemoryRuntimeFailure(inMemoryCapture)
      if (failure) {
        return { capture: null, failure, probeFailure: null, source: 'memory_failure' }
      }
      return { capture: inMemoryCapture, failure: null, probeFailure: null, source: 'memory' }
    }

    const checkpoint = await resolveCheckpointActiveCapture(input)
    if (checkpoint.capture) {
      return { capture: checkpoint.capture, failure: null, probeFailure: null, source: 'checkpoint' }
    }
    if (checkpoint.failure) {
      return { capture: null, failure: checkpoint.failure, probeFailure: null, source: 'checkpoint_failure' }
    }
    if (checkpoint.probeFailure) {
      return { capture: null, failure: null, probeFailure: checkpoint.probeFailure, source: 'checkpoint_probe_failure' }
    }

    const lateReattachedCapture = await tryReattachLateManagedWorkerCapture(input)
    if (lateReattachedCapture) {
      return { capture: lateReattachedCapture, failure: null, probeFailure: null, source: 'late_reattach' }
    }

    const failure = readRuntimeFailure(input)
    if (failure) {
      return { capture: null, failure, probeFailure: null, source: 'runtime_failure' }
    }

    return { capture: null, failure: null, probeFailure: null, source: null }
  }

  async function ensureNoLiveCheckpoint(input = {}) {
    const checkpointState = await readCheckpointActiveCaptureState(input)
    if (!checkpointState) {
      return { capture: null, probeFailure: null }
    }

    const checkpoint = await resolveCheckpointActiveCapture(input)
    if (checkpoint.capture) {
      return { capture: checkpoint.capture, probeFailure: null }
    }
    if (checkpoint.probeFailure) {
      return { capture: null, probeFailure: checkpoint.probeFailure }
    }

    if (checkpointState.state_label !== 'running' || checkpoint.failure) {
      await clearActiveCaptureStateForSession(checkpointState.session_id, checkpointState.capture_id)
      runtimeFailures.delete(checkpointState.session_id)
    }

    return { capture: null, probeFailure: null }
  }

  async function aggregateRuntimeConfigFromCheckpoints() {
    const checkpointStates = await readAllCheckpointActiveCaptureStates()
    let firstFailure = null
    let healthyCapture = null
    let firstProbeFailure = null

    for (const checkpointState of checkpointStates) {
      const checkpoint = await resolveCheckpointActiveCapture({
        sessionId: checkpointState.session_id,
        captureId: checkpointState.capture_id,
      })
      if (checkpoint.capture?.workerHandle) {
        healthyCapture = checkpoint.capture
        break
      }
      if (!firstFailure && checkpoint.failure) {
        firstFailure = {
          state: checkpointState,
          failure: checkpoint.failure,
        }
      }
      if (!firstProbeFailure && checkpoint.probeFailure) {
        firstProbeFailure = {
          state: checkpointState,
          error: checkpoint.probeFailure,
        }
      }
    }

    if (healthyCapture?.workerHandle) {
      const localLanePrepared = healthyCapture.captureLane === 'local'
      return createRuntimeConfigPayload({
        handle: {
          endpoint: healthyCapture.workerHandle.endpoint,
          pid: healthyCapture.workerHandle.health?.processId ?? healthyCapture.transport.process_id,
          workerId: healthyCapture.workerHandle.health?.workerId ?? healthyCapture.transport.worker_id,
          health: healthyCapture.workerHandle.health,
          localLanePrepared,
        },
        hostState: 'started',
        localLaneState: localLanePrepared ? 'prepared' : 'not_prepared',
        blockingReasons: localLanePrepared ? [] : ['local_prepare_required'],
      })
    }

    if (firstFailure) {
      const localLanePrepared = false
      return createRuntimeConfigPayload({
        handle: {
          endpoint: firstFailure.state.transport.kind === 'windows_worker_http' ? firstFailure.state.transport.endpoint : null,
          pid: firstFailure.state.transport.process_id,
          workerId: firstFailure.state.transport.kind === 'windows_worker_http' ? firstFailure.state.transport.worker_id : null,
          localLanePrepared,
        },
        hostState: 'unhealthy',
        localLaneState: 'not_prepared',
        blockingReasons: [resolveRuntimeFailureReason(firstFailure.failure)],
      })
    }

    if (firstProbeFailure) {
      return createRuntimeConfigPayload({
        handle: {
          endpoint: firstProbeFailure.state.transport.kind === 'windows_worker_http' ? firstProbeFailure.state.transport.endpoint : null,
          pid: firstProbeFailure.state.transport.process_id,
          workerId: firstProbeFailure.state.transport.kind === 'windows_worker_http' ? firstProbeFailure.state.transport.worker_id : null,
          localLanePrepared: false,
        },
        hostState: 'unhealthy',
        localLaneState: 'not_prepared',
        blockingReasons: ['active_capture_probe_failed'],
      })
    }

    const preparedStates = await readAllCheckpointPreparedWorkerStates()
    for (const preparedState of preparedStates) {
      const resolved = await resolveCheckpointPreparedWorker({
        sessionId: preparedState.session_id,
      })
      if (resolved.handle) {
        return createRuntimeConfigPayload({
          handle: resolved.handle,
          hostState: 'started',
          localLaneState: 'prepared',
          blockingReasons: [],
        })
      }
    }

    return null
  }

  async function inspectManagedWorkerActiveCaptureBlocker() {
    if (runningCaptures.size > 0) {
      return { status: 'live_capture' }
    }

    const checkpointStates = await readAllCheckpointActiveCaptureStates()
    for (const checkpointState of checkpointStates) {
      const checkpoint = await resolveCheckpointActiveCapture({
        sessionId: checkpointState.session_id,
        captureId: checkpointState.capture_id,
      })
      if (checkpoint.capture) {
        return { status: 'live_capture', capture: checkpoint.capture }
      }
      if (checkpoint.probeFailure) {
        return {
          status: 'probe_failed',
          error: checkpoint.probeFailure,
          checkpointState,
        }
      }
    }

    return { status: 'clear' }
  }

  function resolveManagedWorkerLocalPreflightBlocker(blocker, { captureLane, localReady }) {
    if (captureLane !== 'local' || localReady) {
      return { refusalReason: undefined, blockingReasons: [] }
    }
    if (blocker.status === 'live_capture') {
      return {
        refusalReason: 'local_prepare_requires_idle_worker',
        blockingReasons: ['local_prepare_requires_idle_worker'],
      }
    }
    if (blocker.status === 'probe_failed') {
      return {
        refusalReason: 'active_capture_probe_failed',
        blockingReasons: ['active_capture_probe_failed'],
      }
    }
    return {
      refusalReason: 'local_prepare_required',
      blockingReasons: ['local_prepare_required'],
    }
  }

  function createActiveCaptureProbeFailureResponse(error) {
    return refusal('active_capture_probe_failed', null, formatActiveCaptureProbeFailureLogs(error))
  }

  function createShutdownRuntimeFailure(capture) {
    return {
      sessionId: capture.sessionId,
      captureId: capture.captureId,
      captureLane: capture.captureLane,
      runtimeTopology: capture.runtimeTopology,
      proxyEndpoint: capture.proxyEndpoint,
      startedAt: capture.startedAt,
      targetProcess: capture.targetProcess,
      transport: capture.transport,
      runtimeLogs: [
        'OpenReverse stopped the active network runtime before the capture was materialized.',
      ],
      failure_reason: 'mitmproxy_runtime_exited',
      exitCode: null,
      exitSignal: null,
    }
  }

  async function finalizeCompletedCapture({ capture, workerResult = null, persisted }) {
    const refs = createCaptureRefs({
      sessionId: capture.sessionId,
      captureId: capture.captureId,
    })
    const finishedAt = new Date().toISOString()
    await appendNetworkCaptureIndexEntry({
      artifactsRoot,
      sessionId: capture.sessionId,
      entry: {
        captureId: capture.captureId,
        startedAt: capture.startedAt,
        finishedAt,
        capture_mode: capture.captureLane,
        capture_lane: capture.captureLane,
        proxy_endpoint: workerResult
          ? normalizeWorkerProxyEndpoint(workerResult, capture.proxyEndpoint)
          : capture.proxyEndpoint,
        proxy_path: persisted.report?.proxy_path ?? createCaptureProxyPathDescriptor({
          sessionId: capture.sessionId,
          captureLane: capture.captureLane,
          stateLabel: workerResult
            ? normalizeWorkerState(workerResult, 'completed')
            : persisted.report?.state_label ?? 'completed',
          proxyEndpoint: workerResult
            ? normalizeWorkerProxyEndpoint(workerResult, capture.proxyEndpoint)
            : capture.proxyEndpoint,
          requestCount: persisted.summary?.request_count ?? persisted.report?.request_count ?? persisted.requests.length,
          flowCount: persisted.flowSummary?.flow_count ?? persisted.flowReport?.flow_count ?? persisted.flows.length,
          summaryRef: persisted.summary ? refs.summary_ref : null,
          reportRef: persisted.report ? refs.report_ref : null,
        }),
        state_label: workerResult
          ? normalizeWorkerState(workerResult, 'completed')
          : persisted.report?.state_label ?? 'completed',
        summary_ref: persisted.summary ? refs.summary_ref : null,
        report_ref: persisted.report ? refs.report_ref : null,
        flow_summary_ref: persisted.flowSummary ? refs.flow_summary_ref : null,
        flow_report_ref: persisted.flowReport ? refs.flow_report_ref : null,
        har_ref: persisted.har ? refs.har_ref : null,
        request_count: persisted.summary?.request_count ?? persisted.report?.request_count ?? persisted.requests.length,
        flow_count: persisted.flowSummary?.flow_count ?? persisted.flowReport?.flow_count ?? persisted.flows.length,
      },
    })
    await clearActiveCaptureStateForSession(capture.sessionId, capture.captureId)
    runtimeFailures.delete(capture.sessionId)
    return refs
  }

  async function materializeWorkerCaptureCompletion(capture, workerResult) {
    const requestListPayload = await capture.workerClient.listRequests({
      sessionId: capture.sessionId,
      captureId: capture.captureId,
    })
    const requests = normalizeWorkerListRequests(requestListPayload)
    const requestDetails = await readWorkerRequestDetailsBestEffort(capture, requests)
    const flows = typeof capture.workerClient.listFlows === 'function'
      ? (await capture.workerClient.listFlows({
        sessionId: capture.sessionId,
        captureId: capture.captureId,
      }))?.flows ?? []
      : []
    const flowDetails = typeof capture.workerClient.getFlow === 'function'
      ? await readWorkerFlowDetailsBestEffort(capture, flows)
      : []
    const liveFlowSummary = typeof capture.workerClient.getFlowSummary === 'function'
      ? await capture.workerClient.getFlowSummary({
        sessionId: capture.sessionId,
        captureId: capture.captureId,
      })
      : null
    const payloadFiles = await pullWorkerPayloadFiles({
      workerClient: capture.workerClient,
      sessionId: capture.sessionId,
      captureId: capture.captureId,
      flowDetails,
    })
    const persisted = await materializeCanonicalCaptureArtifacts({
      artifactsRoot,
      sessionId: capture.sessionId,
      captureId: capture.captureId,
      captureLane: capture.captureLane,
      proxyEndpoint: normalizeWorkerProxyEndpoint(workerResult, capture.proxyEndpoint),
      localPath: capture.localPath,
      stateLabel: normalizeWorkerState(workerResult, 'completed'),
      requests,
      requestDetails,
      flows,
      flowDetails,
      flowSummary: liveFlowSummary,
      payloadFiles,
    })
    const refs = await finalizeCompletedCapture({
      capture,
      workerResult,
      persisted,
    })
    return { persisted, refs }
  }

  async function materializeLocalCaptureCompletion(capture) {
    const spoolArtifacts = await readActiveCaptureArtifacts({
      artifactsRoot,
      sessionId: capture.sessionId,
      captureId: capture.captureId,
    })
    const requestDetails = (await Promise.all(
      spoolArtifacts.requests.map(async (request) => readActiveRequestDetail({
        artifactsRoot,
        sessionId: capture.sessionId,
        captureId: capture.captureId,
        requestId: request.request_id,
      })),
    )).filter(Boolean)
    const flowDetails = (await Promise.all(
      spoolArtifacts.flows.map(async (flow) => readActiveFlowDetail({
        artifactsRoot,
        sessionId: capture.sessionId,
        captureId: capture.captureId,
        flowId: flow.flow_id,
      })),
    )).filter(Boolean)
    const persisted = await materializeCanonicalCaptureArtifacts({
      artifactsRoot,
      sessionId: capture.sessionId,
      captureId: capture.captureId,
      captureLane: capture.captureLane,
      proxyEndpoint: capture.proxyEndpoint,
      localPath: capture.localPath,
      stateLabel: spoolArtifacts.report?.state_label ?? 'completed',
      requests: spoolArtifacts.requests ?? [],
      requestDetails,
      flows: spoolArtifacts.flows ?? [],
      flowDetails,
      flowSummary: spoolArtifacts.flowSummary,
      flowReport: spoolArtifacts.flowReport,
      spoolPayloadRoot: spoolArtifacts.captureRoot,
    })
    const refs = await finalizeCompletedCapture({
      capture,
      persisted,
    })
    return { persisted, refs }
  }

  function isManagedWorkerBoundary(input = {}) {
    const explicitEndpoint = input.workerEndpoint ?? options.workerEndpoint
    return !explicitEndpoint && isWslToWindowsTopology(runtimeTopology)
  }

  function isLocalLanePreparedHandle(handle = networkHostRuntimeHandle) {
    return handle?.localLanePrepared === true
  }

  async function persistManagedWorkerRunningCapture({
    input,
    captureId,
    captureLane,
    workerClient,
    workerHandle,
    workerResult,
  }) {
    const workerHealth = workerHandle.health
      ?? (workerHandle.pid && workerHandle.workerId
        ? {
          processId: workerHandle.pid,
          workerId: workerHandle.workerId,
        }
        : await workerClient.healthCheck())
    const workerLocalTruth = captureLane === 'local'
      ? resolveManagedWorkerLocalCaptureTruth(workerResult, input.sessionId)
      : null
    if (captureLane === 'local' && !workerLocalTruth?.hasAttachmentTruth) {
      const logs = [{
        message: workerLocalTruth?.truthReason === 'explicitly_unbound'
          ? 'Windows network worker returned an explicitly unbound local attachment path.'
          : 'Windows network worker did not return authoritative local attachment truth.',
      }]
      try {
        await workerClient.stopCapture({
          sessionId: input.sessionId,
          captureId,
        })
      } catch (error) {
        logs.push({
          message: `Failed to stop unbound Windows worker capture: ${error instanceof Error ? error.message : String(error)}`,
        })
      }
      return {
        response: {
          success: false,
          refusal_reason: 'local_capture_unbound',
          result: createManagedWorkerLocalCaptureUnboundResult({
            captureId,
            sessionId: input.sessionId,
            workerResult,
            targetProcess: workerLocalTruth?.targetProcess ?? null,
            localPath: workerLocalTruth?.localPath ?? null,
            runtimeTopology,
            isWslHost,
          }),
          review: null,
          logs,
        },
      }
    }

    const capture = {
      sessionId: input.sessionId,
      captureId,
      captureLane,
      runtimeTopology,
      workerClient,
      workerHandle,
      proxyEndpoint: normalizeWorkerProxyEndpoint(workerResult, null),
      startedAt: workerResult.startedAt ?? new Date().toISOString(),
      targetProcess: captureLane === 'local'
        ? workerLocalTruth.targetProcess
        : normalizeWorkerTargetProcess(workerResult, createCaptureTarget(input, captureLane)),
      stateLabel: normalizeWorkerState(workerResult, 'running'),
      localPath: captureLane === 'local'
        ? workerLocalTruth.localPath
        : null,
      transport: {
        kind: 'windows_worker_http',
        endpoint: workerHandle.endpoint,
        token: workerHandle.token,
        worker_id: workerHealth?.workerId ?? workerHandle.workerId,
        process_id: workerHealth?.processId ?? workerHandle.pid,
      },
    }
    runningCaptures.set(input.sessionId, capture)
    await persistActiveCaptureState(capture)

    return {
      response: success({
        capture_id: capture.captureId,
        ...createCaptureModeFields(capture.captureLane),
        ...createRuntimeMetadata({
          captureMode: capture.captureLane,
          runtimeTopology: capture.runtimeTopology,
          isWslHost,
        }),
        state_label: capture.stateLabel,
        started_at: capture.startedAt,
        target_process: capture.targetProcess,
        proxy_endpoint: capture.proxyEndpoint,
        local_path: capture.localPath,
        proxy_path: createCaptureProxyPathDescriptor({
          sessionId: capture.sessionId,
          captureLane: capture.captureLane,
          stateLabel: capture.stateLabel,
          proxyEndpoint: capture.proxyEndpoint,
        }),
        summary_ref: null,
        report_ref: null,
      }),
      capture,
    }
  }

  async function tryReconcileManagedWorkerStart({
    input,
    captureLane,
    workerClient,
    workerHandle,
    error,
  }) {
    let workerResult = null
    if (error?.code === 'windows_network_worker_timeout' || (error?.code === 'capture_already_running' && error?.status === 409)) {
      try {
        workerResult = await workerClient.getCaptureBySession({ sessionId: input.sessionId })
      } catch {
        return null
      }
    } else {
      return null
    }

    const reconciledCaptureId = workerResult.captureId ?? workerResult.capture_id
    if (!reconciledCaptureId) {
      return null
    }
    return persistManagedWorkerRunningCapture({
      input,
      captureId: reconciledCaptureId,
      captureLane,
      workerClient,
      workerHandle,
      workerResult,
    })
  }

  function decorateWorkerHandle(handle = {}, { localLanePrepared = false } = {}) {
    return {
      ...handle,
      localLanePrepared: localLanePrepared || handle.localLanePrepared === true,
    }
  }

  async function ensureWorkerHandle(input = {}, requiredLane = 'proxy') {
    if (!networkHostRuntime) {
      throw new Error('wsl_to_windows runtime requires a Windows network host runtime.')
    }

    const needsLocalReadyWorker = requiredLane === 'local'
    if (!networkHostRuntimeHandle) {
      networkHostRuntimeHandle = decorateWorkerHandle(
        await networkHostRuntime.start(input),
        { localLanePrepared: needsLocalReadyWorker },
      )
      return networkHostRuntimeHandle
    }

    if (needsLocalReadyWorker && !isLocalLanePreparedHandle(networkHostRuntimeHandle)) {
      if (runningCaptures.size > 0) {
        throw new Error('Stop active network captures before preparing the local lane.')
      }

      networkHostRuntimeHandle = decorateWorkerHandle(
        await networkHostRuntime.start({
          ...input,
          endpoint: networkHostRuntimeHandle.endpoint,
          forceRestart: true,
        }),
        { localLanePrepared: true },
      )
    }

    return networkHostRuntimeHandle
  }

  async function getWorkerClient(input = {}, requiredLane = 'proxy') {
    const explicitEndpoint = input.workerEndpoint ?? options.workerEndpoint
    const explicitToken = input.workerToken ?? options.workerToken
    if (explicitEndpoint) {
      return createWorkerClient({
        endpoint: explicitEndpoint,
        token: explicitToken,
        requestTimeoutMs: resolveWorkerRequestTimeoutMs(input, options),
      })
    }

    const workerHandle = await ensureWorkerHandle(input, requiredLane)

    return createWorkerClient({
      endpoint: workerHandle.endpoint,
      token: workerHandle.token,
      requestTimeoutMs: resolveWorkerRequestTimeoutMs(input, options),
    })
  }

  function createRuntimeConfigPayload({
    input = {},
    handle = null,
    hostState,
    localLaneState,
    blockingReasons = [],
    proxyPath = null,
    localPath = null,
  } = {}) {
    const normalizedLocalPath = localPath ?? resolveRuntimeLocalPathDescriptor({
      input,
      localLaneState,
      blockingReasons,
      baseLocalPath: handle?.localPath ?? null,
    })
    const normalizedProxyPath = proxyPath ?? createProxyPathDescriptor({
      readinessState: 'ready',
      bindingStatus: 'unknown',
      proxyEndpoint: null,
      limitations: [],
      blockingReasons: [],
    })
    return {
      ...createRuntimeMetadata({
        captureMode: 'local',
        runtimeTopology,
        isWslHost,
      }),
      transport_mode: isWslToWindowsTopology(runtimeTopology)
        ? 'openreverse_network_host_http'
        : 'direct_mitmdump_cli',
      host_state: hostState,
      worker_host: 'windows',
      worker_endpoint: handle?.endpoint ?? options.workerEndpoint ?? null,
      worker_id: handle?.workerId ?? handle?.health?.workerId ?? null,
      process_id: handle?.pid ?? handle?.health?.processId ?? null,
      local_lane_state: localLaneState,
      proxy_lane_state: 'ready',
      blocking_reasons: blockingReasons,
      proxy_path: normalizedProxyPath,
      local_path: normalizedLocalPath,
    }
  }

  async function inspectPreflightRuntime(input = {}) {
    if (isWslToWindowsTopology(runtimeTopology)) {
      return (options.inspectWindowsMitmdumpRuntime ?? inspectWindowsMitmdumpRuntime)({
        ...options,
        ...input,
      })
    }

    return inspectRuntime({
      platform: options.platform,
      execFileImpl: options.execFileImpl,
      executable: options.mitmdumpExecutable,
    })
  }

function createPreflightResult({
    input = {},
    captureLane,
    readinessState,
    handle = null,
    workerHealth = null,
    hostState,
    localLaneState,
    blockingReasons = [],
    proxyPath = null,
    localPath = null,
  networkIngress = null,
  ingressProviderProbe = null,
  networkIngressRuntimeState = null,
  targetActionability = null,
} = {}) {
    const normalizedProxyPath = proxyPath ?? createProxyPathDescriptor({
      readinessState: 'ready',
      bindingStatus: 'unknown',
      proxyEndpoint: null,
      limitations: [],
      blockingReasons: [],
    })
    const normalizedLocalPath = localPath ?? resolveRuntimeLocalPathDescriptor({
      input,
      localLaneState,
      blockingReasons,
      baseLocalPath: handle?.localPath ?? null,
    })
    const baselineNetworkIngress = networkIngress ?? createNetworkIngressBaseline({
      proxyEndpoint: resolveNetworkIngressProxyEndpoint({
        proxyPath: normalizedProxyPath,
        workerEndpoint: handle?.endpoint ?? options.workerEndpoint ?? null,
      }),
    })
    return {
      readiness_state: readinessState,
      ...createCaptureModeFields(captureLane),
      ...createRuntimeConfigPayload({
        input,
        handle,
        hostState,
        localLaneState,
        blockingReasons,
        proxyPath: normalizedProxyPath,
        localPath: normalizedLocalPath,
      }),
      requested_path: captureLane === 'proxy' ? normalizedProxyPath : normalizedLocalPath,
      worker_health: workerHealth,
      network_ingress: baselineNetworkIngress,
      ingress_provider_probe: ingressProviderProbe,
      ...(networkIngressRuntimeState ? { network_ingress_runtime_state: networkIngressRuntimeState } : {}),
      proxy_ingress: createCompatProxyIngressFromNetworkIngress(baselineNetworkIngress),
      target_actionability: targetActionability ?? buildPreflightTargetActionability(baselineNetworkIngress),
    }
  }

  providerApi = {
    providerKind: options.providerKind ?? 'openreverse-network',
    async preflight(input = {}) {
      const captureLane = resolveNetworkCaptureLane(input)
      const buildResolvedPreflightResult = async (params = {}) => {
        const ingressResolution = captureLane === 'proxy'
          ? await resolveProxyLaneIngress(input, {
            captureLane,
            proxyPath: params.proxyPath ?? null,
            workerEndpoint: params.handle?.endpoint ?? options.workerEndpoint ?? null,
          })
          : {}
        return createPreflightResult({
          ...params,
          input,
          captureLane,
          networkIngress: ingressResolution.networkIngress ?? null,
          ingressProviderProbe: ingressResolution.ingressProviderProbe ?? null,
          networkIngressRuntimeState: ingressResolution.networkIngressRuntimeState ?? null,
          targetActionability: ingressResolution.targetActionability ?? null,
        })
      }

      if (captureLane === 'local' && isWslHost && !isWslToWindowsTopology(runtimeTopology)) {
        return {
          success: false,
          refusal_reason: 'capture_lane_unsupported_host',
          result: await buildResolvedPreflightResult({
            readinessState: 'blocked',
            hostState: 'not_applicable',
            localLaneState: 'unsupported',
            blockingReasons: ['capture_lane_unsupported_host'],
          }),
          review: null,
          logs: createUnsupportedHostLogs(captureLane),
        }
      }

      if (!isWslToWindowsTopology(runtimeTopology)) {
        const runtime = await inspectPreflightRuntime(input)
        if (!runtime.ok) {
          return {
            success: false,
            refusal_reason: runtime.code,
            result: await buildResolvedPreflightResult({
              readinessState: 'blocked',
              hostState: 'not_applicable',
              localLaneState: captureLane === 'local' ? 'blocked' : 'ready',
              blockingReasons: [runtime.code].filter(Boolean),
            }),
            review: null,
            logs: runtime.logs.map((message) => ({ message })),
          }
        }

        return success(await buildResolvedPreflightResult({
          readinessState: 'ready',
          hostState: 'not_applicable',
          localLaneState: 'ready',
        }))
      }

      if (networkHostRuntimeHandle) {
        try {
          const health = networkHostRuntime?.healthCheck
            ? await networkHostRuntime.healthCheck(networkHostRuntimeHandle, input)
            : networkHostRuntimeHandle.health
          networkHostRuntimeHandle = {
            ...networkHostRuntimeHandle,
            health,
          }
          const localReady = isLocalLanePreparedHandle()
          const blocker = captureLane === 'local' && !localReady && isManagedWorkerBoundary(input)
            ? await inspectManagedWorkerActiveCaptureBlocker()
            : { status: 'clear' }
          const { refusalReason, blockingReasons } = resolveManagedWorkerLocalPreflightBlocker(blocker, {
            captureLane,
            localReady,
          })

          return {
            success: blockingReasons.length === 0,
            refusal_reason: blockingReasons.length === 0 ? undefined : refusalReason,
            result: await buildResolvedPreflightResult({
              readinessState: blockingReasons.length === 0 ? 'ready' : 'blocked',
              handle: networkHostRuntimeHandle,
              workerHealth: health,
              hostState: 'started',
              localLaneState: localReady ? 'prepared' : 'not_prepared',
              blockingReasons,
            }),
            review: null,
            logs: [],
          }
        } catch (error) {
          return {
            success: false,
            refusal_reason: 'worker_unreachable',
            result: await buildResolvedPreflightResult({
              readinessState: 'blocked',
              handle: networkHostRuntimeHandle,
              hostState: 'unhealthy',
              localLaneState: isLocalLanePreparedHandle() ? 'prepared' : 'not_prepared',
              blockingReasons: ['worker_unreachable'],
            }),
            review: null,
            logs: [{
              message: error instanceof Error ? error.message : String(error),
            }],
          }
        }
      }

      const checkpointPreparedWorker = await resolveCheckpointPreparedWorker(input)
      if (checkpointPreparedWorker.handle) {
        const blockingReasons = captureLane === 'local' ? [] : []
        return {
          success: true,
          refusal_reason: undefined,
          result: await buildResolvedPreflightResult({
            readinessState: 'ready',
            handle: checkpointPreparedWorker.handle,
            workerHealth: checkpointPreparedWorker.handle.health,
            hostState: 'started',
            localLaneState: 'prepared',
            blockingReasons,
            localPath: checkpointPreparedWorker.handle.localPath ?? null,
          }),
          review: null,
          logs: [],
        }
      }

      const runtime = await inspectPreflightRuntime(input)
      if (!runtime.ok) {
        return {
          success: false,
          refusal_reason: runtime.code,
          result: await buildResolvedPreflightResult({
            readinessState: 'blocked',
            hostState: 'not_started',
            localLaneState: 'not_prepared',
            blockingReasons: [runtime.code].filter(Boolean),
          }),
          review: null,
          logs: runtime.logs.map((message) => ({ message })),
        }
      }

      const localReady = false
      const blocker = captureLane === 'local' && isManagedWorkerBoundary(input)
        ? await inspectManagedWorkerActiveCaptureBlocker()
        : { status: 'clear' }
      const { refusalReason, blockingReasons } = resolveManagedWorkerLocalPreflightBlocker(blocker, {
        captureLane,
        localReady,
      })
      return {
        success: blockingReasons.length === 0,
        refusal_reason: blockingReasons.length === 0 ? undefined : refusalReason,
        result: await buildResolvedPreflightResult({
          readinessState: blockingReasons.length === 0 ? 'ready' : 'blocked',
          hostState: 'not_started',
          localLaneState: 'not_prepared',
          blockingReasons,
        }),
        review: null,
        logs: [],
      }
    },
    async prepareLocalCapture(input = {}) {
      if (isWslHost && !isWslToWindowsTopology(runtimeTopology)) {
        return refusal('capture_lane_unsupported_host', null, createUnsupportedHostLogs('local'))
      }

      if (!isWslToWindowsTopology(runtimeTopology)) {
        const runtime = await inspectRuntime({
          platform: options.platform,
          execFileImpl: options.execFileImpl,
          executable: options.mitmdumpExecutable,
        })
        if (!runtime.ok) {
          return refusal(runtime.code, null, runtime.logs.map((message) => ({ message })))
        }

        return success(createRuntimeConfigPayload({
          input,
          hostState: 'not_applicable',
          localLaneState: 'ready',
        }))
      }

      if (!isManagedWorkerBoundary(input)) {
        try {
          const workerClient = await getWorkerClient(input, 'local')
          const health = await workerClient.healthCheck()
          const preparedHandle = {
            endpoint: input.workerEndpoint ?? options.workerEndpoint ?? null,
            workerId: health?.workerId ?? null,
            pid: health?.processId ?? null,
            token: input.workerToken ?? options.workerToken ?? null,
            health,
            localLanePrepared: true,
            localPath: resolveRuntimeLocalPathDescriptor({
              input,
              localLaneState: 'prepared',
              blockingReasons: [],
            }),
          }
          await persistPreparedWorkerState({
            sessionId: input.sessionId,
            handle: preparedHandle,
          })
          return success(createRuntimeConfigPayload({
            input,
            handle: preparedHandle,
            hostState: 'started',
            localLaneState: 'prepared',
          }))
        } catch (error) {
          return refusal('local_prepare_failed', null, [{
            message: error instanceof Error ? error.message : String(error),
          }])
        }
      }

      if (!isLocalLanePreparedHandle()) {
        const blocker = await inspectManagedWorkerActiveCaptureBlocker()
        if (blocker.status === 'live_capture') {
          return refusal('local_prepare_requires_idle_worker', null, [{
            message: 'Stop active network captures before preparing the local lane.',
          }])
        }
        if (blocker.status === 'probe_failed') {
          return createActiveCaptureProbeFailureResponse(blocker.error)
        }
      }

      try {
        const workerHandle = await ensureWorkerHandle({
          ...input,
          scope: {
            ...(input.scope ?? {}),
            captureLane: 'local',
          },
        }, 'local')
        const workerClient = createWorkerClient({
          endpoint: workerHandle.endpoint,
          token: workerHandle.token,
          requestTimeoutMs: resolveWorkerRequestTimeoutMs(input, options),
        })
        const health = workerHandle.health ?? await workerClient.healthCheck()
        networkHostRuntimeHandle = decorateWorkerHandle({
          ...workerHandle,
          health,
          localPath: resolveRuntimeLocalPathDescriptor({
            input,
            localLaneState: 'prepared',
            blockingReasons: [],
          }),
        }, { localLanePrepared: true })
        await persistPreparedWorkerState({
          sessionId: input.sessionId,
          handle: networkHostRuntimeHandle,
        })

        return success({
          readiness_state: 'ready',
          capture_lane: 'local',
          ...createRuntimeConfigPayload({
            input,
            handle: networkHostRuntimeHandle,
            hostState: 'started',
            localLaneState: 'prepared',
          }),
        })
      } catch (error) {
        return refusal('local_prepare_failed', null, [{
          message: error instanceof Error ? error.message : String(error),
        }])
      }
    },
    async startCapture(input = {}) {
      const captureLane = resolveNetworkCaptureLane(input)
      const targetPids = normalizeLocalCapturePidList(input.targetPids ?? (input.targetPid != null ? [input.targetPid] : []))
      const targetProcessNames = normalizeLocalCaptureProcessNameList(input.targetProcessNames ?? (input.targetProcessName ? [input.targetProcessName] : []))
      if (captureLane === 'local' && targetPids.length === 0 && targetProcessNames.length === 0) {
        return refusal('target_process_missing')
      }
      if (captureLane === 'local' && isWslHost && !isWslToWindowsTopology(runtimeTopology)) {
        return refusal('capture_lane_unsupported_host', null, createUnsupportedHostLogs(captureLane))
      }
      runtimeFailures.delete(input.sessionId)
      if (runningCaptures.has(input.sessionId)) {
        return refusal('capture_already_running')
      }
      const startClaim = await claimNetworkActiveCaptureStart({
        artifactsRoot,
        sessionId: input.sessionId,
      })
      if (!startClaim.claimed) {
        return refusal('capture_already_running')
      }

      try {
        const { capture: liveCheckpointCapture, probeFailure } = await ensureNoLiveCheckpoint(input)
        if (probeFailure) {
          return createActiveCaptureProbeFailureResponse(probeFailure)
        }
        if (liveCheckpointCapture) {
          return refusal('capture_already_running')
        }

        if (captureLane === 'local' && isManagedWorkerBoundary(input) && !isLocalLanePreparedHandle()) {
          return refusal('local_capture_prepare_required', null, [{
            message: 'Call network_prepare_local_capture before network_start_local_capture in wsl_to_windows topology.',
          }])
        }

      if (isWslToWindowsTopology(runtimeTopology)) {
        let captureId
        let workerHandle
        let workerClient
        try {
          captureId = await allocateCaptureId(input.sessionId)
          workerHandle = await ensureWorkerHandle(input, captureLane)
          workerClient = createWorkerClient({
            endpoint: workerHandle.endpoint,
            token: workerHandle.token,
            requestTimeoutMs: resolveWorkerRequestTimeoutMs(input, options),
          })
          const workerResult = await workerClient.startCapture({
            ...input,
            captureId,
            captureMode: captureLane,
          })
          const started = await persistManagedWorkerRunningCapture({
            input,
            captureId,
            captureLane,
            workerClient,
            workerHandle,
            workerResult,
          })
          return started.response
        } catch (error) {
          const reconciled = await tryReconcileManagedWorkerStart({
            input,
            captureLane,
            workerClient,
            workerHandle,
            error,
          }).catch(() => null)
          if (reconciled) {
            return reconciled.response
          }
          const workerStartClassification = classifyManagedWorkerStartError(error)
          if (workerStartClassification) {
            return refusal(workerStartClassification.refusalReason, null, [{
              message: workerStartClassification.message,
            }])
          }
          return refusal('mitmproxy_start_failed', null, [{
            message: `Failed to start Windows network worker capture: ${error instanceof Error ? error.message : String(error)}`,
          }])
        }
      }

      const runtime = await inspectRuntime({
        platform: options.platform,
        execFileImpl: options.execFileImpl,
        executable: options.mitmdumpExecutable,
      })
      if (!runtime.ok) {
        return refusal(runtime.code, null, runtime.logs.map((message) => ({ message })))
      }

      try {
        const captureId = await allocateCaptureId(input.sessionId)
        const proxyEndpoint = captureLane === 'proxy'
          ? await resolveProxyEndpoint(input, options)
          : null
        const runtimeInput = captureLane === 'local' && targetPids.length === 0 && options.platform === 'win32'
          ? {
            ...input,
            targetProcessNames: await Promise.all(targetProcessNames.map((name) => resolveWindowsLocalCaptureProcessName(name, {
              execFileImpl: options.execFileImpl,
              powershellPath: options.powershellPath,
              listWindowsProcessesImpl: options.listWindowsProcessesImpl,
            }))),
            targetProcessName: await resolveWindowsLocalCaptureProcessName(targetProcessNames[0] ?? input.targetProcessName, {
              execFileImpl: options.execFileImpl,
              powershellPath: options.powershellPath,
              listWindowsProcessesImpl: options.listWindowsProcessesImpl,
            }),
            targetPids,
          }
          : {
            ...input,
            targetProcessNames,
            targetPids,
          }
        const args = buildMitmdumpRuntimeArgs({
          ...runtimeInput,
          scope: {
            ...runtimeInput.scope,
            captureLane,
          },
          proxy: proxyEndpoint,
        })
        const child = await spawnRuntime({
          executable: options.mitmdumpExecutable ?? runtime.executable ?? 'mitmdump',
          args,
          spawnImpl: options.spawnImpl,
          spawnOptions: {
            ...options.spawnOptions,
            env: {
              ...process.env,
              ...options.spawnOptions?.env,
              OPENREVERSE_SESSION_ID: input.sessionId,
              OPENREVERSE_CAPTURE_ID: captureId,
              OPENREVERSE_ARTIFACTS_ROOT: artifactsRoot,
              OPENREVERSE_CAPTURE_LANE: captureLane,
              OPENREVERSE_CAPTURE_HTTP_BODIES: resolveBodyCaptureEnabled(input) ? '1' : '0',
              OPENREVERSE_CAPTURE_WEBSOCKETS: input.scope?.captureWebSockets === false ? '0' : '1',
              OPENREVERSE_BODY_SIZE_LIMIT_BYTES: String(resolveBodyLimitBytes(input)),
              OPENREVERSE_PROXY_HOST: proxyEndpoint?.host ?? '',
              OPENREVERSE_PROXY_PORT: proxyEndpoint?.port ? String(proxyEndpoint.port) : '',
            },
          },
        })
        const capture = {
          sessionId: input.sessionId,
          captureId,
          child,
          args,
          captureLane,
          runtimeTopology,
          proxyEndpoint,
          startedAt: new Date().toISOString(),
          targetProcess: createCaptureTarget(input, captureLane),
          stateLabel: 'running',
          localPath: captureLane === 'local'
            ? createCaptureLocalPathDescriptor({
              sessionId: input.sessionId,
              targetPid: input.targetPid ?? null,
              targetProcessName: runtimeInput.targetProcessName ?? input.targetProcessName ?? null,
              targetPids: runtimeInput.targetPids ?? input.targetPids ?? [],
              targetProcessNames: runtimeInput.targetProcessNames ?? input.targetProcessNames ?? [],
            })
            : null,
          runtimeLogs: [],
          exitCode: null,
          exitSignal: null,
          stopRequested: false,
          transport: {
            kind: 'local_process',
            process_id: child?.pid,
          },
        }
        if (!Number.isInteger(capture.transport.process_id) || capture.transport.process_id <= 0) {
          return refusal('mitmproxy_start_failed', null, [{
            message: 'Started mitmdump without a valid process id; cannot persist canonical active capture state.',
          }])
        }
        attachRuntimeOutput(capture.runtimeLogs, child.stdout)
        attachRuntimeOutput(capture.runtimeLogs, child.stderr)
        runningCaptures.set(input.sessionId, capture)
        await persistActiveCaptureState(capture)
        child.once?.('exit', (code, signal) => {
          if (capture.stopRequested) {
            return
          }
          void reconcileInMemoryRuntimeFailure(capture, { exitCode: code, exitSignal: signal })
        })
        await reconcileInMemoryRuntimeFailure(capture)

        return success({
          capture_id: capture.captureId,
          ...createCaptureModeFields(capture.captureLane),
          ...createRuntimeMetadata({
            captureMode: capture.captureLane,
            runtimeTopology,
            isWslHost,
          }),
          state_label: 'running',
          started_at: capture.startedAt,
          target_process: capture.targetProcess,
          proxy_endpoint: capture.proxyEndpoint,
          local_path: capture.localPath,
          proxy_path: createCaptureProxyPathDescriptor({
            sessionId: capture.sessionId,
            captureLane: capture.captureLane,
            stateLabel: 'running',
            proxyEndpoint: capture.proxyEndpoint,
          }),
          summary_ref: null,
          report_ref: null,
        })
      } catch (error) {
        return refusal('mitmproxy_start_failed', null, [
          ...runtime.logs.map((message) => ({ message })),
          { message: `Failed to start mitmdump: ${error instanceof Error ? error.message : String(error)}` },
        ])
      }
      } finally {
        await releaseNetworkActiveCaptureStartClaim({
          artifactsRoot,
          sessionId: input.sessionId,
          claimId: startClaim.claimId,
        })
      }
    },
    async stopCapture(input = {}) {
      const { capture, failure, probeFailure } = await resolveActiveCapture(input)
      if (!capture) {
        if (probeFailure) {
          return createActiveCaptureProbeFailureResponse(probeFailure)
        }
        if (failure) {
          return refusal(resolveRuntimeFailureReason(failure), null, formatRuntimeFailureLogs(failure, options))
        }
        return refusal('capture_not_running')
      }

      if (capture.workerClient) {
        try {
          const workerResult = await capture.workerClient.stopCapture({
            sessionId: capture.sessionId,
            captureId: capture.captureId,
          })
          const active = runningCaptures.get(input.sessionId)
          if (active?.captureId === capture.captureId) {
            runningCaptures.delete(input.sessionId)
          }
          const { persisted, refs } = await materializeWorkerCaptureCompletion(capture, workerResult)
          return success({
            capture_id: capture.captureId,
            ...createCaptureModeFields(capture.captureLane),
            ...createRuntimeMetadata({
              captureMode: capture.captureLane,
              runtimeTopology: capture.runtimeTopology,
              isWslHost,
            }),
            state_label: normalizeWorkerState(workerResult, 'completed'),
            request_count: persisted.summary.request_count,
            proxy_endpoint: normalizeWorkerProxyEndpoint(workerResult, capture.proxyEndpoint),
            proxy_path: persisted.report?.proxy_path,
            summary_ref: refs.summary_ref,
            report_ref: refs.report_ref,
            flow_summary_ref: refs.flow_summary_ref,
            flow_report_ref: refs.flow_report_ref,
            har_ref: null,
          })
        } catch (error) {
          const runtimeFailure = createRuntimeFailureFromState(
            createActiveCaptureStateFromCapture(capture),
            [error instanceof Error ? error.message : String(error)],
          )
          await markCheckpointRuntimeFailure(createActiveCaptureStateFromCapture(capture), runtimeFailure)
          return refusal(resolveRuntimeFailureReason(runtimeFailure), null, formatRuntimeFailureLogs(runtimeFailure, options))
        }
      }

      if (capture.child) {
        capture.stopRequested = true
        await stopRuntimeHandle(capture.child)
      } else {
        await stopRuntimeByProcessId(capture.transport.process_id, options)
      }
      const active = runningCaptures.get(input.sessionId)
      if (active?.captureId === capture.captureId) {
        runningCaptures.delete(input.sessionId)
      }
      const { persisted, refs } = await materializeLocalCaptureCompletion(capture)
      if (persisted) {
        return success({
          capture_id: capture.captureId,
          ...createCaptureModeFields(capture.captureLane),
          ...createRuntimeMetadata({
            captureMode: capture.captureLane,
            runtimeTopology,
            isWslHost,
          }),
            state_label: persisted.report?.state_label ?? 'stopped',
            request_count: persisted.summary?.request_count ?? persisted.report?.request_count ?? persisted.requests.length,
            proxy_endpoint: capture.proxyEndpoint,
            local_path: capture.localPath,
            proxy_path: persisted.report?.proxy_path,
          summary_ref: persisted.summary ? refs.summary_ref : null,
            report_ref: persisted.report ? refs.report_ref : null,
            flow_summary_ref: persisted.flowSummary ? refs.flow_summary_ref : null,
            flow_report_ref: persisted.flowReport ? refs.flow_report_ref : null,
            har_ref: persisted.har ? refs.har_ref : null,
          })
      }

      if (hasActionableRuntimeFailure(capture)) {
        const failure = {
          sessionId: capture.sessionId,
          captureId: capture.captureId,
          args: capture.args,
          captureLane: capture.captureLane,
          proxyEndpoint: capture.proxyEndpoint,
          startedAt: capture.startedAt,
          targetProcess: capture.targetProcess,
          transport: capture.transport,
          runtimeLogs: [...capture.runtimeLogs],
          exitCode: capture.exitCode,
          exitSignal: capture.exitSignal,
        }
        runtimeFailures.set(capture.sessionId, failure)
        await markCheckpointRuntimeFailure(createActiveCaptureStateFromCapture(capture), {
          ...failure,
          failure_reason: resolveRuntimeFailureReason(failure),
        })
        return refusal(resolveRuntimeFailureReason(failure), null, formatRuntimeFailureLogs(failure, options))
      }

      runtimeFailures.delete(capture.sessionId)
      await clearActiveCaptureStateForSession(capture.sessionId, capture.captureId)
      return success({
        capture_id: capture.captureId,
        ...createCaptureModeFields(capture.captureLane),
        ...createRuntimeMetadata({
          captureMode: capture.captureLane,
          runtimeTopology,
          isWslHost,
        }),
        state_label: 'stopped',
        request_count: 0,
        proxy_endpoint: capture.proxyEndpoint,
        summary_ref: null,
        report_ref: null,
        har_ref: null,
      })
    },
    async recordProxyBindingTruth(input = {}) {
      const sessionId = input.sessionId
      const captureId = input.captureId
      if (!sessionId || !captureId) {
        return refusal('capture_not_found')
      }

      const activeCapture = readRunningCapture({ sessionId, captureId })
      const capture = activeCapture ?? (await resolveCaptureEntry({
        artifactsRoot,
        sessionId,
        captureId,
      }))
      if (!capture || capture.capture_lane === 'local' || capture.captureLane === 'local') {
        return refusal('capture_not_found')
      }

      const refs = createCaptureRefs({ sessionId, captureId })
      const proxyEndpoint = input.proxyEndpoint ?? capture.proxyEndpoint ?? capture.proxy_endpoint ?? null
      const evidenceRefs = [
        refs.summary_ref,
        refs.report_ref,
        ...(Array.isArray(input.evidenceRefs) ? input.evidenceRefs : []),
      ].filter(Boolean)
      const proxyPath = createFormalProxyBindingDescriptor({
        sessionId,
        proxyEndpoint,
        evidenceRefs: [...new Set(evidenceRefs)],
      })

      const reportPath = path.join(getCaptureRoot({ artifactsRoot, sessionId, captureId }), 'report.json')
      const report = await readJsonIfPresent(reportPath)
      if (report) {
        await writeJsonArtifact(reportPath, {
          ...report,
          proxy_endpoint: proxyEndpoint,
          proxy_path: proxyPath,
        })
      }

      if (activeCapture) {
        activeCapture.proxyEndpoint = proxyEndpoint
        activeCapture.proxyPath = proxyPath
        await persistActiveCaptureState(activeCapture)
      }

      return success({
        capture_id: captureId,
        proxy_path: proxyPath,
      })
    },
    async recordLocalPathDiagnostics(input = {}) {
      const sessionId = input.sessionId
      const captureId = input.captureId
      if (!sessionId || !captureId) {
        return refusal('capture_not_found')
      }

      const activeCapture = readRunningCapture({ sessionId, captureId })
      const capture = activeCapture ?? (await resolveCaptureEntry({
        artifactsRoot,
        sessionId,
        captureId,
      }))
      if (!capture || !(capture.capture_lane === 'local' || capture.captureLane === 'local')) {
        return refusal('capture_not_found')
      }

      const baseLocalPath = activeCapture?.localPath ?? capture.localPath ?? capture.local_path ?? null
      const localPath = createRecordedLocalPathDescriptor({
        sessionId,
        baseLocalPath,
        sameHostPath: input.sameHostPath === true,
        mediatedByLocalProxy: input.mediatedByLocalProxy === true,
        mediatorPids: input.mediatorPids ?? [],
        bindingConfidence: input.bindingConfidence ?? null,
        limitationCodes: input.limitationCodes ?? [],
        blockingReasons: input.blockingReasons ?? [],
      })

      const reportPath = path.join(getCaptureRoot({ artifactsRoot, sessionId, captureId }), 'report.json')
      const report = await readJsonIfPresent(reportPath)
      if (report) {
        await writeJsonArtifact(reportPath, {
          ...report,
          local_path: localPath,
        })
      }

      if (activeCapture) {
        activeCapture.localPath = localPath
        await persistActiveCaptureState(activeCapture)
      }

      return success({
        capture_id: captureId,
        local_path: localPath,
      })
    },
    async getRuntimeConfig() {
      if (isWslHost && !isWslToWindowsTopology(runtimeTopology)) {
        return createRuntimeConfigPayload({
          hostState: 'not_applicable',
          localLaneState: 'unsupported',
          blockingReasons: ['capture_lane_unsupported_host'],
        })
      }

      if (!isWslToWindowsTopology(runtimeTopology)) {
        return createRuntimeConfigPayload({
          hostState: 'not_applicable',
          localLaneState: 'ready',
        })
      }

      if (!networkHostRuntimeHandle) {
        const checkpointRuntimeConfig = await aggregateRuntimeConfigFromCheckpoints()
        if (checkpointRuntimeConfig) {
          return checkpointRuntimeConfig
        }
      }

      if (!networkHostRuntimeHandle) {
        return createRuntimeConfigPayload({
          hostState: 'not_started',
          localLaneState: 'not_prepared',
          blockingReasons: ['local_prepare_required'],
        })
      }

      try {
        const health = networkHostRuntime?.healthCheck
          ? await networkHostRuntime.healthCheck(networkHostRuntimeHandle)
          : networkHostRuntimeHandle.health
        networkHostRuntimeHandle = {
          ...networkHostRuntimeHandle,
          health,
        }
        const localReady = isLocalLanePreparedHandle()
        const blocker = !localReady
          ? await inspectManagedWorkerActiveCaptureBlocker()
          : { status: 'clear' }
        const blockingReasons = blocker.status === 'live_capture'
          ? ['local_prepare_requires_idle_worker']
          : blocker.status === 'probe_failed'
            ? ['active_capture_probe_failed']
            : localReady
              ? []
              : ['local_prepare_required']
        return createRuntimeConfigPayload({
          handle: networkHostRuntimeHandle,
          hostState: 'started',
          localLaneState: localReady ? 'prepared' : 'not_prepared',
          blockingReasons,
        })
      } catch {
        return createRuntimeConfigPayload({
          handle: networkHostRuntimeHandle,
          hostState: 'unhealthy',
          localLaneState: isLocalLanePreparedHandle() ? 'prepared' : 'not_prepared',
          blockingReasons: ['worker_unreachable'],
        })
      }
    },
    async status(input = {}) {
      const { capture: runningCapture, failure, probeFailure } = await resolveActiveCapture(input)
      if (runningCapture) {
        if (runningCapture.workerClient) {
          try {
            const workerStatus = await runningCapture.workerClient.getCaptureStatus({
              sessionId: runningCapture.sessionId,
              captureId: runningCapture.captureId,
            })
            return success({
              capture_id: runningCapture.captureId,
              ...createCaptureModeFields(runningCapture.captureLane),
              ...createRuntimeMetadata({
                captureMode: runningCapture.captureLane,
                runtimeTopology: runningCapture.runtimeTopology,
                isWslHost,
              }),
              status: normalizeWorkerState(workerStatus, 'running'),
              started_at: workerStatus.startedAt ?? runningCapture.startedAt,
              target_process: runningCapture.targetProcess,
              proxy_endpoint: normalizeWorkerProxyEndpoint(workerStatus, runningCapture.proxyEndpoint),
              request_count_so_far: normalizeWorkerRequestCount(workerStatus),
              local_path: runningCapture.localPath,
              proxy_path: runningCapture.proxyPath ?? createCaptureProxyPathDescriptor({
                sessionId: runningCapture.sessionId,
                captureLane: runningCapture.captureLane,
                stateLabel: normalizeWorkerState(workerStatus, 'running'),
                proxyEndpoint: normalizeWorkerProxyEndpoint(workerStatus, runningCapture.proxyEndpoint),
                requestCount: normalizeWorkerRequestCount(workerStatus),
              }),
            })
          } catch (error) {
            return refusal('mitmproxy_runtime_exited', null, [{
              message: error instanceof Error ? error.message : String(error),
            }])
          }
        }

        const liveArtifacts = await readActiveCaptureArtifacts({
          artifactsRoot,
          sessionId: runningCapture.sessionId,
          captureId: runningCapture.captureId,
        })
        return success({
          capture_id: runningCapture.captureId,
          ...createCaptureModeFields(runningCapture.captureLane),
          ...createRuntimeMetadata({
            captureMode: runningCapture.captureLane,
            runtimeTopology,
            isWslHost,
          }),
          status: 'running',
          started_at: runningCapture.startedAt,
          target_process: runningCapture.targetProcess,
          proxy_endpoint: runningCapture.proxyEndpoint,
          request_count_so_far: liveArtifacts.summary?.request_count ?? liveArtifacts.requests.length,
          local_path: runningCapture.localPath,
          proxy_path: runningCapture.proxyPath ?? createCaptureProxyPathDescriptor({
            sessionId: runningCapture.sessionId,
            captureLane: runningCapture.captureLane,
            stateLabel: 'running',
            proxyEndpoint: runningCapture.proxyEndpoint,
            requestCount: liveArtifacts.summary?.request_count ?? liveArtifacts.requests.length,
            flowCount: liveArtifacts.flowSummary?.flow_count ?? liveArtifacts.flows.length,
          }),
        })
      }

      if (probeFailure) {
        return createActiveCaptureProbeFailureResponse(probeFailure)
      }

      if (failure) {
        return refusal(resolveRuntimeFailureReason(failure), null, formatRuntimeFailureLogs(failure, options))
      }

      const entry = await resolveCaptureEntry({
        artifactsRoot,
        sessionId: input.sessionId,
        captureId: input.captureId,
      })
      if (!entry) {
        return refusal('capture_not_found')
      }
      if (entry.capture_index_corrupt) {
        return refusal('capture_index_corrupt')
      }

      return success({
        capture_id: entry.captureId,
        ...createCaptureModeFields(entry.capture_mode ?? entry.capture_lane ?? entry.artifacts.report?.capture_mode ?? entry.artifacts.report?.capture_lane ?? null),
        ...createRuntimeMetadata({
          captureMode: entry.capture_mode ?? entry.capture_lane ?? entry.artifacts.report?.capture_mode ?? entry.artifacts.report?.capture_lane ?? null,
          runtimeTopology,
          isWslHost,
        }),
        status: entry.state_label ?? 'completed',
        started_at: entry.startedAt ?? null,
        target_process: null,
        proxy_endpoint: entry.proxy_endpoint ?? entry.artifacts.report?.proxy_endpoint ?? null,
        request_count_so_far: entry.request_count ?? entry.artifacts.requests.length,
        local_path: entry.local_path,
        proxy_path: entry.proxy_path,
      })
    },
    async listRequests(input = {}) {
      const { capture: runningCapture, failure, probeFailure } = input.captureId
        ? await resolveActiveCapture(input)
        : { capture: null, failure: null, probeFailure: null }
      if (runningCapture?.workerClient && input.captureId === runningCapture.captureId) {
        try {
          const workerPayload = await runningCapture.workerClient.listRequests({
            ...input,
            sessionId: runningCapture.sessionId,
            captureId: runningCapture.captureId,
          })
          const requests = applyRequestFilters(normalizeWorkerListRequests(workerPayload), input)
          return success({
            requests,
            summary: {
              capture_id: runningCapture.captureId,
              request_count: requests.length,
            },
            report_ref: null,
            local_path: runningCapture.localPath,
            proxy_path: runningCapture.proxyPath ?? createCaptureProxyPathDescriptor({
              sessionId: runningCapture.sessionId,
              captureLane: runningCapture.captureLane,
              stateLabel: 'running',
              proxyEndpoint: runningCapture.proxyEndpoint,
              requestCount: requests.length,
            }),
          })
        } catch (error) {
          return refusal('mitmproxy_runtime_exited', null, [{
            message: error instanceof Error ? error.message : String(error),
          }])
        }
      }

      if (runningCapture && input.captureId === runningCapture.captureId) {
        const liveArtifacts = await readActiveCaptureArtifacts({
          artifactsRoot,
          sessionId: runningCapture.sessionId,
          captureId: runningCapture.captureId,
        })
        const requests = applyRequestFilters(liveArtifacts.requests, input)
        return success({
          requests,
          summary: {
            capture_id: runningCapture.captureId,
            request_count: liveArtifacts.summary?.request_count ?? requests.length,
          },
          report_ref: null,
          local_path: runningCapture.localPath,
          proxy_path: runningCapture.proxyPath ?? createCaptureProxyPathDescriptor({
            sessionId: runningCapture.sessionId,
            captureLane: runningCapture.captureLane,
            stateLabel: 'running',
            proxyEndpoint: runningCapture.proxyEndpoint,
            requestCount: liveArtifacts.summary?.request_count ?? requests.length,
            flowCount: liveArtifacts.flowSummary?.flow_count ?? liveArtifacts.flows.length,
          }),
        })
      }

      if (probeFailure) {
        return createActiveCaptureProbeFailureResponse(probeFailure)
      }

      if (failure) {
        return refusal(resolveRuntimeFailureReason(failure), null, formatRuntimeFailureLogs(failure, options))
      }

      const entry = await resolveCaptureEntry({
        artifactsRoot,
        sessionId: input.sessionId,
        captureId: input.captureId,
      })
      if (!entry) {
        return refusal('capture_not_found')
      }
      if (entry.capture_index_corrupt) {
        return refusal('capture_index_corrupt')
      }

      return success({
        requests: applyRequestFilters(entry.artifacts.requests, input),
        summary: entry.artifacts.summary
          ? {
            capture_id: entry.captureId,
            request_count: entry.artifacts.summary.request_count ?? entry.request_count ?? entry.artifacts.requests.length,
          }
          : {
            capture_id: entry.captureId,
            request_count: entry.request_count ?? entry.artifacts.requests.length,
          },
        report_ref: entry.report_ref ?? createCaptureRefs({
          sessionId: input.sessionId,
          captureId: entry.captureId,
        }).report_ref,
        local_path: entry.local_path,
        proxy_path: entry.proxy_path,
      })
    },
    async getRequest(input = {}) {
      if (!input.captureId || !input.requestId) {
        return refusal('request_not_found')
      }

      const { capture: runningCapture, failure, probeFailure } = await resolveActiveCapture(input)
      if (runningCapture?.workerClient && input.captureId === runningCapture.captureId) {
        try {
          const workerPayload = await runningCapture.workerClient.getRequest({
            ...input,
            sessionId: runningCapture.sessionId,
            captureId: runningCapture.captureId,
          })
          return success({
            ...workerPayload,
            request_ref: workerPayload?.request_ref
              ?? `openreverse://session/${input.sessionId}/network/request/${input.captureId}/${input.requestId}`,
          })
        } catch (error) {
          return refusal('mitmproxy_runtime_exited', null, [{
            message: error instanceof Error ? error.message : String(error),
          }])
        }
      }

      if (runningCapture && input.captureId === runningCapture.captureId) {
        const request = await readActiveRequestDetail({
          artifactsRoot,
          sessionId: runningCapture.sessionId,
          captureId: runningCapture.captureId,
          requestId: input.requestId,
        })
        if (!request) {
          return refusal('request_not_found')
        }

        return success({
          ...request,
          request_ref: `openreverse://session/${input.sessionId}/network/request/${input.captureId}/${input.requestId}`,
        })
      }

      if (probeFailure) {
        return createActiveCaptureProbeFailureResponse(probeFailure)
      }

      if (failure) {
        return refusal(resolveRuntimeFailureReason(failure), null, formatRuntimeFailureLogs(failure, options))
      }

      const request = await readCanonicalRequestDetail({
        artifactsRoot,
        sessionId: input.sessionId,
        captureId: input.captureId,
        requestId: input.requestId,
      })
      if (!request) {
        return refusal('request_not_found')
      }

      return success({
        ...request,
        request_ref: `openreverse://session/${input.sessionId}/network/request/${input.captureId}/${input.requestId}`,
      })
    },
    async getSummary(input = {}) {
      const { capture: runningCapture, failure, probeFailure } = input.captureId
        ? await resolveActiveCapture(input)
        : { capture: null, failure: null, probeFailure: null }
      if (runningCapture?.workerClient && input.captureId === runningCapture.captureId) {
        try {
          const workerPayload = await runningCapture.workerClient.listRequests({
            sessionId: runningCapture.sessionId,
            captureId: runningCapture.captureId,
          })
          const summary = summarizeRequests(normalizeWorkerListRequests(workerPayload))
          return success({
            ...summary,
            summary_ref: null,
            local_path: runningCapture.localPath,
            proxy_path: runningCapture.proxyPath ?? createCaptureProxyPathDescriptor({
              sessionId: runningCapture.sessionId,
              captureLane: runningCapture.captureLane,
              stateLabel: 'running',
              proxyEndpoint: runningCapture.proxyEndpoint,
              requestCount: summary.request_count,
            }),
          })
        } catch (error) {
          return refusal('mitmproxy_runtime_exited', null, [{
            message: error instanceof Error ? error.message : String(error),
          }])
        }
      }

      if (runningCapture && input.captureId === runningCapture.captureId) {
        const liveArtifacts = await readActiveCaptureArtifacts({
          artifactsRoot,
          sessionId: runningCapture.sessionId,
          captureId: runningCapture.captureId,
        })
        if (!liveArtifacts.summary) {
          return refusal('capture_not_found')
        }
        return success({
          ...liveArtifacts.summary,
          summary_ref: null,
          local_path: runningCapture.localPath,
          proxy_path: runningCapture.proxyPath ?? createCaptureProxyPathDescriptor({
            sessionId: runningCapture.sessionId,
            captureLane: runningCapture.captureLane,
            stateLabel: 'running',
            proxyEndpoint: runningCapture.proxyEndpoint,
            requestCount: liveArtifacts.summary?.request_count ?? liveArtifacts.requests.length,
            flowCount: liveArtifacts.flowSummary?.flow_count ?? liveArtifacts.flows.length,
          }),
        })
      }

      if (probeFailure) {
        return createActiveCaptureProbeFailureResponse(probeFailure)
      }

      if (failure) {
        return refusal(resolveRuntimeFailureReason(failure), null, formatRuntimeFailureLogs(failure, options))
      }

      const entry = await resolveCaptureEntry({
        artifactsRoot,
        sessionId: input.sessionId,
        captureId: input.captureId,
      })
      if (!entry) {
        return refusal('capture_not_found')
      }
      if (entry.capture_index_corrupt) {
        return refusal('capture_index_corrupt')
      }

      if (!entry.artifacts.summary) {
        return refusal('capture_not_found')
      }

      return success({
        ...entry.artifacts.summary,
        summary_ref: entry.summary_ref ?? createCaptureRefs({
          sessionId: input.sessionId,
          captureId: entry.captureId,
        }).summary_ref,
        local_path: entry.local_path,
        proxy_path: entry.proxy_path,
      })
    },
    async listFlows(input = {}) {
      const { capture: runningCapture, failure, probeFailure } = input.captureId
        ? await resolveActiveCapture(input)
        : { capture: null, failure: null, probeFailure: null }
      if (runningCapture?.workerClient && input.captureId === runningCapture.captureId && typeof runningCapture.workerClient.listFlows === 'function') {
        try {
          const workerPayload = await runningCapture.workerClient.listFlows({
            ...input,
            sessionId: runningCapture.sessionId,
            captureId: runningCapture.captureId,
          })
          const flows = applyFlowFilters(Array.isArray(workerPayload?.flows) ? workerPayload.flows : [], input)
          return success({
            flows,
            flow_summary: normalizeFlowSummaryView({
              capture_id: runningCapture.captureId,
              flow_count: flows.length,
            }),
            flow_report_ref: null,
          })
        } catch (error) {
          return refusal('mitmproxy_runtime_exited', null, [{
            message: error instanceof Error ? error.message : String(error),
          }])
        }
      }

      if (runningCapture && input.captureId === runningCapture.captureId) {
        const liveArtifacts = await readActiveCaptureArtifacts({
          artifactsRoot,
          sessionId: runningCapture.sessionId,
          captureId: runningCapture.captureId,
        })
        const flows = applyFlowFilters(liveArtifacts.flows, input)
        return success({
          flows,
          flow_summary: normalizeFlowSummaryView({
            capture_id: runningCapture.captureId,
            flow_count: liveArtifacts.flowSummary?.flow_count ?? flows.length,
            ...(liveArtifacts.flowSummary ?? {}),
          }),
          flow_report_ref: null,
        })
      }

      if (probeFailure) {
        return createActiveCaptureProbeFailureResponse(probeFailure)
      }

      if (failure) {
        return refusal(resolveRuntimeFailureReason(failure), null, formatRuntimeFailureLogs(failure, options))
      }

      const entry = await resolveCaptureEntry({
        artifactsRoot,
        sessionId: input.sessionId,
        captureId: input.captureId,
      })
      if (!entry) {
        return refusal('capture_not_found')
      }
      if (entry.capture_index_corrupt) {
        return refusal('capture_index_corrupt')
      }

      return success({
        flows: applyFlowFilters(entry.artifacts.flows, input),
        flow_summary: normalizeFlowSummaryView(entry.artifacts.flowSummary
          ? {
            capture_id: entry.captureId,
            ...entry.artifacts.flowSummary,
            flow_count: entry.artifacts.flowSummary.flow_count ?? entry.flow_count ?? entry.artifacts.flows.length,
          }
          : {
            capture_id: entry.captureId,
            flow_count: entry.flow_count ?? entry.artifacts.flows.length,
          }),
        flow_report_ref: entry.flow_report_ref ?? createCaptureRefs({
          sessionId: input.sessionId,
          captureId: entry.captureId,
        }).flow_report_ref,
      })
    },
    async getFlow(input = {}) {
      if (!input.captureId || !input.flowId) {
        return refusal('flow_not_found')
      }

      const { capture: runningCapture, failure, probeFailure } = await resolveActiveCapture(input)
      if (runningCapture?.workerClient && input.captureId === runningCapture.captureId && typeof runningCapture.workerClient.getFlow === 'function') {
        try {
          const workerPayload = await runningCapture.workerClient.getFlow({
            ...input,
            sessionId: runningCapture.sessionId,
            captureId: runningCapture.captureId,
          })
          return success({
            ...normalizeFlowDetail(workerPayload),
            flow_ref: workerPayload?.flow_ref
              ?? `openreverse://session/${input.sessionId}/network/flow/${input.captureId}/${input.flowId}`,
          })
        } catch (error) {
          return refusal('mitmproxy_runtime_exited', null, [{
            message: error instanceof Error ? error.message : String(error),
          }])
        }
      }

      if (runningCapture && input.captureId === runningCapture.captureId) {
        const flow = await readActiveFlowDetail({
          artifactsRoot,
          sessionId: runningCapture.sessionId,
          captureId: runningCapture.captureId,
          flowId: input.flowId,
        })
        if (!flow) {
          return refusal('flow_not_found')
        }

        return success({
          ...normalizeFlowDetail(flow),
          flow_ref: `openreverse://session/${input.sessionId}/network/flow/${input.captureId}/${input.flowId}`,
        })
      }

      if (probeFailure) {
        return createActiveCaptureProbeFailureResponse(probeFailure)
      }

      if (failure) {
        return refusal(resolveRuntimeFailureReason(failure), null, formatRuntimeFailureLogs(failure, options))
      }

      const flow = await readCanonicalFlowDetail({
        artifactsRoot,
        sessionId: input.sessionId,
        captureId: input.captureId,
        flowId: input.flowId,
      })
      if (!flow) {
        return refusal('flow_not_found')
      }

      return success({
        ...normalizeFlowDetail(flow),
        flow_ref: `openreverse://session/${input.sessionId}/network/flow/${input.captureId}/${input.flowId}`,
      })
    },
    async getFlowSummary(input = {}) {
      const { capture: runningCapture, failure, probeFailure } = input.captureId
        ? await resolveActiveCapture(input)
        : { capture: null, failure: null, probeFailure: null }
      if (runningCapture?.workerClient && input.captureId === runningCapture.captureId && typeof runningCapture.workerClient.getFlowSummary === 'function') {
        try {
          const workerPayload = await runningCapture.workerClient.getFlowSummary({
            sessionId: runningCapture.sessionId,
            captureId: runningCapture.captureId,
          })
          return success({
            ...normalizeFlowSummaryView(workerPayload),
            flow_summary_ref: null,
          })
        } catch (error) {
          return refusal('mitmproxy_runtime_exited', null, [{
            message: error instanceof Error ? error.message : String(error),
          }])
        }
      }

      if (runningCapture && input.captureId === runningCapture.captureId) {
        const liveArtifacts = await readActiveCaptureArtifacts({
          artifactsRoot,
          sessionId: runningCapture.sessionId,
          captureId: runningCapture.captureId,
        })
        if (!liveArtifacts.flowSummary) {
          return refusal('capture_not_found')
        }
        return success({
          ...normalizeFlowSummaryView(liveArtifacts.flowSummary),
          flow_summary_ref: null,
        })
      }

      if (probeFailure) {
        return createActiveCaptureProbeFailureResponse(probeFailure)
      }

      if (failure) {
        return refusal(resolveRuntimeFailureReason(failure), null, formatRuntimeFailureLogs(failure, options))
      }

      const entry = await resolveCaptureEntry({
        artifactsRoot,
        sessionId: input.sessionId,
        captureId: input.captureId,
      })
      if (!entry) {
        return refusal('capture_not_found')
      }
      if (entry.capture_index_corrupt) {
        return refusal('capture_index_corrupt')
      }

      if (!entry.artifacts.flowSummary) {
        return refusal('capture_not_found')
      }

      return success({
        ...normalizeFlowSummaryView(entry.artifacts.flowSummary),
        flow_summary_ref: entry.flow_summary_ref ?? createCaptureRefs({
          sessionId: input.sessionId,
          captureId: entry.captureId,
        }).flow_summary_ref,
      })
    },
    async exportHar(input = {}) {
      const entry = await resolveCaptureEntry({
        artifactsRoot,
        sessionId: input.sessionId,
        captureId: input.captureId,
      })
      if (!entry) {
        return refusal('capture_not_found')
      }
      if (entry.capture_index_corrupt) {
        return refusal('capture_index_corrupt')
      }

      if (!entry.artifacts.har) {
        return refusal('capture_not_found')
      }

      return success({
        har_ref: entry.har_ref ?? createCaptureRefs({
          sessionId: input.sessionId,
          captureId: entry.captureId,
        }).har_ref,
        state_label: entry.state_label ?? entry.artifacts.report?.state_label ?? 'completed',
      })
    },
    async getLastReport(input = {}) {
      const entry = await resolveCaptureEntry({
        artifactsRoot,
        sessionId: input.sessionId,
      })
      if (!entry) {
        return refusal('capture_not_found')
      }
      if (entry.capture_index_corrupt) {
        return refusal('capture_index_corrupt')
      }

      const refs = createCaptureRefs({
        sessionId: input.sessionId,
        captureId: entry.captureId,
      })

      return success({
        report_ref: entry.report_ref ?? refs.report_ref,
        summary_ref: entry.summary_ref ?? refs.summary_ref,
        har_ref: entry.har_ref ?? (entry.artifacts.har ? refs.har_ref : null),
        last_capture_id: entry.captureId,
        last_state_label: entry.state_label ?? entry.artifacts.report?.state_label ?? null,
        ...createCaptureModeFields(entry.capture_mode ?? entry.capture_lane ?? entry.artifacts.report?.capture_mode ?? entry.artifacts.report?.capture_lane ?? null),
        ...createRuntimeMetadata({
          captureMode: entry.capture_mode ?? entry.capture_lane ?? entry.artifacts.report?.capture_mode ?? entry.artifacts.report?.capture_lane ?? null,
          runtimeTopology,
          isWslHost,
        }),
        proxy_endpoint: entry.proxy_endpoint ?? entry.artifacts.report?.proxy_endpoint ?? null,
        summary: entry.artifacts.summary ?? entry.artifacts.report?.summary ?? null,
        local_path: entry.local_path,
        proxy_path: entry.proxy_path,
      })
    },
    async getLastFlowReport(input = {}) {
      const entry = await resolveCaptureEntry({
        artifactsRoot,
        sessionId: input.sessionId,
      })
      if (!entry) {
        return refusal('capture_not_found')
      }
      if (entry.capture_index_corrupt) {
        return refusal('capture_index_corrupt')
      }
      if (!entry.artifacts.flowReport && !entry.artifacts.flowSummary && !entry.flow_report_ref && !entry.flow_summary_ref) {
        return refusal('capture_not_found')
      }

      const refs = createCaptureRefs({
        sessionId: input.sessionId,
        captureId: entry.captureId,
      })

      return success({
        flow_report_ref: entry.flow_report_ref ?? refs.flow_report_ref,
        flow_summary_ref: entry.flow_summary_ref ?? refs.flow_summary_ref,
        last_capture_id: entry.captureId,
        last_state_label: entry.state_label ?? entry.artifacts.flowReport?.state_label ?? entry.artifacts.report?.state_label ?? null,
        ...createCaptureModeFields(entry.capture_mode ?? entry.capture_lane ?? entry.artifacts.report?.capture_mode ?? entry.artifacts.report?.capture_lane ?? null),
        ...createRuntimeMetadata({
          captureMode: entry.capture_mode ?? entry.capture_lane ?? entry.artifacts.report?.capture_mode ?? entry.artifacts.report?.capture_lane ?? null,
          runtimeTopology,
          isWslHost,
        }),
        proxy_endpoint: entry.proxy_endpoint ?? entry.artifacts.report?.proxy_endpoint ?? null,
        flow_summary: normalizeFlowSummaryView(entry.artifacts.flowSummary ?? entry.artifacts.flowReport?.flow_summary ?? {}),
      })
    },
    async runIngressProviderAction(input = {}) {
      return ingressActionRunner.run(input)
    },
    async dispose() {
      // Forget in-memory attachments without mutating session-owned active capture truth.
      runningCaptures.clear()
      runtimeFailures.clear()
      networkHostRuntimeHandle = undefined
    },
    async teardownRuntime() {
      return this.stopRuntime()
    },
    async stopRuntime() {
      const captures = [...runningCaptures.values()]
      await Promise.all(captures.map(async (capture) => {
        try {
          if (capture.workerClient) {
            await capture.workerClient.stopCapture({
              sessionId: capture.sessionId,
              captureId: capture.captureId,
            })
          } else if (capture.child) {
            capture.stopRequested = true
            await stopRuntimeHandle(capture.child)
          } else {
            await stopRuntimeByProcessId(capture.transport.process_id, options)
          }
        } finally {
          const active = runningCaptures.get(capture.sessionId)
          if (active?.captureId === capture.captureId) {
            runningCaptures.delete(capture.sessionId)
          }
          await markCheckpointRuntimeFailure(
            createActiveCaptureStateFromCapture(capture),
            createShutdownRuntimeFailure(capture),
          )
        }
      }))
      if (networkHostRuntimeHandle && networkHostRuntime?.stop) {
        await networkHostRuntime.stop(networkHostRuntimeHandle)
        networkHostRuntimeHandle = undefined
        const preparedStates = await readAllCheckpointPreparedWorkerStates()
        await Promise.all(preparedStates.map(async (state) => clearPreparedWorkerStateForSession(state.session_id)))
      }
    },
  }

  return providerApi
}
