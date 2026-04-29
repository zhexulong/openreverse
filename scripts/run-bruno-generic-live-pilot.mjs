import { execFile as execFileCallback } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import {
  genericInteractivePilotInputFields,
  readGenericLivePilotCanonicalOutputs,
} from './run-generic-live-pilot.mjs'
import {
  buildPendingThreadBindingSnapshot,
  buildSelfOwnedHttpEvidence,
  buildSupportingArtifactRefs,
  buildTargetHintSummary,
  buildThreadWatchReachability,
  checkCodexAppServerReachability,
  checkNetworkCaptureReadiness,
  createSuggestedRemoteCommand,
  defaultCheckSelfOwnedApi,
  defaultWatchThread,
  ensureExplicitThreadBinding,
  ensureReadyPreflight,
  extractErrorMessage,
  resolveRecommendedNetworkAdvice,
} from './interactive-live-pilot-lib.mjs'
import { isDirectExecution } from './direct-execution.mjs'

const execFile = promisify(execFileCallback)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const defaultObjectiveSummary = 'Explore a real API client desktop app, find a viable request-send surface, trigger at least one self-owned HTTP request, and close the session with correlated UI and network evidence.'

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

function parseCommaSeparatedList(value) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null
  }
  const entries = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  return entries.length > 0 ? entries : null
}

function buildExplicitProxyIngressSessionOverrides(resolved = {}) {
  if (resolved.networkCaptureMode !== 'proxy') {
    return null
  }
  const explicitOverrides = {}
  if (Array.isArray(resolved.acceptedIngressFamilies)) {
    explicitOverrides.accepted_ingress_families = [...resolved.acceptedIngressFamilies]
  }
  if (typeof resolved.preferredIngressFamily === 'string' && resolved.preferredIngressFamily.trim().length > 0) {
    explicitOverrides.preferred_ingress_family = resolved.preferredIngressFamily
  }
  if (
    resolved.externalManagedProviderHints
    && typeof resolved.externalManagedProviderHints === 'object'
    && !Array.isArray(resolved.externalManagedProviderHints)
  ) {
    explicitOverrides.external_managed_provider_hints = { ...resolved.externalManagedProviderHints }
  }
  return Object.keys(explicitOverrides).length > 0 ? explicitOverrides : null
}

function buildPreparedProxyPath(networkCapture = null) {
  if (networkCapture?.mode !== 'proxy' || networkCapture?.proxy_path?.path_kind !== 'proxy') {
    return null
  }
  return networkCapture.proxy_path
}

function buildSessionStartRequest(resolved = {}, networkCapture = null) {
  const request = {
    networkCaptureMode: resolved.networkCaptureMode,
  }
  const preparedProxyPath = buildPreparedProxyPath(networkCapture)
  if (preparedProxyPath) {
    request.preparedProxyPath = preparedProxyPath
  }
  const explicitOverrides = buildExplicitProxyIngressSessionOverrides(resolved)
  if (explicitOverrides?.accepted_ingress_families) {
    request.acceptedIngressFamilies = [...explicitOverrides.accepted_ingress_families]
  }
  if (typeof explicitOverrides?.preferred_ingress_family === 'string' && explicitOverrides.preferred_ingress_family.length > 0) {
    request.preferredIngressFamily = explicitOverrides.preferred_ingress_family
  }
  if (
    explicitOverrides?.external_managed_provider_hints
    && typeof explicitOverrides.external_managed_provider_hints === 'object'
    && !Array.isArray(explicitOverrides.external_managed_provider_hints)
  ) {
    request.externalManagedProviderHints = { ...explicitOverrides.external_managed_provider_hints }
  }
  return request
}

function normalizeProcessName(value) {
  return String(value ?? 'Bruno.exe').replace(/\.exe$/i, '')
}

