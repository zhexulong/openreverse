import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { renderCuaRuntimeGoal } from './render-cua-runtime-goal.mjs'

const execFileAsync = promisify(execFile)

async function resolveBrokerHealth({
  brokerEndpoint,
  fetchImpl,
} = {}) {
  let brokerHealth = brokerEndpoint ? 'unchecked' : 'missing_endpoint'
  let brokerHealthStatus = null
  let brokerHealthError = null

  if (brokerEndpoint && fetchImpl) {
    try {
      const response = await fetchImpl(`${brokerEndpoint.replace(/\/$/, '')}/health`)
      brokerHealthStatus = response.status
      brokerHealth = response.ok ? 'healthy' : 'unhealthy'
    } catch (error) {
      brokerHealth = 'unhealthy'
      brokerHealthError = error instanceof Error ? error.message : String(error)
    }
  }

  return {
    broker_health: brokerHealth,
    broker_health_status: brokerHealthStatus,
    broker_health_error: brokerHealthError,
  }
}

function shouldAutoStartBroker(input = {}) {
  if (input.brokerAutoStart === false) {
    return false
  }
  return process.env.WINDOWS_BROKER_START !== 'false'
}

async function ensureWindowsCuaLabBrokerReadiness(input = {}) {
  const runtimeRepoPath = input.runtimeRepoPath ?? null
  const brokerEndpoint = input.brokerEndpoint ?? process.env.WINDOWS_BROKER_ENDPOINT ?? null
  const fetchImpl = input.fetchImpl ?? globalThis.fetch
  const execFileImpl = input.execFileImpl ?? execFileAsync
  const powershellPath = input.powershellPath ?? 'powershell.exe'

  const initialHealth = await resolveBrokerHealth({
    brokerEndpoint,
    fetchImpl,
  })

  if (!brokerEndpoint || initialHealth.broker_health !== 'unhealthy' || !shouldAutoStartBroker(input)) {
    return {
      ...initialHealth,
      broker_start_attempted: false,
      broker_start_error: null,
    }
  }

  const brokerStartScriptPath = runtimeRepoPath
    ? path.join(runtimeRepoPath, 'windows-broker', 'scripts', 'start-desktop-broker.ps1')
    : null
  if (!brokerStartScriptPath || !existsSync(brokerStartScriptPath)) {
    return {
      ...initialHealth,
      broker_start_attempted: false,
      broker_start_error: brokerStartScriptPath
        ? `broker start script missing at ${brokerStartScriptPath}`
        : 'broker start script path unavailable',
    }
  }

  let brokerStartError = null
  try {
    const port = Number.parseInt(new URL(brokerEndpoint).port || '10578', 10)
    await execFileImpl(powershellPath, [
      '-NoLogo',
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      brokerStartScriptPath,
      '-Port',
      String(port),
    ], {
      maxBuffer: 10 * 1024 * 1024,
    })
  } catch (error) {
    brokerStartError = error instanceof Error ? error.message : String(error)
  }

  const recoveredHealth = await resolveBrokerHealth({
    brokerEndpoint,
    fetchImpl,
  })

  return {
    ...recoveredHealth,
    broker_start_attempted: true,
    broker_start_error: brokerStartError,
  }
}

function summarizeVisualTarget(target) {
  if (!target || typeof target !== 'object') {
    return null
  }
  return target.text ?? target.description ?? target.nearText ?? null
}

function summarizeStructuredTarget(operation = {}) {
  return summarizeVisualTarget(operation.target)
    ?? summarizeVisualTarget(operation.sourceTarget)
    ?? summarizeVisualTarget(operation.destinationTarget)
    ?? operation.regionHint?.label
    ?? operation.sourceRegionHint?.label
    ?? operation.destinationRegionHint?.label
    ?? operation.condition?.text
    ?? operation.condition?.titleSubstring
    ?? null
}

async function readJsonIfPresent(filePath) {
  if (!existsSync(filePath)) return undefined
  return JSON.parse(await readFile(filePath, 'utf8'))
}

