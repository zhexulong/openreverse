import { inspectMitmproxyRuntime, isWslEnvironment } from '../mcp/providers/mitmproxy-runtime.mjs'
import { discoverWslNetworkingMode } from '../mcp/providers/openreverse-network-host-runtime.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import { inspectWindowsMitmdumpRuntime } from './run-network-runtime-verify.mjs'
import { inspectWindowsElevation } from './run-network-local-smoke.mjs'

function hasProxyEnvironment(env = {}) {
  return Boolean(
    env.HTTP_PROXY
    || env.HTTPS_PROXY
    || env.ALL_PROXY
    || env.http_proxy
    || env.https_proxy
    || env.all_proxy
  )
}

function createRuntimeMetadata({ isWsl }) {
  return {
    runtime_topology: isWsl ? 'wsl_to_windows' : 'windows_hosted',
    runtime_privilege: 'user_mode',
    diagnostics: {
      capture_mode: 'proxy',
      worker_host: 'windows',
      host_constraints: isWsl ? ['wsl_local_unsupported'] : [],
      privilege_evidence: [],
    },
  }
}

async function createDoctorHostNotes(options = {}) {
  if (!isWslEnvironment(options)) {
    return []
  }

  const logs = [
    'Host note: WSL detected. In windows_hosted topology, the Linux/WSL local lane remains unsupported. In wsl_to_windows topology, captureLane=proxy|local is evaluated relative to the Windows capture worker instead of the WSL host.',
  ]

  const detectNetworkingMode = options.discoverWslNetworkingMode ?? discoverWslNetworkingMode
  const networkingMode = await detectNetworkingMode(options)
  if (networkingMode === 'mirrored') {
    logs.push('WSL note: mirrored networking detected. For wsl_to_windows, OpenReverse expects the Windows network worker to be reachable via localhost (127.0.0.1); Windows host IP fallbacks are diagnostic-only.')
  }

  const env = options.env ?? process.env
  if (hasProxyEnvironment(env)) {
    logs.push("WSL note: HTTP proxy environment detected. Manual localhost checks should bypass proxies, for example `curl --noproxy '*' http://127.0.0.1:<port>/health`.")
  }

  const inspectWindowsRuntime = options.inspectWindowsMitmdumpRuntime ?? inspectWindowsMitmdumpRuntime
  const windowsRuntime = await inspectWindowsRuntime(options)
  if (!windowsRuntime.ok) {
    logs.push(`WSL note: wsl_to_windows also needs Windows mitmdump. ${windowsRuntime.summary}`)
    return logs
  }

  const elevation = await (options.inspectWindowsElevation ?? inspectWindowsElevation)(options)
  if (elevation?.elevated === false) {
    logs.push(...(elevation.logs ?? []))
  }

  return logs
}

export async function runNetworkRuntimeDoctor(options = {}) {
  const inspectRuntime = options.inspectMitmproxyRuntime ?? inspectMitmproxyRuntime
  const runtime = await inspectRuntime(options)
  const isWsl = isWslEnvironment(options)
  const hostNotes = await createDoctorHostNotes(options)
  const logs = [
    ...(runtime.logs ?? []),
    ...hostNotes,
  ]

  return {
    ok: runtime.ok,
    code: runtime.code,
    ...createRuntimeMetadata({ isWsl }),
    executable: runtime.executable,
    version: runtime.version,
    summary: runtime.summary,
    installPlan: runtime.installPlan,
    logs,
  }
}

async function main() {
  const args = process.argv.slice(2)
  const asJson = args.includes('--json')
  const report = await runNetworkRuntimeDoctor()

  if (asJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    process.stdout.write('OpenReverse network runtime doctor\n')
    process.stdout.write(`status: ${report.ok ? 'ready' : report.code}\n`)
    if (report.version) {
      process.stdout.write(`version: ${report.version}\n`)
    }
    for (const line of report.logs) {
      process.stdout.write(`${line}\n`)
    }
  }

  process.exitCode = report.ok ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