function parseCliArgs(argv = process.argv.slice(2)) {
  const parsed = {}

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    const next = argv[index + 1]
    const readValue = () => {
      if (next == null || next.startsWith('--')) {
        throw new Error(`${token} requires a value.`)
      }
      index += 1
      return next
    }

    switch (token) {
      case '--help':
        parsed.help = true
        break
      case '--mode':
        parsed.mode = readValue()
        break
      case '--repo-root':
        parsed.repoRoot = readValue()
        break
      case '--server-script':
        parsed.serverScriptPath = readValue()
        break
      case '--session-id':
        parsed.sessionId = readValue()
        break
      case '--campaign-id':
        parsed.campaignId = readValue()
        break
      case '--process-name':
        parsed.processName = readValue()
        break
      case '--window-title':
        parsed.windowTitle = readValue()
        break
      case '--target-description':
        parsed.targetDescription = readValue()
        break
      case '--objective-family':
        parsed.objectiveFamily = readValue()
        break
      case '--objective-summary':
        parsed.objectiveSummary = readValue()
        break
      case '--max-steps':
        parsed.maxSteps = readValue()
        break
      case '--max-idle-revisits':
        parsed.maxIdleRevisits = readValue()
        break
      case '--app-server-endpoint':
        parsed.appServerEndpoint = readValue()
        break
      case '--thread-watch-endpoint':
        parsed.threadWatchEndpoint = readValue()
        break
      case '--thread-id':
        parsed.threadId = readValue()
        break
      case '--self-owned-api-base-url':
        parsed.selfOwnedApiBaseUrl = readValue()
        break
      case '--network-capture-mode':
        parsed.networkCaptureMode = readValue()
        break
      case '--accepted-ingress-families':
        parsed.acceptedIngressFamilies = parseCommaSeparatedList(readValue())
        break
      case '--preferred-ingress-family':
        parsed.preferredIngressFamily = readValue()
        break
      case '--external-managed-provider-kinds': {
        const providerKinds = parseCommaSeparatedList(readValue())
        parsed.externalManagedProviderHints = providerKinds ? { provider_kinds: providerKinds } : {}
        break
      }
      case '--capture-id':
        parsed.captureId = readValue()
        break
      default:
        throw new Error(`Unknown argument: ${token}`)
    }
  }

  return parsed
}

function printUsage() {
  process.stdout.write(`Usage: node scripts/run-bruno-generic-live-pilot.mjs [options]

Options:
  --mode <prepare|evaluate>        Run harness preflight/handoff or post-run evaluator (default: prepare)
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
  --app-server-endpoint <ws-url>
  --thread-watch-endpoint <ws-url>
  --thread-id <id>
  --self-owned-api-base-url <url>
  --network-capture-mode <mode>
  --accepted-ingress-families <csv>
  --preferred-ingress-family <family>
  --external-managed-provider-kinds <csv>
  --capture-id <id>
  --help
`)
}

