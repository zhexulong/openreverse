import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveCuaServerLaunchConfig } from './cua-launch-env.mjs'
import { createOpenReverseCuaMcpServer } from '../mcp/server/create-openreverse-cua-server.mjs'
import { runMcpStdioServer } from './run-mcp-stdio-server.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const launchConfig = await resolveCuaServerLaunchConfig({ repoRoot })

const server = createOpenReverseCuaMcpServer({
  cua: {
    runtimeRepoPath: launchConfig.runtimeRepoPath,
    runtimeRepoWindowsPath: launchConfig.runtimeRepoWindowsPath,
    brokerStartScriptPath: launchConfig.brokerStartScriptPath,
    brokerStartScriptWindowsPath: launchConfig.brokerStartScriptWindowsPath,
    runtimePathSource: launchConfig.runtimePathSource,
    managedRuntimeRoot: launchConfig.managedRuntimeRoot,
    managedRuntimeLocalRoot: launchConfig.managedRuntimeLocalRoot,
    managedRuntimeWindowsRoot: launchConfig.managedRuntimeWindowsRoot,
    runtimeDependencyManifestPath: launchConfig.runtimeDependencyManifestPath,
    brokerEndpoint: launchConfig.brokerEndpoint,
    ai: {
      baseUrl: launchConfig.ai.baseUrl,
      apiKey: launchConfig.ai.apiKey,
    },
  },
})

await runMcpStdioServer(server)
