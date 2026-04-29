import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

import {
  currentSessionPacketArtifactPath,
  currentTurnPacketArtifactPath,
  validateCurrentSessionPacket,
  validateCurrentTurnPacket,
} from '../orchestration/runtime/packet-contracts.mjs'
import { isDirectExecution } from './direct-execution.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_TOOL_TIMEOUT_MS = 60_000
const DEFAULT_SUBMIT_TIMEOUT_MS = 180_000
const DEFAULT_FINALIZE_TIMEOUT_MS = 180_000
const DEFAULT_RESOURCE_TIMEOUT_MS = 60_000

// Generic live pilot stays a lower-level substrate. Interactive pilot harnesses may
// prepare environment and read canonical outputs, but they must not own target-specific
// action sequences, exploration decisions, or verdicts sourced only from watcher text.
export const genericLivePilotExecutionBoundary = Object.freeze({
  harness_role: 'prepare_environment_and_read_canonical_outputs',
  horse_role: 'own_exploration_decisions_and_submit_proposals',
  evaluator_role: 'derive_verdict_from_canonical_outputs',
  forbidden_rules: Object.freeze([
    'no_fixed_target_specific_action_sequences',
    'no_runtime_auto_lane_switch_for_specific_targets',
    'no_verdict_from_watcher_or_horse_self_report_alone',
  ]),
})

export const genericInteractivePilotInputFields = Object.freeze([
  'sessionId',
  'campaignId',
  'targetHint',
  'objectiveSketch',
  'budget',
  'appServerEndpoint',
  'threadWatchEndpoint',
  'selfOwnedApiBaseUrl',
  'networkCaptureMode',
])

export function printUsage() {
  process.stdout.write(`Usage: node scripts/run-generic-live-pilot.mjs [options]

Options:
  --config <path>
  --repo-root <path>
  --server-script <path>
  --session-id <id>
  --campaign-id <id>
  --process-name <name>
  --window-title <title>
  --target-description <text>
  --objective-family <family>
  --objective-summary <text>
  --max-steps <n>
  --max-idle-revisits <n>
  --prefocus-target
  --proposal-plan-file <path>
  --proposals-json <json>
  --stop-reason <reason>
  --runtime-stop-reason <reason>
  --help
`)
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') {
      return value
    }
  }
  return undefined
}

function parseInteger(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

function parseBoolean(value, fallback = false) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on') return true
    if (normalized === '0' || normalized === 'false' || normalized === 'no' || normalized === 'off') return false
  }
  return fallback
}

function resolveTimeoutMs(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function extractToolErrorMessage(result) {
  const text = Array.isArray(result?.content)
    ? result.content
      .filter((entry) => entry?.type === 'text' && typeof entry.text === 'string' && entry.text.trim())
      .map((entry) => entry.text.trim())
      .join('\n')
    : ''
  return text || result?.message || 'Unknown MCP tool error.'
}

function normalizeStructuredToolResult(result, toolName = 'tool') {
  if (result?.isError) {
    throw new Error(`${toolName} failed: ${extractToolErrorMessage(result)}`)
  }
  if (result && typeof result === 'object' && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent
  }
  return result
}

function isPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
}

function buildSessionStartRequestFromHandoff(handoff = null) {
  if (!isPlainObject(handoff)) {
    return {}
  }

  const explicitRequest = isPlainObject(handoff.session_start_request)
    ? { ...handoff.session_start_request }
    : {}
  const legacyOverrides = isPlainObject(handoff.session_start_ingress_overrides)
    ? handoff.session_start_ingress_overrides
    : null

  if (
    explicitRequest.networkCaptureMode == null
    && typeof handoff.network_capture_mode === 'string'
    && handoff.network_capture_mode.length > 0
  ) {
    explicitRequest.networkCaptureMode = handoff.network_capture_mode
  }

  if (legacyOverrides) {
    if (
      explicitRequest.acceptedIngressFamilies == null
      && Array.isArray(legacyOverrides.accepted_ingress_families)
    ) {
      explicitRequest.acceptedIngressFamilies = [...legacyOverrides.accepted_ingress_families]
    }
    if (
      explicitRequest.preferredIngressFamily == null
      && typeof legacyOverrides.preferred_ingress_family === 'string'
      && legacyOverrides.preferred_ingress_family.length > 0
    ) {
      explicitRequest.preferredIngressFamily = legacyOverrides.preferred_ingress_family
    }
    if (
      explicitRequest.externalManagedProviderHints == null
      && isPlainObject(legacyOverrides.external_managed_provider_hints)
    ) {
      explicitRequest.externalManagedProviderHints = { ...legacyOverrides.external_managed_provider_hints }
    }
  }

  return explicitRequest
}

