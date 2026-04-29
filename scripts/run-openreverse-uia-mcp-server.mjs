import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createOpenReverseUiaMcpServer } from '../mcp/server/create-openreverse-uia-server.mjs'
import { runMcpStdioServer } from './run-mcp-stdio-server.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const server = createOpenReverseUiaMcpServer({
  artifactsRoot: path.join(repoRoot, 'artifacts'),
  uia: {
    brokerEndpoint: process.env.OPENREVERSE_WINDOWS_UIA_BROKER_ENDPOINT ?? process.env.WINDOWS_BROKER_ENDPOINT,
  },
})

await runMcpStdioServer(server)
