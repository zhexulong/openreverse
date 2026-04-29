import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { promisify } from 'node:util'

import { renderCuaRuntimeGoal } from '../adapters/cua-action-adapter.mjs'

const execFileAsync = promisify(execFile)

async function probeHealthEndpoint(endpoint, fetchImpl) {
  if (fetchImpl) {
    const response = await fetchImpl(endpoint)
    return {
      ok: response.ok,
      status: response.status,
    }
  }

  const url = new URL(endpoint)
  const transport = url.protocol === 'https:' ? https : http

  return new Promise((resolve, reject) => {
    const request = transport.request(url, { method: 'GET' }, (response) => {
      response.resume()
      resolve({
        ok: typeof response.statusCode === 'number' && response.statusCode >= 200 && response.statusCode < 300,
        status: response.statusCode ?? null,
      })
    })

    request.once('error', reject)
    request.end()
  })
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

export async function resolveWindowsCuaLabRuntimeReadiness(input) {
  const runtimeRepoPath = input.runtimeRepoPath ?? null
  const runtimeRepoFound = Boolean(runtimeRepoPath && existsSync(runtimeRepoPath))
  const distMain = runtimeRepoPath
    ? path.join(runtimeRepoPath, 'dist', 'apps', 'runner', 'src', 'main.js')
    : null
  const runtimeBuildFound = Boolean(distMain && existsSync(distMain))
  const brokerEndpoint = input.brokerEndpoint ?? process.env.WINDOWS_BROKER_ENDPOINT ?? null
  const aiBaseUrl = input.aiBaseUrl ?? process.env.OPENREVERSE_CUA_AI_BASE_URL ?? process.env.URL ?? null
  const aiApiKey = input.aiApiKey ?? process.env.OPENREVERSE_CUA_AI_API_KEY ?? process.env.KEY ?? null
  const fetchImpl = input.fetchImpl
  let brokerHealth = brokerEndpoint ? 'unchecked' : 'missing_endpoint'
  let brokerHealthStatus = null
  let brokerHealthError = null

  if (brokerEndpoint) {
    try {
      const response = await probeHealthEndpoint(`${brokerEndpoint.replace(/\/$/, '')}/health`, fetchImpl)
      brokerHealthStatus = response.status
      brokerHealth = response.ok ? 'healthy' : 'unhealthy'
    } catch (error) {
      brokerHealth = 'unhealthy'
      brokerHealthError = error instanceof Error ? error.message : String(error)
    }
  }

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
    ai_configured: Boolean(aiBaseUrl && aiApiKey),
    ai_base_url: aiBaseUrl,
    transport_mode: 'default_windows_cua_lab_cli',
    targeting_contract: 'process_name_plus_optional_title_only',
    invocation_contract: 'goal_string_plus_structured_context',
    readiness_state: blockingReasons.length === 0 ? 'ready' : 'not_ready',
    blocking_reasons: blockingReasons,
    dist_main_path: distMain,
  }
}

export async function invokeWindowsCuaLabRuntime(input) {
  const readiness = await resolveWindowsCuaLabRuntimeReadiness(input)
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
      messages.push('WINDOWS_BROKER_ENDPOINT is required for the default windows-cua-lab runtime path.')
    } else if (readiness.broker_health === 'unhealthy') {
      const statusDetail = readiness.broker_health_status ? `status ${readiness.broker_health_status}` : (readiness.broker_health_error ?? 'health check failed')
      messages.push(`Windows broker health is not ready at ${readiness.broker_endpoint} (${statusDetail}).`)
    }
    return createReadinessFailureResult(input, readiness, messages.join(' '))
  }

  if (input.targetWindow?.hwnd || input.targetWindow?.pid) {
    return createReadinessFailureResult(
      input,
      {
        ...readiness,
        readiness_state: 'not_ready',
        blocking_reasons: [...readiness.blocking_reasons, 'target_window_unresolvable'],
      },
      'windows-cua-lab default runtime cannot enforce pid/hwnd targeting on the current CLI path. Only process_name and optional title are supported.',
    )
  }

  if (!input.targetWindow?.process_name) {
    return createReadinessFailureResult(
      input,
      {
        ...readiness,
        readiness_state: 'not_ready',
        blocking_reasons: [...readiness.blocking_reasons, 'target_window_unresolvable'],
      },
      'windows-cua-lab default runtime requires targetWindow.process_name. pid/hwnd/title-only targeting is not supported on the current CLI path.',
    )
  }

  const plannerContextPath = input.operation
    ? path.join(input.outputDir, 'openreverse-cua-planner-context.json')
    : null

  if (plannerContextPath) {
    await mkdir(path.dirname(plannerContextPath), { recursive: true })
    await writeFile(
      plannerContextPath,
      `${JSON.stringify({
        operation: input.operation,
        targetWindow: input.targetWindow,
      }, null, 2)}\n`,
      'utf8',
    )
  }

  const env = {
    ...process.env,
    WINDOWS_BROKER_ENDPOINT: input.brokerEndpoint ?? process.env.WINDOWS_BROKER_ENDPOINT,
    ...(input.aiBaseUrl ? { URL: input.aiBaseUrl, OPENREVERSE_CUA_AI_BASE_URL: input.aiBaseUrl } : {}),
    ...(input.aiApiKey ? { KEY: input.aiApiKey, OPENREVERSE_CUA_AI_API_KEY: input.aiApiKey } : {}),
    OPENREVERSE_CUA_OPERATION_JSON: input.operation ? JSON.stringify({
      operation: input.operation,
      targetWindow: input.targetWindow,
    }) : '',
  }

  const args = [
    distMain,
    '--target',
    'any',
    '--mode',
    'real',
    '--target-app',
    input.targetWindow.process_name,
    '--task',
    input.goalTemplate,
    '--output',
    input.outputDir,
  ]

  if (input.targetWindow.title) {
    args.push('--window-title', input.targetWindow.title)
  }

  if (plannerContextPath) {
    args.push('--planner-context-file', plannerContextPath)
  }

  try {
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

export async function invokeStructuredWindowsCuaLabOperation(input) {
  const operation = input.operation ?? {}
  const targetWindow = input.targetWindow ?? operation.targetWindow

  return invokeWindowsCuaLabRuntime({
    runtimeRepoPath: input.runtimeRepoPath,
    targetWindow,
    operation,
    goalTemplate: renderCuaRuntimeGoal(operation),
    stepBudget: operation.stepBudget ?? 1,
    outputDir: input.outputDir,
    brokerEndpoint: input.brokerEndpoint,
    fetchImpl: input.fetchImpl,
  })
}
