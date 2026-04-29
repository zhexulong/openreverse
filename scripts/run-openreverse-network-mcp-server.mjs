import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createOpenReverseNetworkMcpServer } from '../mcp/server/create-openreverse-network-server.mjs'
import { isWslEnvironment } from '../mcp/providers/mitmproxy-runtime.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import { runMcpStdioServer } from './run-mcp-stdio-server.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export function resolveNetworkMcpServerOptions(options = {}) {
  const env = options.env ?? process.env
  const resolvedRepoRoot = options.repoRoot ?? repoRoot
  const runtimeTopology = env.OPENREVERSE_NETWORK_RUNTIME_TOPOLOGY
    ?? (isWslEnvironment({
      platform: options.platform,
      release: options.release,
    })
      ? 'wsl_to_windows'
      : 'windows_hosted')

  return {
    artifactsRoot: path.join(resolvedRepoRoot, 'artifacts'),
    runtimeTopology,
  }
}

export async function main(options = {}) {
  const server = createOpenReverseNetworkMcpServer(resolveNetworkMcpServerOptions(options))
  await runMcpStdioServer(server)
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
