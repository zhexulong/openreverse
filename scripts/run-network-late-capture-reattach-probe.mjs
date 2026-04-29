import { createOpenReverseNetworkProvider } from '../mcp/providers/openreverse-network-provider.mjs'
import { isWslEnvironment } from '../mcp/providers/mitmproxy-runtime.mjs'
import { isDirectExecution } from './direct-execution.mjs'

function parseArgs(argv = process.argv.slice(2)) {
  const parsed = {
    sessionId: null,
    processName: null,
    captureLane: 'local',
    timeoutMs: 30000,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = argv[index + 1]
    if (arg === '--session-id') {
      parsed.sessionId = next ?? null
      index += 1
      continue
    }
    if (arg === '--process-name') {
      parsed.processName = next ?? parsed.processName
      index += 1
      continue
    }
    if (arg === '--capture-lane') {
      parsed.captureLane = next ?? parsed.captureLane
      index += 1
      continue
    }
    if (arg === '--timeout-ms') {
      parsed.timeoutMs = Number(next ?? parsed.timeoutMs)
      index += 1
    }
  }

  if (!parsed.sessionId) {
    throw new Error('--session-id is required')
  }
  if (!['local', 'proxy'].includes(parsed.captureLane)) {
    throw new Error('--capture-lane must be "local" or "proxy"')
  }
  if (parsed.captureLane === 'local' && (!parsed.processName || !String(parsed.processName).trim())) {
    throw new Error('--process-name is required for local capture')
  }
  if (!Number.isFinite(parsed.timeoutMs) || parsed.timeoutMs < 0) {
    throw new Error('--timeout-ms must be a finite non-negative number')
  }

  return parsed
}

function createStartInput({ sessionId, captureLane, timeoutMs, processName }) {
  return {
    sessionId,
    timeoutMs,
    scope: { captureLane },
    ...(captureLane === 'local' ? { targetProcessName: processName } : {}),
  }
}

function hasAcceptableLocalBinding(statusResult = null) {
  const localPath = statusResult?.result?.local_path ?? statusResult?.result?.localPath ?? null
  const attachmentMode = String(localPath?.attachment_mode ?? localPath?.attachmentMode ?? '').trim()
  const bindingStrategy = String(localPath?.binding_strategy ?? localPath?.bindingStrategy ?? '').trim()
  return (
    (attachmentMode === 'single_process_name' || attachmentMode === 'process_name_set')
    && bindingStrategy === 'process_name_match'
  )
}

function classifyOutcome({ captureLane, startResult, statusResult, stopResult }) {
  if (startResult?.success === true && statusResult?.success === true && stopResult?.success === true) {
    if (captureLane === 'local' && !hasAcceptableLocalBinding(statusResult)) {
      return { ok: false, code: 'local_binding_not_process_name_match' }
    }
    return { ok: true, code: 'start_and_stop_succeeded' }
  }

  if (
    startResult?.success === false
    && startResult?.refusal_reason === 'windows_network_worker_timeout'
    && statusResult?.success === true
    && stopResult?.success === true
  ) {
    if (captureLane === 'local' && !hasAcceptableLocalBinding(statusResult)) {
      return { ok: false, code: 'local_binding_not_process_name_match' }
    }
    return { ok: true, code: 'late_reattach_recovered_after_timeout' }
  }

  return { ok: false, code: 'late_capture_reattach_probe_failed' }
}

export function resolveNetworkLateCaptureReattachProbeOptions(options = {}) {
  const env = options.env ?? process.env
  return {
    ...options,
    runtimeTopology: options.runtimeTopology
      ?? env.OPENREVERSE_NETWORK_RUNTIME_TOPOLOGY
      ?? (isWslEnvironment({
        platform: options.platform,
        release: options.release,
      })
        ? 'wsl_to_windows'
        : 'windows_hosted'),
  }
}

export async function runNetworkLateCaptureReattachProbe(options = {}) {
  const providerOptions = resolveNetworkLateCaptureReattachProbeOptions(options)
  const sessionId = options.sessionId
  const captureLane = options.captureLane ?? 'local'
  const timeoutMs = options.timeoutMs ?? 30000
  const processName = options.processName ?? null
  if (captureLane === 'local' && (!processName || !String(processName).trim())) {
    throw new Error('processName or --process-name is required for local capture')
  }
  const provider = options.provider
    ?? (options.createProvider
      ? options.createProvider(providerOptions)
      : createOpenReverseNetworkProvider(providerOptions))

  const preflightInput = {
    sessionId,
    timeoutMs,
    scope: { captureLane },
  }
  const startInput = createStartInput({
    sessionId,
    captureLane,
    timeoutMs,
    processName,
  })

  const preflight = await provider.preflight(preflightInput)
  const prepared = captureLane === 'local'
    ? await provider.prepareLocalCapture(startInput)
    : null
  const startResult = await provider.startCapture(startInput)

  let statusResult = null
  let stopResult = null
  let recoveredViaLateReattach = false
  let activeCaptureId = startResult?.result?.capture_id ?? null

  if (startResult?.success === true || startResult?.refusal_reason === 'windows_network_worker_timeout') {
    statusResult = await provider.status({
      sessionId,
      ...(activeCaptureId ? { captureId: activeCaptureId } : {}),
    })
    if (statusResult?.success === true) {
      recoveredViaLateReattach = startResult?.success !== true
      activeCaptureId = statusResult.result?.capture_id ?? activeCaptureId
      stopResult = await provider.stopCapture({
        sessionId,
        ...(activeCaptureId ? { captureId: activeCaptureId } : {}),
      })
    }
  }

  const outcome = classifyOutcome({ captureLane, startResult, statusResult, stopResult })
  return {
    ok: outcome.ok,
    code: outcome.code,
    sessionId,
    captureLane,
    timeoutMs,
    processName: captureLane === 'local' ? processName : null,
    recoveredViaLateReattach,
    preflight,
    prepared,
    start: startResult,
    status: statusResult,
    stop: stopResult,
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const report = await runNetworkLateCaptureReattachProbe(args)
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  process.exitCode = report.ok ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