export async function resolveBrunoGenericLivePilotOptions(options = {}) {
  const env = options.env ?? process.env
  const resolvedRepoRoot = options.repoRoot ?? repoRoot
  const cliMode = options.mode ?? 'prepare'
  const processName = firstDefined(options.processName, env.OPENREVERSE_PROCESS, 'Bruno.exe')
  const targetHint = options.targetHint ?? {
    process_name: processName,
    ...(firstDefined(options.windowTitle, env.OPENREVERSE_WINDOW_TITLE) ? { window_title: firstDefined(options.windowTitle, env.OPENREVERSE_WINDOW_TITLE) } : {}),
    ...(firstDefined(options.targetDescription, env.OPENREVERSE_TARGET_DESCRIPTION)
      ? { target_description: firstDefined(options.targetDescription, env.OPENREVERSE_TARGET_DESCRIPTION) }
      : {}),
  }
  const selfOwnedApiBaseUrl = options.selfOwnedApiBaseUrl ?? env.OPENREVERSE_BRUNO_SELF_OWNED_API_BASE_URL ?? null
  const networkCaptureMode = options.networkCaptureMode ?? env.OPENREVERSE_NETWORK_CAPTURE_MODE ?? null
  const acceptedIngressFamilies = options.acceptedIngressFamilies
    ?? parseCommaSeparatedList(env.OPENREVERSE_ACCEPTED_INGRESS_FAMILIES)
    ?? null
  const preferredIngressFamily = options.preferredIngressFamily
    ?? env.OPENREVERSE_PREFERRED_INGRESS_FAMILY
    ?? null
  const externalManagedProviderKinds = options.externalManagedProviderHints?.provider_kinds
    ?? parseCommaSeparatedList(env.OPENREVERSE_EXTERNAL_MANAGED_PROVIDER_KINDS)
    ?? null

  if (
    cliMode === 'prepare'
    && (typeof selfOwnedApiBaseUrl !== 'string' || selfOwnedApiBaseUrl.trim().length === 0)
  ) {
    throw new Error('OPENREVERSE_BRUNO_SELF_OWNED_API_BASE_URL is required for the Bruno interactive pilot.')
  }
  if (
    cliMode === 'prepare'
    && (typeof networkCaptureMode !== 'string' || networkCaptureMode.trim().length === 0)
  ) {
    throw new Error('OPENREVERSE_NETWORK_CAPTURE_MODE is required for the Bruno interactive pilot.')
  }

  return {
    mode: cliMode,
    repoRoot: resolvedRepoRoot,
    env,
    serverScriptPath: options.serverScriptPath
      ?? env.OPENREVERSE_SERVER_SCRIPT
      ?? path.join(resolvedRepoRoot, 'scripts', 'run-openreverse-mcp-server.mjs'),
    sessionId: options.sessionId ?? env.OPENREVERSE_SESSION_ID ?? `bruno-generic-live-${Date.now()}`,
    campaignId: options.campaignId ?? env.OPENREVERSE_CAMPAIGN_ID ?? null,
    targetHint,
    objectiveSketch: options.objectiveSketch ?? {
      objective_family: firstDefined(options.objectiveFamily, env.OPENREVERSE_OBJECTIVE_FAMILY, 'request_surface_initial_mapping'),
      summary: firstDefined(options.objectiveSummary, env.OPENREVERSE_OBJECTIVE_SUMMARY, defaultObjectiveSummary),
    },
    budget: options.budget ?? {
      max_steps: parseInteger(firstDefined(options.maxSteps, env.OPENREVERSE_MAX_STEPS), 6),
      max_idle_revisits: parseInteger(firstDefined(options.maxIdleRevisits, env.OPENREVERSE_MAX_IDLE_REVISITS), 2),
    },
    appServerEndpoint: options.appServerEndpoint ?? env.OPENREVERSE_CODEX_APP_SERVER_ENDPOINT ?? 'ws://127.0.0.1:4242',
    threadWatchEndpoint: options.threadWatchEndpoint ?? env.OPENREVERSE_THREAD_WATCH_ENDPOINT ?? options.appServerEndpoint ?? env.OPENREVERSE_CODEX_APP_SERVER_ENDPOINT ?? 'ws://127.0.0.1:4242',
    threadId: options.threadId ?? env.OPENREVERSE_CODEX_THREAD_ID ?? null,
    selfOwnedApiBaseUrl,
    networkCaptureMode,
    ...(Array.isArray(acceptedIngressFamilies) ? { acceptedIngressFamilies } : {}),
    ...(typeof preferredIngressFamily === 'string' && preferredIngressFamily.trim().length > 0
      ? { preferredIngressFamily }
      : {}),
    ...(Array.isArray(externalManagedProviderKinds)
      ? {
        externalManagedProviderHints: {
          provider_kinds: externalManagedProviderKinds,
        },
      }
      : {}),
    captureId: options.captureId ?? env.OPENREVERSE_NETWORK_CAPTURE_ID ?? null,
    operatorFields: [...genericInteractivePilotInputFields],
  }
}