async function readJsonLinesIfPresent(filePath) {
  if (!existsSync(filePath)) return []
  const raw = await readFile(filePath, 'utf8')
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

function createReadinessFailureResult(input, readiness, message) {
  return {
    outputDir: input.outputDir,
    stdout: '',
    stderr: message,
    exitCode: 1,
    readiness,
  }
}

export async function resolveWindowsCuaLabEngineReadiness(input = {}) {
  const runtimeRepoPath = input.runtimeRepoPath ?? null
  const runtimeRepoFound = Boolean(runtimeRepoPath && existsSync(runtimeRepoPath))
  const distMain = runtimeRepoPath
    ? path.join(runtimeRepoPath, 'dist', 'apps', 'runner', 'src', 'main.js')
    : null
  const runtimeBuildFound = Boolean(distMain && existsSync(distMain))
  const brokerEndpoint = input.brokerEndpoint ?? process.env.WINDOWS_BROKER_ENDPOINT ?? null
  const aiBaseUrl = input.aiBaseUrl ?? process.env.OPENREVERSE_CUA_AI_BASE_URL ?? process.env.URL ?? null
  const aiApiKey = input.aiApiKey ?? process.env.OPENREVERSE_CUA_AI_API_KEY ?? process.env.KEY ?? null
  const brokerReadiness = await ensureWindowsCuaLabBrokerReadiness({
    ...input,
    runtimeRepoPath,
    brokerEndpoint,
  })
  const brokerHealth = brokerReadiness.broker_health
  const brokerHealthStatus = brokerReadiness.broker_health_status
  const brokerHealthError = brokerReadiness.broker_health_error

  const blockingReasons = []
  if (!runtimeRepoFound) {
    blockingReasons.push('runtime_repo_missing')
  }
  if (!runtimeBuildFound) {
    blockingReasons.push('runtime_build_missing')
  }
  if (!brokerEndpoint) {
    blockingReasons.push('broker_endpoint_missing')
  } else if (brokerHealth === 'unhealthy') {
    blockingReasons.push('broker_unhealthy')
  }

  return {
    runtime_repo_path: runtimeRepoPath,
    runtime_repo_found: runtimeRepoFound,
    runtime_build_found: runtimeBuildFound,
    broker_endpoint: brokerEndpoint,
    broker_endpoint_present: Boolean(brokerEndpoint),
    broker_health: brokerHealth,
    broker_health_status: brokerHealthStatus,
    broker_health_error: brokerHealthError,
    broker_start_attempted: brokerReadiness.broker_start_attempted,
    broker_start_error: brokerReadiness.broker_start_error,
    ai_configured: Boolean(aiBaseUrl && aiApiKey),
    ai_base_url: aiBaseUrl,
    transport_mode: 'compat_task_bridge',
    targeting_contract: 'process_name_plus_optional_title_only',
    invocation_contract: 'request_file_plus_structured_context',
    readiness_state: blockingReasons.length === 0 ? 'ready' : 'not_ready',
    blocking_reasons: blockingReasons,
    dist_main_path: distMain,
  }
}

export async function invokeWindowsCuaLabEngineRuntime(input = {}) {
  const readiness = await resolveWindowsCuaLabEngineReadiness(input)
  const distMain = readiness.dist_main_path

  if (readiness.readiness_state !== 'ready') {
    const messages = []
    if (!readiness.runtime_repo_found) {
      messages.push(
        `windows-cua-lab runtime not found at ${readiness.runtime_repo_path ?? '<unset>'}. `
        + 'Set OPENREVERSE_WINDOWS_CUA_REPO for a direct checkout, '
        + 'set OPENREVERSE_CUA_RUNTIME_ROOT for a managed install root, '
        + 'or install the managed OpenReverse CUA runtime.',
      )
    }
    if (!readiness.runtime_build_found) {
      messages.push(`windows-cua-lab build output not found at ${distMain}. Run 'npm run build' in windows-cua-lab first.`)
    }
    if (!readiness.broker_endpoint_present) {
      messages.push('WINDOWS_BROKER_ENDPOINT is required for the current windows-cua-lab backend engine path.')
    } else if (readiness.broker_health === 'unhealthy') {
      const statusDetail = readiness.broker_health_status ? `status ${readiness.broker_health_status}` : (readiness.broker_health_error ?? 'health check failed')
      messages.push(`Windows broker health is not ready at ${readiness.broker_endpoint} (${statusDetail}).`)
    }
    return createReadinessFailureResult(input, readiness, messages.join(' '))
  }

  const operation = input.operation ?? {}
  const targetWindow = input.targetWindow ?? operation.targetWindow ?? {}

  if (targetWindow.hwnd || targetWindow.pid) {
    return createReadinessFailureResult(
      input,
      {
        ...readiness,
        readiness_state: 'not_ready',
        blocking_reasons: [...readiness.blocking_reasons, 'target_window_unresolvable'],
      },
      'windows-cua-lab backend engine cannot enforce pid/hwnd targeting on the current compatibility path. Only process_name and optional title are supported.',
    )
  }

  if (!targetWindow.process_name) {
    return createReadinessFailureResult(
      input,
      {
        ...readiness,
        readiness_state: 'not_ready',
        blocking_reasons: [...readiness.blocking_reasons, 'target_window_unresolvable'],
      },
      'windows-cua-lab backend engine requires targetWindow.process_name. pid/hwnd/title-only targeting is not supported on the current compatibility path.',
    )
  }

  const runnerRequestPath = operation.toolName
    ? path.join(input.outputDir, 'openreverse-cua-runner-request.json')
    : null

  if (runnerRequestPath) {
    const task = operation.goalTemplate ?? input.goalTemplate ?? undefined
    const structuredRequest = {
      intent: 'one_bounded_action',
      actionKind: operation.actionKind ?? null,
      targetSummary: summarizeStructuredTarget(operation),
      expectedOutcome: operation.expectedPostcondition ?? null,
      observationBinding: operation.snapshotRef ? 'bound' : 'fresh',
    }
    await mkdir(path.dirname(runnerRequestPath), { recursive: true })
    await writeFile(
      runnerRequestPath,
      `${JSON.stringify({
        targetApp: targetWindow.process_name,
        windowTitle: targetWindow.title ?? null,
        task,
        structuredRequest,
        plannerContext: {
          structured_request: {
            intent: structuredRequest.intent,
            action_kind: structuredRequest.actionKind,
            target_summary: structuredRequest.targetSummary,
            expected_outcome: structuredRequest.expectedOutcome,
            observation_binding: structuredRequest.observationBinding,
          },
          operation,
          targetWindow,
        },
      }, null, 2)}\n`,
      'utf8',
    )
  }

  const args = [
    distMain,
    '--target',
    'any',
    '--mode',
    'real',
    '--target-app',
    targetWindow.process_name,
    '--output',
    input.outputDir,
  ]

  if (runnerRequestPath) {
    args.push('--request-file', runnerRequestPath)
  } else {
    args.push('--task', renderCuaRuntimeGoal(operation))
  }

  try {
    const env = {
      ...process.env,
      WINDOWS_BROKER_ENDPOINT: input.brokerEndpoint ?? process.env.WINDOWS_BROKER_ENDPOINT,
      ...(input.aiBaseUrl ? { URL: input.aiBaseUrl, OPENREVERSE_CUA_AI_BASE_URL: input.aiBaseUrl } : {}),
      ...(input.aiApiKey ? { KEY: input.aiApiKey, OPENREVERSE_CUA_AI_API_KEY: input.aiApiKey } : {}),
    }
    const { stdout, stderr } = await execFileAsync('node', args, { env, maxBuffer: 10 * 1024 * 1024 })
    return {
      outputDir: input.outputDir,
      stdout,
      stderr,
      exitCode: 0,
      readiness,
      actionTrace: await readJsonLinesIfPresent(path.join(input.outputDir, 'action-trace.jsonl')),
      replayTrace: await readJsonIfPresent(path.join(input.outputDir, 'replay-trace.json')),
      verifierTrace: await readJsonLinesIfPresent(path.join(input.outputDir, 'verifier-trace.jsonl')),
      report: await readJsonIfPresent(path.join(input.outputDir, 'run-report.json')),
    }
  } catch (error) {
    const result = error ?? {}
    return {
      outputDir: input.outputDir,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? (error instanceof Error ? error.message : String(error)),
      exitCode: result.code ?? 1,
      readiness,
      actionTrace: await readJsonLinesIfPresent(path.join(input.outputDir, 'action-trace.jsonl')),
      replayTrace: await readJsonIfPresent(path.join(input.outputDir, 'replay-trace.json')),
      verifierTrace: await readJsonLinesIfPresent(path.join(input.outputDir, 'verifier-trace.jsonl')),
      report: await readJsonIfPresent(path.join(input.outputDir, 'run-report.json')),
    }
  }
}
