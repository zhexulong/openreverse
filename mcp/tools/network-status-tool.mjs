import { createBaseNetworkToolJsonSchema } from '../contracts/network-mcp-schemas.mjs'
import { normalizeNetworkToolResponse, resolveNetworkToolProvider } from './network-tool-helpers.mjs'

export function createNetworkStatusTool(options = {}) {
  const provider = resolveNetworkToolProvider(options)

  return {
    name: 'network_status',
    description: 'Read the current or most recent network capture status for a session.',
    inputSchema: createBaseNetworkToolJsonSchema(),
    async execute(input) {
      return normalizeNetworkToolResponse(provider, await provider.status(input))
    },
  }
}