function isMissingNetworkCaptureError(error) {
  const message = extractErrorMessage(error).toLowerCase()
  return message.includes('capture_not_found')
    || message.includes('capture index')
    || message.includes('capture_index_corrupt')
    || message.includes('network_get_last_report failed')
}

export function buildResourceUri(sessionId, suffix) {
  return `openreverse://session/${sessionId}/${suffix}`
}

export function buildArtifactResourceUri(sessionId, artifactPath) {
  return buildResourceUri(
    sessionId,
    artifactPath.endsWith('.json')
      ? artifactPath.slice(0, -'.json'.length)
      : artifactPath,
  )
}

export function buildNetworkResourceUri(sessionId, kind, captureId) {
  return buildResourceUri(sessionId, `network/${kind}/${captureId}`)
}

function buildNetworkRequestResourceUri(sessionId, captureId, requestId) {
  return buildResourceUri(sessionId, `network/request/${captureId}/${requestId}`)
}

function buildRequestTimeoutOptions(timeoutMs) {
  return {
    timeout: timeoutMs,
    maxTotalTimeout: timeoutMs,
    resetTimeoutOnProgress: true,
  }
}

function extractErrorMessage(error) {
  if (error instanceof Error && typeof error.message === 'string' && error.message.trim()) {
    return error.message.trim()
  }
  return String(error)
}

function isMissingResourceError(error) {
  const message = extractErrorMessage(error).toLowerCase()
  return message.includes('not found') || message.includes('enoent') || message.includes('unexpected resource read')
}

function isMissingToolError(error) {
  const message = extractErrorMessage(error).toLowerCase()
  return message.includes('unknown tool') || message.includes('unexpected tool') || message.includes('mcp error -32601')
}

function wrapMcpRequestError(kind, identifier, timeoutMs, error) {
  const message = extractErrorMessage(error)
  const prefixedMessage = message.startsWith(`${kind} ${identifier} failed`)
    ? message
    : `${kind} ${identifier} failed after ${timeoutMs}ms: ${message}`
  return new Error(prefixedMessage, { cause: error })
}

export async function readJsonResource(client, uri, timeoutMs) {
  let resource
  try {
    resource = await client.readResource({ uri }, buildRequestTimeoutOptions(timeoutMs))
  } catch (error) {
    throw wrapMcpRequestError('MCP resource', uri, timeoutMs, error)
  }
  const text = resource?.contents?.[0]?.text
  if (typeof text !== 'string') {
    throw new Error(`Resource ${uri} did not return JSON text content.`)
  }
  return JSON.parse(text)
}

export async function readOptionalJsonResource(client, uri, timeoutMs) {
  try {
    return await readJsonResource(client, uri, timeoutMs)
  } catch (error) {
    if (isMissingResourceError(error)) {
      return null
    }
    throw error
  }
}

async function readProposalPlan({ repoRoot: resolvedRepoRoot, env }) {
  const inlineJson = firstDefined(env.OPENREVERSE_PROPOSALS_JSON, env.OPENREVERSE_PROPOSAL_PLAN_JSON)
  const proposalPlanPath = env.OPENREVERSE_PROPOSAL_PLAN_FILE

  if (inlineJson) {
    return normalizeProposalPlan(JSON.parse(inlineJson))
  }

  if (!proposalPlanPath) {
    throw new Error('OPENREVERSE_PROPOSAL_PLAN_FILE or OPENREVERSE_PROPOSALS_JSON is required.')
  }

  const resolvedPlanPath = path.isAbsolute(proposalPlanPath)
    ? proposalPlanPath
    : path.resolve(resolvedRepoRoot, proposalPlanPath)
  const parsed = JSON.parse(await readFile(resolvedPlanPath, 'utf8'))
  return normalizeProposalPlan(parsed)
}