function parseJsonLine(text) {
  try {
    return JSON.parse(String(text ?? '').trim())
  } catch {
    return null
  }
}

function buildBrunoAvailabilityScript(processName) {
  return [
    '$result = $null',
    `$process = Get-Process -Name '${processName}' -ErrorAction SilentlyContinue | Select-Object -First 1`,
    'if ($null -ne $process) {',
    "  $result = @{ ready = $true; reason_code = $null; availability = 'running'; process_name = $process.ProcessName }",
    '} else {',
    '  $candidates = @(',
    "    (if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs\\Bruno\\Bruno.exe' } else { $null }),",
    "    (if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs\\bruno\\Bruno.exe' } else { $null }),",
    "    (if ($env:ProgramFiles) { Join-Path $env:ProgramFiles 'Bruno\\Bruno.exe' } else { $null }),",
    "    (if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} 'Bruno\\Bruno.exe' } else { $null })",
    '  ) | Where-Object { $_ -and (Test-Path $_) }',
    '  if ($candidates.Count -gt 0) {',
    "    $result = @{ ready = $true; reason_code = $null; availability = 'launchable'; executable_path = $candidates[0] }",
    '  } else {',
    "    $result = @{ ready = $false; reason_code = 'bruno_target_unavailable' }",
    '  }',
    '}',
    '$result | ConvertTo-Json -Compress',
    'if (-not $result.ready) { exit 3 }',
  ].join('\n')
}

export async function checkBrunoTargetAvailability({
  targetHint,
  execProcess = execFile,
} = {}) {
  const processName = normalizeProcessName(targetHint.process_name)
  const script = buildBrunoAvailabilityScript(processName)

  try {
    const { stdout = '' } = await execProcess('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', script], {
      encoding: 'utf8',
    })
    const parsed = parseJsonLine(stdout)
    if (parsed && typeof parsed.ready === 'boolean') {
      return parsed
    }
    return {
      ready: false,
      reason_code: 'bruno_target_probe_invalid',
      error_message: 'Bruno target probe returned success without machine-readable JSON.',
    }
  } catch (error) {
    const parsed = parseJsonLine(error?.stdout)
    if (parsed && typeof parsed.ready === 'boolean') {
      return parsed
    }
    return {
      ready: false,
      reason_code: 'bruno_target_unavailable',
      error_message: extractErrorMessage(error),
    }
  }
}

async function defaultCheckBrunoTarget(targetHint) {
  return checkBrunoTargetAvailability({
    targetHint,
  })
}

