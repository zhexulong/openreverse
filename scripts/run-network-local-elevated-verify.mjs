import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import { windowsPathToLocalPath } from '../mcp/providers/local-filesystem-provider.mjs'
import { isWslEnvironment } from '../mcp/providers/mitmproxy-runtime.mjs'
import { fileUrlToPlatformPath, isDirectExecution } from './direct-execution.mjs'

const execFileAsync = promisify(execFile)

const DEFAULT_WINDOWS_ARTIFACT_ROOT = 'C:\\Users\\Public\\OpenReverse'
const WSL_ADMIN_BASENAME = 'verify-network-local-wsl-admin'
const WINDOWS_ADMIN_BASENAME = 'verify-network-local-windows-admin'
const DEFAULT_RESULT_TIMEOUT_MS = 30_000
const DEFAULT_POLL_INTERVAL_MS = 250

function localPathToWindowsPath(localPath = '') {
  const match = /^\/mnt\/([a-zA-Z])\/(.*)$/.exec(localPath)
  if (!match) {
    return null
  }

  return `${match[1].toUpperCase()}:\\${match[2].replace(/\//g, '\\')}`
}

function psStringLiteral(value = '') {
  return `'${String(value).replace(/'/g, "''")}'`
}

function parseKeyValueOutput(stdout = '') {
  const values = new Map()
  for (const line of String(stdout).split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }
    const pivot = trimmed.indexOf('=')
    if (pivot <= 0) {
      continue
    }
    values.set(trimmed.slice(0, pivot), trimmed.slice(pivot + 1))
  }
  return values
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isMissingFileError(error) {
  return error?.code === 'ENOENT'
    || /missing file:/i.test(error instanceof Error ? error.message : String(error))
}

function isPermissionDeniedError(error) {
  return error?.code === 'EACCES' || error?.code === 'EPERM'
}

async function readFileIfPresent(readFileImpl, targetPath) {
  try {
    return await readFileImpl(targetPath, 'utf8')
  } catch (error) {
    if (isMissingFileError(error)) {
      return null
    }
    throw error
  }
}

async function removeFileIfPresent(rmImpl, targetPath) {
  try {
    await rmImpl(targetPath, {
      force: true,
    })
  } catch (error) {
    if (!isMissingFileError(error) && !isPermissionDeniedError(error)) {
      throw error
    }
  }
}

function payloadMatchesRunId(resultPayload, diagPayload, runId) {
  try {
    const parsed = JSON.parse(resultPayload)
    return parsed?.wrapper_run_id === runId
      && String(diagPayload).includes(`wrapper_run_id: ${runId}`)
  } catch {
    return false
  }
}

async function waitForElevatedArtifacts({
  readFileImpl,
  resultPath,
  diagPath,
  runId,
  sleepImpl = sleep,
  timeoutMs = DEFAULT_RESULT_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  nowImpl = Date.now,
}) {
  const startedAt = nowImpl()
  const deadline = startedAt + timeoutMs

  for (;;) {
    const resultPayload = await readFileIfPresent(readFileImpl, resultPath)
    const diagPayload = await readFileIfPresent(readFileImpl, diagPath)

    if (resultPayload !== null && diagPayload !== null && payloadMatchesRunId(resultPayload, diagPayload, runId)) {
      return {
        resultPayload,
        diagPayload,
      }
    }

    if (nowImpl() >= deadline) {
      throw new Error(`Timed out waiting for elevated verify artifacts after ${timeoutMs}ms: ${resultPath}`)
    }

    await sleepImpl(pollIntervalMs)
  }
}

function createFatalResult(error) {
  return {
    outcome: 'start_failed',
    refusal_reason: 'elevated_wrapper_failed',
    logs: [
      {
        message: error instanceof Error ? error.message : String(error),
      },
    ],
  }
}

function createLog(message) {
  return {
    message,
  }
}