function parseCliArgs(argv = process.argv.slice(2)) {
  const parsed = {
    prefocusTarget: undefined,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    const next = argv[index + 1]

    const readValue = (name) => {
      if (next == null || next.startsWith('--')) {
        throw new Error(`${name} requires a value.`)
      }
      index += 1
      return next
    }

    switch (token) {
      case '--help':
        parsed.help = true
        break
      case '--config':
        parsed.configPath = readValue(token)
        break
      case '--repo-root':
        parsed.repoRoot = readValue(token)
        break
      case '--server-script':
        parsed.serverScriptPath = readValue(token)
        break
      case '--session-id':
        parsed.sessionId = readValue(token)
        break
      case '--campaign-id':
        parsed.campaignId = readValue(token)
        break
      case '--process-name':
        parsed.processName = readValue(token)
        break
      case '--window-title':
        parsed.windowTitle = readValue(token)
        break
      case '--target-description':
        parsed.targetDescription = readValue(token)
        break
      case '--objective-family':
        parsed.objectiveFamily = readValue(token)
        break
      case '--objective-summary':
        parsed.objectiveSummary = readValue(token)
        break
      case '--max-steps':
        parsed.maxSteps = readValue(token)
        break
      case '--max-idle-revisits':
        parsed.maxIdleRevisits = readValue(token)
        break
      case '--prefocus-target':
        parsed.prefocusTarget = true
        break
      case '--proposal-plan-file':
        parsed.proposalPlanFile = readValue(token)
        break
      case '--proposals-json':
        parsed.proposalsJson = readValue(token)
        break
      case '--stop-reason':
        parsed.stopReason = readValue(token)
        break
      case '--runtime-stop-reason':
        parsed.runtimeStopReason = readValue(token)
        break
      default:
        throw new Error(`Unknown argument: ${token}`)
    }
  }

  return parsed
}

export async function resolveGenericLivePilotCliOptions({
  argv = process.argv.slice(2),
  env = process.env,
  repoRoot: explicitRepoRoot,
} = {}) {
  const parsed = parseCliArgs(argv)
  if (parsed.help) {
    return { help: true }
  }

  const resolvedRepoRoot = explicitRepoRoot ?? parsed.repoRoot ?? repoRoot
  let fileConfig = {}
  if (parsed.configPath) {
    const resolvedConfigPath = path.isAbsolute(parsed.configPath)
      ? parsed.configPath
      : path.resolve(resolvedRepoRoot, parsed.configPath)
    fileConfig = JSON.parse(await readFile(resolvedConfigPath, 'utf8'))
  }

  const merged = {
    ...fileConfig,
    ...parsed,
  }

  let proposals = merged.proposals
  if (!proposals && merged.proposalsJson) {
    proposals = normalizeProposalPlan(JSON.parse(merged.proposalsJson))
  }
  if (!proposals && merged.proposalPlanFile) {
    proposals = await readProposalPlan({
      repoRoot: resolvedRepoRoot,
      env: {
        OPENREVERSE_PROPOSAL_PLAN_FILE: merged.proposalPlanFile,
      },
    })
  }

  return {
    ...(merged.repoRoot ? { repoRoot: merged.repoRoot } : {}),
    ...(merged.serverScriptPath ? { serverScriptPath: merged.serverScriptPath } : {}),
    ...(merged.sessionId ? { sessionId: merged.sessionId } : {}),
    ...(merged.campaignId ? { campaignId: merged.campaignId } : {}),
    ...(merged.processName ? { processName: merged.processName } : {}),
    ...(merged.windowTitle ? { windowTitle: merged.windowTitle } : {}),
    ...(merged.targetDescription ? { targetDescription: merged.targetDescription } : {}),
    ...(merged.objectiveFamily ? { objectiveFamily: merged.objectiveFamily } : {}),
    ...(merged.objectiveSummary ? { objectiveSummary: merged.objectiveSummary } : {}),
    ...(merged.maxSteps != null ? { maxSteps: merged.maxSteps } : {}),
    ...(merged.maxIdleRevisits != null ? { maxIdleRevisits: merged.maxIdleRevisits } : {}),
    ...(merged.prefocusTarget != null ? { prefocusTarget: merged.prefocusTarget } : {}),
    ...(merged.stopReason ? { stopReason: merged.stopReason } : {}),
    ...(merged.runtimeStopReason ? { runtimeStopReason: merged.runtimeStopReason } : {}),
    ...(proposals ? { proposals } : {}),
  }
}

