import { createBaseNetworkToolJsonSchema } from '../contracts/network-mcp-schemas.mjs'
import { normalizeNetworkToolResponse, resolveNetworkToolProvider } from './network-tool-helpers.mjs'

export function createNetworkGetRequestTool(options = {}) {
  const provider = resolveNetworkToolProvider(options)

  return {
    name: 'network_get_request',
    description: 'Read one network request and response detail for a capture. Explicit captureId may read active capture state.',
    inputSchema: createBaseNetworkToolJsonSchema({}, ['captureId', 'requestId']),
    async execute(input) {
      return normalizeNetworkToolResponse(provider, await provider.getRequest(input))
    },
  }
}