function buildElevatedVerifyPaths(plan, metadata = new Map()) {
  return {
    result_path: plan.resultPathLocal,
    diag_path: plan.diagPathLocal,
    launcher_log_path: plan.launcherLogPathLocal,
    result_windows_path: metadata.get('RESULT_JSON_PATH') ?? plan.resultPathWindows,
    diag_windows_path: metadata.get('RESULT_DIAG_PATH') ?? plan.diagPathWindows,
    launcher_log_windows_path: plan.launcherLogPathWindows,
    elevated_child_pid: Number.parseInt(metadata.get('RESULT_CHILD_PID') ?? '', 10) || null,
    elevated_exit_code: Number.parseInt(metadata.get('RESULT_EXIT_CODE') ?? '', 10) || 0,
  }
}

function appendTextLogs(logs, text = '', prefix = '') {
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }
    logs.push(createLog(prefix ? `${prefix}${trimmed}` : trimmed))
  }
}

async function cleanupElevatedChild({
  taskkillImpl,
  taskkillPath,
  childPid,
}) {
  if (!Number.isFinite(childPid) || childPid <= 0) {
    return []
  }

  try {
    await taskkillImpl(taskkillPath, ['/PID', String(childPid), '/T', '/F'])
    return [createLog(`Best-effort cleanup terminated elevated child process tree ${childPid}.`)]
  } catch (error) {
    return [createLog(`Best-effort cleanup failed for elevated child process tree ${childPid}: ${error instanceof Error ? error.message : String(error)}`)]
  }
}

async function createStructuredFailureResult({
  refusalReason,
  error,
  plan,
  metadata,
  readFileImpl,
  taskkillImpl,
  taskkillPath,
  cleanupChild = false,
}) {
  const result = {
    ...createFatalResult(error),
    refusal_reason: refusalReason,
    ...buildElevatedVerifyPaths(plan, metadata),
  }

  const logs = [...(result.logs ?? [])]
  const launcherLogPayload = await readFileIfPresent(readFileImpl, plan.launcherLogPathLocal)
  if (launcherLogPayload !== null) {
    appendTextLogs(logs, launcherLogPayload, 'launcher: ')
  }

  if (cleanupChild) {
    logs.push(...await cleanupElevatedChild({
      taskkillImpl,
      taskkillPath,
      childPid: result.elevated_child_pid,
    }))
  }

  return {
    ...result,
    logs,
  }
}

function buildDiagnosticText(result = {}) {
  const lines = [
    `outcome: ${result.outcome ?? 'unknown'}`,
  ]

  if (result.refusal_reason) {
    lines.push(`refusal_reason: ${result.refusal_reason}`)
  }
  if (result.runtime_topology) {
    lines.push(`runtime_topology: ${result.runtime_topology}`)
  }
  if (result.runtime_privilege) {
    lines.push(`runtime_privilege: ${result.runtime_privilege}`)
  }
  if (result.target_endpoint) {
    lines.push(`target_endpoint: ${result.target_endpoint}`)
  }
  if (result.capture_id) {
    lines.push(`capture_id: ${result.capture_id}`)
  }
  if (typeof result.request_count === 'number') {
    lines.push(`request_count: ${result.request_count}`)
  }

  for (const entry of result.logs ?? []) {
    const message = String(entry?.message ?? '').trim()
    if (message) {
      lines.push(`log: ${message}`)
    }
  }

  return `${lines.join('\n')}\n`
}