function normalizeProposalPlan(plan) {
  const proposals = Array.isArray(plan)
    ? plan
    : Array.isArray(plan?.proposals)
      ? plan.proposals
      : null
  if (!Array.isArray(proposals) || proposals.length === 0) {
    throw new Error('Proposal plan must contain a non-empty proposals array.')
  }

  return proposals.map((proposal, index) => ({
    proposalId: proposal.proposalId ?? proposal.proposal_id ?? `proposal-${String(index + 1).padStart(3, '0')}`,
    requestedLane: proposal.requestedLane ?? proposal.requested_lane,
    actionKind: proposal.actionKind ?? proposal.action_kind,
    targetRef: proposal.targetRef ?? proposal.target_ref ?? null,
    payload: proposal.payload ?? {},
    postconditionIntent: proposal.postconditionIntent ?? proposal.postcondition_intent ?? null,
    visualHints: proposal.visualHints ?? proposal.visual_hints ?? [],
    riskClass: proposal.riskClass ?? proposal.risk_class ?? 'low',
  }))
}

export async function createStdioClientSession({
  repoRoot: resolvedRepoRoot,
  serverScriptPath,
  env,
}) {
  const stderrLines = []
  const transport = new StdioClientTransport({
    command: 'node',
    args: [serverScriptPath],
    cwd: resolvedRepoRoot,
    env: {
      ...process.env,
      ...env,
    },
    stderr: 'pipe',
  })

  transport.stderr?.on('data', (chunk) => {
    stderrLines.push(String(chunk))
  })

  const client = new Client({
    name: 'openreverse-generic-live-pilot',
    version: '1.0.0',
  })

  try {
    await client.connect(transport)
  } catch (error) {
    const stderr = stderrLines.join('')
    if (stderr.trim()) {
      throw new Error(`${error instanceof Error ? error.message : String(error)}\nSTDERR:\n${stderr}`)
    }
    throw error
  }

  return {
    client,
    async close() {
      await transport.close()
    },
  }
}

export async function resolveGenericLivePilotOptions(options = {}) {
  const env = options.env ?? process.env
  const resolvedRepoRoot = options.repoRoot ?? repoRoot
  const proposals = options.proposals ?? await readProposalPlan({ repoRoot: resolvedRepoRoot, env })

  const targetHint = options.targetHint ?? {
    ...(firstDefined(options.processName, env.OPENREVERSE_PROCESS) ? { process_name: firstDefined(options.processName, env.OPENREVERSE_PROCESS) } : {}),
    ...(firstDefined(options.windowTitle, env.OPENREVERSE_WINDOW_TITLE) ? { window_title: firstDefined(options.windowTitle, env.OPENREVERSE_WINDOW_TITLE) } : {}),
    ...(firstDefined(options.targetDescription, env.OPENREVERSE_TARGET_DESCRIPTION)
      ? { target_description: firstDefined(options.targetDescription, env.OPENREVERSE_TARGET_DESCRIPTION) }
      : {}),
  }

  if (Object.keys(targetHint).length === 0) {
    throw new Error('A target hint is required. Set OPENREVERSE_PROCESS, OPENREVERSE_WINDOW_TITLE, or OPENREVERSE_TARGET_DESCRIPTION.')
  }

  return {
    repoRoot: resolvedRepoRoot,
    env,
    serverScriptPath: options.serverScriptPath
      ?? firstDefined(env.OPENREVERSE_SERVER_SCRIPT, path.join(resolvedRepoRoot, 'scripts', 'run-openreverse-mcp-server.mjs')),
    sessionId: options.sessionId ?? firstDefined(env.OPENREVERSE_SESSION_ID, 'openreverse-generic-live-pilot-01'),
    campaignId: options.campaignId ?? env.OPENREVERSE_CAMPAIGN_ID ?? null,
    targetHint,
    objectiveSketch: options.objectiveSketch ?? {
      objective_family: firstDefined(options.objectiveFamily, env.OPENREVERSE_OBJECTIVE_FAMILY, 'initial_mapping'),
      summary: firstDefined(
        options.objectiveSummary,
        env.OPENREVERSE_OBJECTIVE_SUMMARY,
        `Map the visible surface for ${targetHint.process_name ?? targetHint.window_title ?? 'the target'} and probe one bounded interaction.`,
      ),
    },
    budget: options.budget ?? {
      max_steps: parseInteger(firstDefined(options.maxSteps, env.OPENREVERSE_MAX_STEPS), 3),
      max_idle_revisits: parseInteger(firstDefined(options.maxIdleRevisits, env.OPENREVERSE_MAX_IDLE_REVISITS), 1),
    },
    proposals,
    prefocusTarget: options.prefocusTarget ?? parseBoolean(env.OPENREVERSE_PREFOCUS_TARGET, false),
    stopReason: options.stopReason ?? env.OPENREVERSE_FINAL_STOP_REASON ?? null,
    runtimeStopReason: options.runtimeStopReason ?? env.OPENREVERSE_FINAL_RUNTIME_STOP_REASON ?? null,
    toolTimeouts: {
      defaultMs: resolveTimeoutMs(
        options.toolTimeoutMs ?? env.OPENREVERSE_MCP_TOOL_TIMEOUT_MS,
        DEFAULT_TOOL_TIMEOUT_MS,
      ),
      submitMs: resolveTimeoutMs(
        options.submitTimeoutMs ?? env.OPENREVERSE_MCP_SUBMIT_TIMEOUT_MS,
        DEFAULT_SUBMIT_TIMEOUT_MS,
      ),
      finalizeMs: resolveTimeoutMs(
        options.finalizeTimeoutMs ?? env.OPENREVERSE_MCP_FINALIZE_TIMEOUT_MS,
        DEFAULT_FINALIZE_TIMEOUT_MS,
      ),
      resourceMs: resolveTimeoutMs(
        options.resourceTimeoutMs ?? env.OPENREVERSE_MCP_RESOURCE_TIMEOUT_MS,
        DEFAULT_RESOURCE_TIMEOUT_MS,
      ),
    },
  }
}

