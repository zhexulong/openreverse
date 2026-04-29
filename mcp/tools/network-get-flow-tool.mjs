import { createBaseNetworkToolJsonSchema } from '../contracts/network-mcp-schemas.mjs'
import { normalizeNetworkToolResponse, resolveNetworkToolProvider } from './network-tool-helpers.mjs'

export function createNetworkGetFlowTool(options = {}) {
  const provider = resolveNetworkToolProvider(options)

  return {
    name: 'network_get_flow',
    description: 'Read one network flow detail for a capture. This tool requires explicit captureId and flowId; explicit captureId may read active capture state.',
    inputSchema: createBaseNetworkToolJsonSchema({}, ['captureId', 'flowId']),
    async execute(input) {
      return normalizeNetworkToolResponse(provider, await provider.getFlow(input))
    },
  }
}