function buildRunnerSource({
  platform,
  smokeScriptPath,
  resultPath,
  diagPath,
  runSmokeOptions = {},
  runId,
}) {
  const smokeScriptUrl = platform === 'win32'
    ? `file://${encodeURI(`/${String(smokeScriptPath).replace(/\\/g, '/')}`)}`
    : pathToFileURL(smokeScriptPath).href

  return `import { writeFile } from 'node:fs/promises'

const { runNetworkLocalSmoke } = await import(${JSON.stringify(smokeScriptUrl)})
const runSmokeOptions = ${JSON.stringify(runSmokeOptions)}
const runId = ${JSON.stringify(runId)}

function createFatalResult(error) {
  return {
    outcome: 'start_failed',
    refusal_reason: 'elevated_wrapper_failed',
    logs: [
      {
        message: error instanceof Error ? error.message : String(error),
      },
    ],
  }
}

function buildDiagnosticText(result = {}) {
  const lines = [
    \`wrapper_run_id: \${result.wrapper_run_id ?? 'unknown'}\`,
    \`outcome: \${result.outcome ?? 'unknown'}\`,
  ]

  if (result.refusal_reason) {
    lines.push(\`refusal_reason: \${result.refusal_reason}\`)
  }
  if (result.runtime_topology) {
    lines.push(\`runtime_topology: \${result.runtime_topology}\`)
  }
  if (result.runtime_privilege) {
    lines.push(\`runtime_privilege: \${result.runtime_privilege}\`)
  }
  if (result.target_endpoint) {
    lines.push(\`target_endpoint: \${result.target_endpoint}\`)
  }
  if (result.capture_id) {
    lines.push(\`capture_id: \${result.capture_id}\`)
  }
  if (typeof result.request_count === 'number') {
    lines.push(\`request_count: \${result.request_count}\`)
  }

  for (const entry of result.logs ?? []) {
    const message = String(entry?.message ?? '').trim()
    if (message) {
      lines.push(\`log: \${message}\`)
    }
  }

  return \`\${lines.join('\\\\n')}\\\\n\`
}

async function persistResult(result) {
  const wrappedResult = {
    ...result,
    wrapper_run_id: runId,
  }
  await writeFile(${JSON.stringify(resultPath)}, \`\${JSON.stringify(wrappedResult, null, 2)}\\n\`, 'utf8')
  const diagnosticText = buildDiagnosticText(wrappedResult)
  await writeFile(${JSON.stringify(diagPath)}, diagnosticText, 'utf8')
  process.stdout.write(diagnosticText)
}

try {
  const result = await runNetworkLocalSmoke(runSmokeOptions)
  await persistResult(result)
  process.exitCode = result.outcome === 'observed' ? 0 : 1
} catch (error) {
  const fatalResult = createFatalResult(error)
  await persistResult(fatalResult)
  process.exitCode = 1
}
`
}

function buildWindowsChildCommand({
  nodeExecutable,
  runnerPathWindows,
  resultPathWindows,
  diagPathWindows,
}) {
  return `
$ErrorActionPreference = "Stop"

$nodeExecutable = ${psStringLiteral(nodeExecutable)}
$runnerPath = ${psStringLiteral(runnerPathWindows)}
$resultPath = ${psStringLiteral(resultPathWindows)}
$diagPath = ${psStringLiteral(diagPathWindows)}

try {
    Remove-Item -LiteralPath $resultPath, $diagPath -Force -ErrorAction SilentlyContinue
    & $nodeExecutable $runnerPath
    exit $LASTEXITCODE
}
catch {
    Set-Content -LiteralPath $diagPath -Value $_.Exception.Message -Encoding UTF8
    exit 1
}
`
}

function buildWslChildCommand({
  distroName,
  repoWorkdir,
  runnerPathLocal,
  resultPathWindows,
  diagPathWindows,
  launcherLogPathWindows,
}) {
  return `
$ErrorActionPreference = "Stop"

$distroName = ${psStringLiteral(distroName)}
$repoWorkdir = ${psStringLiteral(repoWorkdir)}
$runnerPath = ${psStringLiteral(runnerPathLocal)}
$resultPath = ${psStringLiteral(resultPathWindows)}
$diagPath = ${psStringLiteral(diagPathWindows)}
$launcherLogPath = ${psStringLiteral(launcherLogPathWindows)}

try {
    Remove-Item -LiteralPath $resultPath, $diagPath, $launcherLogPath -Force -ErrorAction SilentlyContinue
    Set-Content -LiteralPath $launcherLogPath -Value "Launching elevated WSL network-local runner." -Encoding UTF8
    & wsl.exe -d $distroName --cd $repoWorkdir node $runnerPath *>> $launcherLogPath
    exit $LASTEXITCODE
}
catch {
    Add-Content -LiteralPath $launcherLogPath -Value $_.Exception.Message -Encoding UTF8
    exit 1
}
`
}