async function callToolWithTimeout(client, params, timeoutMs) {
  try {
    return await client.callTool(
      params,
      undefined,
      buildRequestTimeoutOptions(timeoutMs),
    )
  } catch (error) {
    throw wrapMcpRequestError('MCP tool', params?.name ?? 'unknown_tool', timeoutMs, error)
  }
}

async function collectLoopResources(client, sessionId, timeoutMs) {
  const currentSessionPacket = validateCurrentSessionPacket(await readJsonResource(
    client,
    buildArtifactResourceUri(sessionId, currentSessionPacketArtifactPath),
    timeoutMs,
  ))
  const currentTurnPacket = currentSessionPacket.active_turn_id
    ? validateCurrentTurnPacket(await readJsonResource(
      client,
      buildArtifactResourceUri(sessionId, currentTurnPacketArtifactPath),
      timeoutMs,
    ))
    : null

  return {
    currentSessionPacket,
    currentTurnPacket,
  }
}

async function collectFinalResources(client, sessionId, timeoutMs) {
  const sessionManifest = await readJsonResource(client, buildResourceUri(sessionId, 'final/session-manifest'), timeoutMs)
  const bundle = await readJsonResource(client, buildResourceUri(sessionId, 'bundle'), timeoutMs)
  const disposition = await readJsonResource(client, buildResourceUri(sessionId, 'disposition'), timeoutMs)

  return {
    sessionManifest,
    bundle,
    disposition,
  }
}

function resolveGenericPilotReadOptions(options = {}) {
  if (typeof options.sessionId !== 'string' || options.sessionId.trim().length === 0) {
    throw new Error('sessionId is required to read generic live pilot canonical outputs.')
  }

  const resolvedRepoRoot = options.repoRoot ?? repoRoot
  return {
    repoRoot: resolvedRepoRoot,
    env: options.env ?? process.env,
    serverScriptPath: options.serverScriptPath
      ?? firstDefined((options.env ?? process.env).OPENREVERSE_SERVER_SCRIPT, path.join(resolvedRepoRoot, 'scripts', 'run-openreverse-mcp-server.mjs')),
    sessionId: options.sessionId,
    captureId: options.captureId ?? null,
    resourceMs: resolveTimeoutMs(options.resourceTimeoutMs, DEFAULT_RESOURCE_TIMEOUT_MS),
  }
}