export async function prepareBrunoGenericLivePilot(options = {}) {
  const resolved = await resolveBrunoGenericLivePilotOptions(options)
  const checkSelfOwnedApi = options.checkSelfOwnedApi ?? defaultCheckSelfOwnedApi
  const checkNetworkCaptureMode = options.checkNetworkCaptureMode ?? checkNetworkCaptureReadiness
  const checkBrunoTarget = options.checkBrunoTarget ?? defaultCheckBrunoTarget
  const checkCodexAppServer = options.checkCodexAppServer ?? checkCodexAppServerReachability
  const watchThread = options.watchThread ?? defaultWatchThread
  const probedWatcherSnapshot = await watchThread({
    ...resolved,
    threadId: resolved.threadId ?? `probe-thread-${Date.now()}`,
  })

  const preflight = {
    self_owned_api: await checkSelfOwnedApi(resolved.selfOwnedApiBaseUrl, resolved),
    network_capture: await checkNetworkCaptureMode({
      ...resolved,
      materializeProxyCapture: resolved.networkCaptureMode === 'proxy',
    }),
    bruno_target: await checkBrunoTarget(resolved.targetHint, resolved),
    codex_app_server: await checkCodexAppServer(resolved.appServerEndpoint, resolved),
    thread_watch: buildThreadWatchReachability(probedWatcherSnapshot, resolved.threadWatchEndpoint),
  }

  ensureReadyPreflight('self_owned_api', preflight.self_owned_api)
  ensureReadyPreflight('network_capture', preflight.network_capture)
  ensureReadyPreflight('bruno_target', preflight.bruno_target)
  ensureReadyPreflight('codex_app_server', preflight.codex_app_server)
  ensureReadyPreflight('thread_watch', preflight.thread_watch)

  const recommendedNetworkAdvice = await resolveRecommendedNetworkAdvice({
    repoRoot: resolved.repoRoot,
    env: resolved.env,
    serverScriptPath: resolved.serverScriptPath,
    createClientSession: options.createClientSession,
    materializeNetworkAdvice: options.materializeNetworkAdvice,
    targetClass: 'desktop_api_client',
    endpointClass: 'same_host_http',
  })

  const watcher = resolved.threadId ? probedWatcherSnapshot : buildPendingThreadBindingSnapshot(resolved)
  ensureExplicitThreadBinding(resolved, watcher)

  return {
    mode: 'prepare',
    preflight,
    watcher,
    handoff: {
      session_id: resolved.sessionId,
      campaign_id: resolved.campaignId,
      target_hint: resolved.targetHint,
      objective_sketch: resolved.objectiveSketch,
      budget: resolved.budget,
      app_server_endpoint: resolved.appServerEndpoint,
      watcher_endpoint: resolved.threadWatchEndpoint,
      suggested_remote_command: createSuggestedRemoteCommand(resolved),
      thread_binding: {
        thread_id: resolved.threadId,
        binding_required: resolved.threadId == null,
        binding_mode: resolved.threadId == null ? 'explicit_thread_id_required' : 'explicit_thread_id_bound',
        binding_env_var: 'OPENREVERSE_CODEX_THREAD_ID',
      },
      self_owned_api_base_url: resolved.selfOwnedApiBaseUrl,
      network_capture_mode: resolved.networkCaptureMode,
      network_capture_id: preflight.network_capture.capture_id ?? null,
      session_start_request: buildSessionStartRequest(resolved, preflight.network_capture),
      network_path_contract: buildNetworkPathContract(preflight.network_capture),
      session_start_ingress_overrides: buildExplicitProxyIngressSessionOverrides(resolved),
      network_ingress: preflight.network_capture.network_ingress ?? null,
      target_actionability: preflight.network_capture.target_actionability ?? null,
      recommended_network_advice: recommendedNetworkAdvice,
    },
  }
}

function countEntries(entries) {
  return Array.isArray(entries) ? entries.length : 0
}

function buildNetworkPathContract(networkCapture = {}) {
  return {
    requested_mode: networkCapture?.mode ?? null,
    capture_id: networkCapture?.capture_id ?? null,
    requested_path: networkCapture?.requested_path ?? null,
    proxy_path: networkCapture?.proxy_path ?? null,
    local_path: networkCapture?.local_path ?? null,
    readiness_state: networkCapture?.readiness_state ?? null,
    blocking_reasons: Array.isArray(networkCapture?.blocking_reasons) ? networkCapture.blocking_reasons : [],
  }
}

function evaluateNetworkPathTruth(outputs, networkCaptureMode) {
  if (networkCaptureMode !== 'proxy') {
    return {
      satisfied: true,
      reason_code: null,
      supporting_artifact_refs: [],
    }
  }

  const proxyPath = outputs.network?.report?.proxy_path ?? null
  if (!proxyPath) {
    return {
      satisfied: false,
      reason_code: 'proxy_binding_truth_missing',
      supporting_artifact_refs: outputs.captureId
        ? [`openreverse://session/${outputs.sessionId}/network/report/${outputs.captureId}`]
        : [],
    }
  }

  return {
    satisfied: true,
    reason_code: 'proxy_path_truth_present',
    supporting_artifact_refs: outputs.captureId
      ? [`openreverse://session/${outputs.sessionId}/network/report/${outputs.captureId}`]
      : [],
  }
}