function buildParentCommand({
  childPathWindows,
  resultPathWindows,
  diagPathWindows,
}) {
  return `
$ErrorActionPreference = "Stop"

function Test-OpenReverseIsElevated {
    $principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

$childPath = ${psStringLiteral(childPathWindows)}
$resultPath = ${psStringLiteral(resultPathWindows)}
$diagPath = ${psStringLiteral(diagPathWindows)}
$childArgs = @(
    "-NoLogo",
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    $childPath
)

if (Test-OpenReverseIsElevated) {
    $process = Start-Process -FilePath "powershell.exe" -PassThru -ArgumentList $childArgs
}
else {
    $process = Start-Process -FilePath "powershell.exe" -Verb RunAs -PassThru -ArgumentList $childArgs
}

Write-Output "RESULT_JSON_PATH=$resultPath"
Write-Output "RESULT_DIAG_PATH=$diagPath"
Write-Output "RESULT_CHILD_PID=$($process.Id)"
Write-Output "RESULT_EXIT_CODE=0"
exit 0
`
}

function resolveExecutionPlan(options = {}) {
  const platform = options.platform ?? process.platform
  const release = options.release ?? os.release()
  const isWsl = (options.isWslEnvironment ?? isWslEnvironment)({ platform, release })
  const isWindows = platform === 'win32'

  if (!isWsl && !isWindows) {
    throw new Error(`network_local_elevated_unsupported:${platform}`)
  }

  const basename = isWsl ? WSL_ADMIN_BASENAME : WINDOWS_ADMIN_BASENAME
  const windowsArtifactRoot = options.windowsArtifactRoot ?? DEFAULT_WINDOWS_ARTIFACT_ROOT
  const localArtifactRoot = options.localArtifactRoot
    ?? (isWsl ? windowsPathToLocalPath(windowsArtifactRoot) : windowsArtifactRoot)

  if (!localArtifactRoot) {
    throw new Error(`Unable to map Windows artifact root "${windowsArtifactRoot}" into the current filesystem.`)
  }

  const smokeScriptPath = options.smokeScriptPath
    ?? fileUrlToPlatformPath(new URL('./run-network-local-smoke.mjs', import.meta.url), platform)
  const localPathApi = isWsl ? path.posix : path.win32

  const runnerPathLocal = localPathApi.join(localArtifactRoot, `${basename}-runner.mjs`)
  const childPathLocal = localPathApi.join(localArtifactRoot, `${basename}-child.ps1`)
  const parentPathLocal = localPathApi.join(localArtifactRoot, `${basename}-parent.ps1`)
  const resultPathLocal = localPathApi.join(localArtifactRoot, `${basename}.json`)
  const diagPathLocal = localPathApi.join(localArtifactRoot, `${basename}.diag.txt`)
  const launcherLogPathLocal = localPathApi.join(localArtifactRoot, `${basename}-launcher.log.txt`)

  const runnerPathWindows = isWsl ? localPathToWindowsPath(runnerPathLocal) : runnerPathLocal
  const childPathWindows = isWsl ? localPathToWindowsPath(childPathLocal) : childPathLocal
  const parentPathWindows = isWsl ? localPathToWindowsPath(parentPathLocal) : parentPathLocal
  const resultPathWindows = isWsl ? localPathToWindowsPath(resultPathLocal) : resultPathLocal
  const diagPathWindows = isWsl ? localPathToWindowsPath(diagPathLocal) : diagPathLocal
  const launcherLogPathWindows = isWsl ? localPathToWindowsPath(launcherLogPathLocal) : launcherLogPathLocal

  if (!runnerPathWindows || !childPathWindows || !parentPathWindows || !resultPathWindows || !diagPathWindows || !launcherLogPathWindows) {
    throw new Error('Unable to translate artifact paths into Windows paths.')
  }

  return {
    runId: options.runId ?? randomUUID(),
    isWsl,
    basename,
    powershellPath: options.powershellPath ?? 'powershell.exe',
    nodeExecutable: options.nodeExecutable ?? process.execPath,
    distroName: options.wslDistroName ?? process.env.WSL_DISTRO_NAME ?? 'Ubuntu',
    repoWorkdir: options.cwd ?? process.cwd(),
    smokeScriptPath,
    localArtifactRoot,
    runnerPathLocal,
    childPathLocal,
    parentPathLocal,
    resultPathLocal,
    diagPathLocal,
    launcherLogPathLocal,
    windowsArtifactRoot,
    runnerPathWindows,
    childPathWindows,
    parentPathWindows,
    resultPathWindows,
    diagPathWindows,
    launcherLogPathWindows,
  }
}