async function resolveLatestCaptureId(client, options) {
  if (options.captureId) {
    return options.captureId
  }

  try {
    const result = normalizeStructuredToolResult(await client.callTool(
      {
        name: 'network_get_last_report',
        arguments: {
          sessionId: options.sessionId,
        },
      },
      undefined,
      buildRequestTimeoutOptions(options.resourceMs),
    ), 'network_get_last_report')
    return result?.result?.last_capture_id ?? null
  } catch (error) {
    if (isMissingNetworkCaptureError(error)) {
      return null
    }
    throw wrapMcpRequestError('MCP tool', 'network_get_last_report', options.resourceMs, error)
  }
}

async function readGenericLivePilotCanonicalOutputsWithClient(client, options) {
  const resolvedCaptureId = await resolveLatestCaptureId(client, options)
  const finalResources = await collectFinalResources(client, options.sessionId, options.resourceMs)
  const runContract = await readOptionalJsonResource(
    client,
    buildResourceUri(options.sessionId, 'checkpoints/run-contract'),
    options.resourceMs,
  )
  const turnIndex = await readOptionalJsonResource(
    client,
    buildResourceUri(options.sessionId, 'turns'),
    options.resourceMs,
  )
  const reconciliationSummary = await readOptionalJsonResource(
    client,
    buildResourceUri(options.sessionId, 'final/reconciliation-summary'),
    options.resourceMs,
  )
  const reconciliationStatus = await readOptionalJsonResource(
    client,
    buildResourceUri(options.sessionId, 'checkpoints/reconciliation-status'),
    options.resourceMs,
  )
  const networkReport = resolvedCaptureId
    ? await readOptionalJsonResource(
      client,
      buildNetworkResourceUri(options.sessionId, 'report', resolvedCaptureId),
      options.resourceMs,
    )
    : null
  const networkFlowReport = resolvedCaptureId
    ? await readOptionalJsonResource(
      client,
      buildNetworkResourceUri(options.sessionId, 'flow-report', resolvedCaptureId),
      options.resourceMs,
    )
    : null
  const networkRequests = resolvedCaptureId
    ? await readOptionalJsonResource(
      client,
      buildNetworkResourceUri(options.sessionId, 'requests', resolvedCaptureId),
      options.resourceMs,
    )
    : null
  const networkRequestDetails = Array.isArray(networkRequests)
    ? (await Promise.all(networkRequests
      .filter((entry) => typeof entry?.request_id === 'string' && entry.request_id.trim().length > 0)
      .map((entry) =>
        readOptionalJsonResource(
          client,
          buildNetworkRequestResourceUri(options.sessionId, resolvedCaptureId, entry.request_id),
          options.resourceMs,
        ))))
      .filter(Boolean)
    : []

  return {
    sessionId: options.sessionId,
    captureId: resolvedCaptureId,
    finalResources,
    runContract,
    turnIndex,
    reconciliation: {
      summary: reconciliationSummary,
      status: reconciliationStatus,
    },
    network: {
      report: networkReport,
      flowReport: networkFlowReport,
      requests: networkRequests,
      requestDetails: networkRequestDetails,
    },
  }
}

export async function readGenericLivePilotCanonicalOutputs(options = {}) {
  const resolved = resolveGenericPilotReadOptions(options)
  const createClientSession = options.createClientSession ?? createStdioClientSession
  const sessionHandle = await createClientSession(resolved)

  try {
    return await readGenericLivePilotCanonicalOutputsWithClient(sessionHandle.client, resolved)
  } finally {
    await sessionHandle.close()
  }
}

function buildKnowledgeSummaryUri(targetRef) {
  return `openreverse://knowledge/${targetRef.target_class}/${targetRef.target_identity}/${targetRef.target_version}/summary`
}

function buildCampaignSummaryUri(targetRef) {
  return `openreverse://campaign/${targetRef.target_class}/${targetRef.target_identity}/${targetRef.target_version}/reverse-engineering-summary`
}

function buildCampaignSynthesisOutputUri(targetRef) {
  return `openreverse://campaign/${targetRef.target_class}/${targetRef.target_identity}/${targetRef.target_version}/synthesis-output`
}

function resolveReconciliationCampaignId(resolved) {
  return resolved.campaignId ?? `session-${resolved.sessionId}`
}

function deriveTargetRefFromTargetHint(targetHint = {}) {
  return {
    target_class: 'target-agnostic-windows-app',
    target_identity: targetHint.process_name ?? targetHint.window_title ?? targetHint.target_description ?? 'unknown-target',
    target_version: 'unknown',
  }
}

