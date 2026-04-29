import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveCuaServerLaunchConfig } from './cua-launch-env.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import { createOpenReverseMcpServer } from '../mcp/server/create-openreverse-server.mjs'
import { isWslEnvironment } from '../mcp/providers/mitmproxy-runtime.mjs'
import { runMcpStdioServer } from './run-mcp-stdio-server.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export async function resolveOpenReverseMcpServerOptions(options = {}) {
  const env = options.env ?? process.env
  const resolvedRepoRoot = options.repoRoot ?? repoRoot
  const cuaLaunchConfig = await resolveCuaServerLaunchConfig({
    repoRoot: resolvedRepoRoot,
    env,
  })
  const runtimeTopology = env.OPENREVERSE_NETWORK_RUNTIME_TOPOLOGY
    ?? (isWslEnvironment({
      platform: options.platform,
      release: options.release,
    })
      ? 'wsl_to_windows'
      : 'windows_hosted')

  return {
    artifactsRoot: path.join(resolvedRepoRoot, 'artifacts'),
    uia: {
      brokerEndpoint: env.OPENREVERSE_WINDOWS_UIA_BROKER_ENDPOINT ?? cuaLaunchConfig.brokerEndpoint,
    },
    cua: {
      runtimeRepoPath: cuaLaunchConfig.runtimeRepoPath,
      runtimeRepoWindowsPath: cuaLaunchConfig.runtimeRepoWindowsPath,
      brokerStartScriptPath: cuaLaunchConfig.brokerStartScriptPath,
      brokerStartScriptWindowsPath: cuaLaunchConfig.brokerStartScriptWindowsPath,
      runtimePathSource: cuaLaunchConfig.runtimePathSource,
      managedRuntimeRoot: cuaLaunchConfig.managedRuntimeRoot,
      managedRuntimeLocalRoot: cuaLaunchConfig.managedRuntimeLocalRoot,
      managedRuntimeWindowsRoot: cuaLaunchConfig.managedRuntimeWindowsRoot,
      runtimeDependencyManifestPath: cuaLaunchConfig.runtimeDependencyManifestPath,
      brokerEndpoint: cuaLaunchConfig.brokerEndpoint,
      ai: {
        baseUrl: cuaLaunchConfig.ai.baseUrl,
        apiKey: cuaLaunchConfig.ai.apiKey,
      },
    },
    network: {
      runtimeTopology,
    },
  }
}

export async function main(options = {}) {
  const server = createOpenReverseMcpServer(await resolveOpenReverseMcpServerOptions(options))
  await runMcpStdioServer(server)
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