function classifyBrunoPilotOutputs(outputs, targetHint, campaignId, selfOwnedApiBaseUrl, networkCaptureMode) {
  const turnCount = countEntries(outputs.turnIndex?.entries)
  const selfOwnedEvidence = buildSelfOwnedHttpEvidence(outputs, selfOwnedApiBaseUrl)
  const networkPathTruth = evaluateNetworkPathTruth(outputs, networkCaptureMode)
  const dispositionOutcome = outputs.finalResources.disposition?.outcome ?? 'unknown'
  const closureComplete = dispositionOutcome === 'pass'
    && outputs.finalResources.sessionManifest
    && outputs.finalResources.bundle
    && (!campaignId || outputs.reconciliation.summary)

  const reasonCodes = []
  let verdict = 'pass'

  if (turnCount === 0) {
    verdict = 'unknown'
    reasonCodes.push('no_live_exploration')
  } else if (!networkPathTruth.satisfied) {
    verdict = 'downgrade'
    reasonCodes.push(networkPathTruth.reason_code ?? 'network_path_contract_unmet')
  } else if (!selfOwnedEvidence.matched) {
    verdict = 'downgrade'
    reasonCodes.push(selfOwnedEvidence.reason_code ?? 'self_owned_http_request_not_observed')
  } else if (!closureComplete) {
    verdict = 'downgrade'
    reasonCodes.push('closure_incomplete')
  } else {
    reasonCodes.push('canonical_self_owned_http_correlation_present')
    if (networkPathTruth.reason_code) {
      reasonCodes.push(networkPathTruth.reason_code)
    }
  }

  if (campaignId && !outputs.reconciliation.summary) {
    reasonCodes.push('reconciliation_outputs_missing')
  }

  return {
    verdict,
    reason_codes: Array.from(new Set(reasonCodes)),
    supporting_artifact_refs: Array.from(new Set([
      ...buildSupportingArtifactRefs(outputs),
      ...selfOwnedEvidence.supporting_artifact_refs,
      ...networkPathTruth.supporting_artifact_refs,
    ])),
    session_id: outputs.sessionId,
    ...(campaignId ? { campaign_id: campaignId } : {}),
    target_hint_summary: buildTargetHintSummary(targetHint),
  }
}

export async function evaluateBrunoGenericLivePilot(options = {}) {
  const resolved = await resolveBrunoGenericLivePilotOptions({
    ...options,
    mode: 'evaluate',
  })
  const canonicalOutputs = await readGenericLivePilotCanonicalOutputs({
    repoRoot: resolved.repoRoot,
    env: resolved.env,
    serverScriptPath: resolved.serverScriptPath,
    sessionId: resolved.sessionId,
    captureId: resolved.captureId,
    createClientSession: options.createClientSession,
  })

  return {
    mode: 'evaluate',
    canonicalOutputs,
    verdict: classifyBrunoPilotOutputs(
      canonicalOutputs,
      resolved.targetHint,
      resolved.campaignId,
      resolved.selfOwnedApiBaseUrl,
      resolved.networkCaptureMode,
    ),
  }
}

export async function runBrunoGenericLivePilotCli({
  argv = process.argv.slice(2),
  env = process.env,
  repoRoot: explicitRepoRoot,
} = {}) {
  const parsed = parseCliArgs(argv)
  if (parsed.help) {
    printUsage()
    return
  }

  const options = {
    ...parsed,
    env,
    repoRoot: explicitRepoRoot ?? parsed.repoRoot ?? repoRoot,
  }
  const result = parsed.mode === 'evaluate'
    ? await evaluateBrunoGenericLivePilot(options)
    : await prepareBrunoGenericLivePilot(options)

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}

if (isDirectExecution(import.meta.url)) {
  runBrunoGenericLivePilotCli().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