function resolvePostRunTargetRef(runContract, sessionId, targetHint) {
  const targetRef = runContract?.target_ref ?? runContract?.knowledge_ref ?? null
  if (
    targetRef
    && typeof targetRef.target_class === 'string'
    && typeof targetRef.target_identity === 'string'
    && typeof targetRef.target_version === 'string'
  ) {
    return targetRef
  }
  const fallbackTargetRef = deriveTargetRefFromTargetHint(targetHint)
  if (typeof fallbackTargetRef.target_identity === 'string' && fallbackTargetRef.target_identity.length > 0) {
    return fallbackTargetRef
  }
  throw new Error(`Session ${sessionId} did not expose a canonical target_ref for post-run closure.`)
}

async function runPostRunClosure(client, resolved) {
  const reconciliationCampaignId = resolveReconciliationCampaignId(resolved)
  const runContract = await readOptionalJsonResource(
    client,
    buildResourceUri(resolved.sessionId, 'checkpoints/run-contract'),
    resolved.toolTimeouts.resourceMs,
  )
  const targetRef = resolvePostRunTargetRef(runContract, resolved.sessionId, resolved.targetHint)
  let reconciliationResult
  try {
    reconciliationResult = normalizeStructuredToolResult(await callToolWithTimeout(client, {
      name: 'reconcile_session_findings',
      arguments: {
        sessionId: resolved.sessionId,
        campaignId: reconciliationCampaignId,
      },
    }, resolved.toolTimeouts.finalizeMs), 'reconcile_session_findings')
  } catch (error) {
    if (isMissingToolError(error)) {
      return null
    }
    throw error
  }
  const reconciliationSummary = await readJsonResource(
    client,
    buildResourceUri(resolved.sessionId, 'final/reconciliation-summary'),
    resolved.toolTimeouts.resourceMs,
  )
  const reconciliationStatus = await readJsonResource(
    client,
    buildResourceUri(resolved.sessionId, 'checkpoints/reconciliation-status'),
    resolved.toolTimeouts.resourceMs,
  )
  const targetKnowledgeSummary = await readOptionalJsonResource(
    client,
    buildKnowledgeSummaryUri(targetRef),
    resolved.toolTimeouts.resourceMs,
  )
  const synthesisResult = resolved.campaignId
    ? normalizeStructuredToolResult(await callToolWithTimeout(client, {
      name: 'run_campaign_synthesis',
      arguments: {
        sessionId: resolved.sessionId,
        campaignId: resolved.campaignId,
        targetRef,
        promotedKnowledgeRefs: Array.isArray(reconciliationResult?.promoted_knowledge_refs)
          ? reconciliationResult.promoted_knowledge_refs
          : [],
      },
    }, resolved.toolTimeouts.finalizeMs), 'run_campaign_synthesis')
    : null
  const campaignSynthesisSummary = resolved.campaignId
    ? await readJsonResource(
      client,
      buildCampaignSummaryUri(targetRef),
      resolved.toolTimeouts.resourceMs,
    )
    : null
  const campaignSynthesisOutput = resolved.campaignId
    ? await readJsonResource(
      client,
      buildCampaignSynthesisOutputUri(targetRef),
      resolved.toolTimeouts.resourceMs,
    )
    : null

  return {
    campaignId: reconciliationCampaignId,
    targetRef,
    reconciliationResult,
    synthesisResult,
    resources: {
      reconciliationSummary,
      reconciliationStatus,
      targetKnowledgeSummary,
      campaignSynthesisOutput,
      campaignSynthesisSummary,
    },
  }
}

