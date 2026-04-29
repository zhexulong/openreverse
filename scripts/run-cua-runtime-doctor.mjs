import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveWindowsCuaLabRuntimeReadiness } from '../mcp/providers/windows-cua-lab-runtime-bridge.mjs'
import { resolveCuaServerLaunchConfig } from './cua-launch-env.mjs'
import { isDirectExecution } from './direct-execution.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function formatRuntimePathSource(runtimePathSource) {
  if (runtimePathSource === 'explicit_repo_override') return 'explicit repo override'
  if (runtimePathSource === 'configured_managed_runtime_root') return 'configured managed runtime root'
  if (runtimePathSource === 'default_managed_runtime_root') return 'default managed runtime root'
  if (runtimePathSource === 'legacy_repo_checkout') return 'legacy repo checkout'
  return runtimePathSource ?? 'unknown'
}

function createDoctorLogs({ launchConfig, readiness }) {
  const manifest = launchConfig.runtimeDependencyManifest ?? null
  const lines = [
    `Runtime path source: ${formatRuntimePathSource(launchConfig.runtimePathSource)}`,
    `Resolved runtime repo path: ${launchConfig.runtimeRepoPath ?? '<unset>'}`,
  ]

  if (launchConfig.runtimeRepoWindowsPath) {
    lines.push(`Resolved runtime repo path (Windows): ${launchConfig.runtimeRepoWindowsPath}`)
  }

  if (launchConfig.managedRuntimeRoot) {
    lines.push(`Managed runtime root: ${launchConfig.managedRuntimeRoot}`)
  }

  if (launchConfig.managedRuntimeLocalRoot && launchConfig.managedRuntimeLocalRoot !== launchConfig.managedRuntimeRoot) {
    lines.push(`Managed runtime local root: ${launchConfig.managedRuntimeLocalRoot}`)
  }

  if (launchConfig.managedRuntimeWindowsRoot && launchConfig.managedRuntimeWindowsRoot !== launchConfig.managedRuntimeRoot) {
    lines.push(`Managed runtime Windows root: ${launchConfig.managedRuntimeWindowsRoot}`)
  }

  if (launchConfig.runtimeDependencyManifestPath) {
    lines.push(`Runtime dependency manifest: ${launchConfig.runtimeDependencyManifestPath}`)
  }

  if (manifest?.source?.pinned_revision) {
    lines.push(`Pinned revision: ${manifest.source.pinned_revision}`)
  }

  if (manifest?.source?.git_remote) {
    lines.push(`Pinned remote: ${manifest.source.git_remote}`)
  }

  lines.push(`Runner entrypoint: ${readiness.dist_main_path ?? '<unset>'}`)

  if (manifest?.layout?.broker_start_script && launchConfig.runtimeRepoPath) {
    lines.push(`Broker start script: ${launchConfig.brokerStartScriptPath}`)
  }

  if (launchConfig.brokerStartScriptWindowsPath) {
    lines.push(`Broker start script (Windows): ${launchConfig.brokerStartScriptWindowsPath}`)
  }

  if (launchConfig.brokerEndpoint) {
    lines.push(`Broker endpoint: ${launchConfig.brokerEndpoint}`)
    lines.push(`Broker health: ${readiness.broker_health}`)
    if (readiness.broker_health_status) {
      lines.push(`Broker health status: ${readiness.broker_health_status}`)
    }
    if (readiness.broker_health_error) {
      lines.push(`Broker health error: ${readiness.broker_health_error}`)
    }
  } else {
    lines.push('Broker endpoint: <missing>')
  }

  lines.push(`Runtime repo found: ${readiness.runtime_repo_found}`)
  lines.push(`Runtime build found: ${readiness.runtime_build_found}`)
  lines.push(`AI configured: ${readiness.ai_configured}`)

  if (readiness.blocking_reasons.length > 0) {
    lines.push(`Blocking reasons: ${readiness.blocking_reasons.join(', ')}`)
  }

  return lines
}

export async function runCuaRuntimeDoctor(options = {}) {
  const resolvedRepoRoot = options.repoRoot ?? repoRoot
  const env = options.env ?? process.env
  const launchConfig = await resolveCuaServerLaunchConfig({
    repoRoot: resolvedRepoRoot,
    env,
  })
  const readiness = await resolveWindowsCuaLabRuntimeReadiness({
    runtimeRepoPath: launchConfig.runtimeRepoPath,
    brokerEndpoint: launchConfig.brokerEndpoint,
    aiBaseUrl: launchConfig.ai.baseUrl,
    aiApiKey: launchConfig.ai.apiKey,
    fetchImpl: options.fetchImpl,
  })
  const manifest = launchConfig.runtimeDependencyManifest ?? null
  const ok = readiness.readiness_state === 'ready'
  const code = ok ? null : (readiness.blocking_reasons[0] ?? 'not_ready')

  return {
    ok,
    code,
    runtime_repo_path: launchConfig.runtimeRepoPath,
    runtime_repo_windows_path: launchConfig.runtimeRepoWindowsPath ?? null,
    runtime_path_source: launchConfig.runtimePathSource,
    managed_runtime_root: launchConfig.managedRuntimeRoot,
    managed_runtime_local_root: launchConfig.managedRuntimeLocalRoot ?? null,
    managed_runtime_windows_root: launchConfig.managedRuntimeWindowsRoot ?? null,
    runtime_dependency_manifest_path: launchConfig.runtimeDependencyManifestPath,
    pinned_revision: manifest?.source?.pinned_revision ?? null,
    source_git_remote: manifest?.source?.git_remote ?? null,
    broker_endpoint: launchConfig.brokerEndpoint,
    broker_start_script_path: launchConfig.brokerStartScriptPath ?? null,
    broker_start_script_windows_path: launchConfig.brokerStartScriptWindowsPath ?? null,
    runner_entrypoint_path: readiness.dist_main_path,
    runtime_repo_found: readiness.runtime_repo_found,
    runtime_build_found: readiness.runtime_build_found,
    broker_health: readiness.broker_health,
    broker_health_status: readiness.broker_health_status,
    broker_health_error: readiness.broker_health_error,
    readiness_state: readiness.readiness_state,
    blocking_reasons: readiness.blocking_reasons,
    ai_configured: readiness.ai_configured,
    ai_base_url: readiness.ai_base_url,
    summary: ok
      ? 'OpenReverse CUA runtime is ready.'
      : `OpenReverse CUA runtime is not ready: ${code}.`,
    logs: createDoctorLogs({
      launchConfig,
      readiness,
    }),
  }
}

async function main() {
  const args = process.argv.slice(2)
  const asJson = args.includes('--json')
  const report = await runCuaRuntimeDoctor()

  if (asJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    process.stdout.write('OpenReverse CUA runtime doctor\n')
    process.stdout.write(`status: ${report.ok ? 'ready' : report.code}\n`)
    for (const line of report.logs) {
      process.stdout.write(`${line}\n`)
    }
  }

  process.exitCode = report.ok ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