export async function runNetworkLocalElevatedVerify(options = {}) {
  const plan = resolveExecutionPlan(options)
  const mkdirImpl = options.mkdirImpl ?? mkdir
  const writeFileImpl = options.writeFileImpl ?? writeFile
  const readFileImpl = options.readFileImpl ?? readFile
  const rmImpl = options.rmImpl ?? rm
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const taskkillImpl = options.taskkillImpl ?? execFileAsync
  const taskkillPath = options.taskkillPath ?? 'taskkill.exe'
  const sleepImpl = options.sleepImpl ?? sleep
  const nowImpl = options.nowImpl ?? Date.now
  const resultTimeoutMs = options.resultTimeoutMs ?? DEFAULT_RESULT_TIMEOUT_MS
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS

  let metadata = new Map()

  try {
    await mkdirImpl(plan.localArtifactRoot, { recursive: true })
    await removeFileIfPresent(rmImpl, plan.resultPathLocal)
    await removeFileIfPresent(rmImpl, plan.diagPathLocal)
    await writeFileImpl(plan.runnerPathLocal, buildRunnerSource({
      platform: plan.isWsl ? 'linux' : 'win32',
      smokeScriptPath: plan.smokeScriptPath,
      resultPath: plan.resultPathLocal,
      diagPath: plan.diagPathLocal,
      runId: plan.runId,
      runSmokeOptions: plan.isWsl
        ? {
          smokeOptions: {
            providerOptions: {
              networkHostRuntimeOptions: {
                skipLocalElevationWrapper: true,
              },
            },
          },
        }
        : {},
    }), 'utf8')

    const childSource = plan.isWsl
      ? buildWslChildCommand({
        distroName: plan.distroName,
        repoWorkdir: plan.repoWorkdir,
        runnerPathLocal: plan.runnerPathLocal,
        resultPathWindows: plan.resultPathWindows,
        diagPathWindows: plan.diagPathWindows,
        launcherLogPathWindows: plan.launcherLogPathWindows,
      })
      : buildWindowsChildCommand({
        nodeExecutable: plan.nodeExecutable,
        runnerPathWindows: plan.runnerPathWindows,
        resultPathWindows: plan.resultPathWindows,
        diagPathWindows: plan.diagPathWindows,
      })

    await writeFileImpl(plan.childPathLocal, childSource, 'utf8')
    await writeFileImpl(plan.parentPathLocal, buildParentCommand({
      childPathWindows: plan.childPathWindows,
      resultPathWindows: plan.resultPathWindows,
      diagPathWindows: plan.diagPathWindows,
    }), 'utf8')

    const { stdout = '' } = await execFileImpl(plan.powershellPath, [
      '-NoLogo',
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      plan.parentPathWindows,
    ], {
      maxBuffer: 10 * 1024 * 1024,
    })

    metadata = parseKeyValueOutput(stdout)
    const { resultPayload } = await waitForElevatedArtifacts({
      readFileImpl,
      resultPath: plan.resultPathLocal,
      diagPath: plan.diagPathLocal,
      runId: plan.runId,
      sleepImpl,
      timeoutMs: resultTimeoutMs,
      pollIntervalMs,
      nowImpl,
    })

    const parsedResult = JSON.parse(resultPayload)

    return {
      ...Object.fromEntries(Object.entries(parsedResult).filter(([key]) => key !== 'wrapper_run_id')),
      ...buildElevatedVerifyPaths(plan, metadata),
    }
  } catch (error) {
    const timedOutWaitingForArtifacts = /Timed out waiting for elevated verify artifacts/i.test(error instanceof Error ? error.message : String(error))
    return createStructuredFailureResult({
      refusalReason: timedOutWaitingForArtifacts ? 'elevated_artifacts_timeout' : 'elevated_wrapper_failed',
      error,
      plan,
      metadata,
      readFileImpl,
      taskkillImpl,
      taskkillPath,
      cleanupChild: timedOutWaitingForArtifacts,
    })
  }
}

async function main() {
  const result = await runNetworkLocalElevatedVerify()
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.outcome === 'observed' ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