export async function runGenericLivePilot(options = {}) {
  const resolved = await resolveGenericLivePilotOptions(options)
  const createClientSession = options.createClientSession ?? createStdioClientSession
  const sessionHandle = await createClientSession(resolved)
  const { client } = sessionHandle
  const handoff = sessionHandle.handoff ?? null
  const handoffSessionStartRequest = buildSessionStartRequestFromHandoff(handoff)

  try {
    let prefocusResult = null
    if (resolved.prefocusTarget) {
      prefocusResult = normalizeStructuredToolResult(await callToolWithTimeout(client, {
        name: 'uia_focus_window',
        arguments: {
          sessionId: resolved.sessionId,
          ...(resolved.targetHint.process_name ? { processName: resolved.targetHint.process_name } : {}),
          ...(resolved.targetHint.window_title ? { windowTitle: resolved.targetHint.window_title } : {}),
        },
      }, resolved.toolTimeouts.defaultMs), 'uia_focus_window')
    }

    const startResult = normalizeStructuredToolResult(await callToolWithTimeout(client, {
      name: 'start_discovery_session',
      arguments: {
        sessionId: resolved.sessionId,
        targetHint: resolved.targetHint,
        objectiveSketch: resolved.objectiveSketch,
        budget: resolved.budget,
        ...handoffSessionStartRequest,
      },
    }, resolved.toolTimeouts.defaultMs), 'start_discovery_session')

    if (startResult.status === 'startup_failed' || startResult.phase === 'failed') {
      return {
        sessionId: resolved.sessionId,
        handoff,
        prefocusResult,
        startResult,
        turns: [],
        loopStates: [],
        finalResult: null,
        finalResources: null,
        postRunClosure: null,
      }
    }

    const loopStates = [
      {
        phase: 'after_start',
        resources: await collectLoopResources(client, resolved.sessionId, resolved.toolTimeouts.resourceMs),
      },
    ]

    const turns = []
    let lastStopReason = startResult.stopReason ?? resolved.stopReason
    let lastRuntimeStopReason = startResult.runtimeStopReason ?? resolved.runtimeStopReason

    if (startResult.status !== 'stopped') {
      for (const proposal of resolved.proposals) {
        const submitResult = normalizeStructuredToolResult(await callToolWithTimeout(client, {
          name: 'submit_discovery_proposal',
          arguments: {
            sessionId: resolved.sessionId,
            proposalId: proposal.proposalId,
            requestedLane: proposal.requestedLane,
            actionKind: proposal.actionKind,
            targetRef: proposal.targetRef,
            payload: proposal.payload,
            postconditionIntent: proposal.postconditionIntent,
            visualHints: proposal.visualHints,
            riskClass: proposal.riskClass,
          },
        }, resolved.toolTimeouts.submitMs), 'submit_discovery_proposal')

        turns.push({
          proposal,
          submitResult,
        })
        loopStates.push({
          phase: `after_${proposal.proposalId}`,
          resources: await collectLoopResources(client, resolved.sessionId, resolved.toolTimeouts.resourceMs),
        })

        if (submitResult.stopReason) {
          lastStopReason = submitResult.stopReason
        }
        if (submitResult.runtimeStopReason) {
          lastRuntimeStopReason = submitResult.runtimeStopReason
        }
        if (submitResult.status === 'stopped') {
          break
        }
      }
    }

    if (!lastStopReason && turns.length === resolved.proposals.length && resolved.proposals.length > 0) {
      lastStopReason = 'objective_reached'
    }
    if (!lastRuntimeStopReason && turns.length === resolved.proposals.length && resolved.proposals.length > 0) {
      lastRuntimeStopReason = 'proposal-exhausted'
    }

    const finalResult = normalizeStructuredToolResult(await callToolWithTimeout(client, {
      name: 'finalize_discovery_session',
      arguments: {
        sessionId: resolved.sessionId,
        ...(lastStopReason ? { stopReason: lastStopReason } : {}),
        ...(lastRuntimeStopReason ? { runtimeStopReason: lastRuntimeStopReason } : {}),
      },
    }, resolved.toolTimeouts.finalizeMs), 'finalize_discovery_session')

    const finalResources = await collectFinalResources(client, resolved.sessionId, resolved.toolTimeouts.resourceMs)
    const postRunClosure = await runPostRunClosure(client, resolved)
    return {
      sessionId: resolved.sessionId,
      handoff,
      prefocusResult,
      startResult,
      turns,
      loopStates,
      finalResult,
      finalResources,
      postRunClosure,
    }
  } finally {
    await sessionHandle.close()
  }
}

export async function main(options = {}) {
  const result = await runGenericLivePilot(options)
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}

export async function runGenericLivePilotCli({
  argv = process.argv.slice(2),
  env = process.env,
  repoRoot: explicitRepoRoot,
} = {}) {
  const cliOptions = await resolveGenericLivePilotCliOptions({
    argv,
    env,
    repoRoot: explicitRepoRoot,
  })
  if (cliOptions.help) {
    printUsage()
    return
  }

  await main(cliOptions)
}

if (isDirectExecution(import.meta.url)) {
  await runGenericLivePilotCli()
}
