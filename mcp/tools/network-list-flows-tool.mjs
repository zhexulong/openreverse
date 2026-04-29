import { createBaseNetworkToolJsonSchema } from '../contracts/network-mcp-schemas.mjs'
import { normalizeNetworkToolResponse, resolveNetworkToolProvider } from './network-tool-helpers.mjs'

export function createNetworkListFlowsTool(options = {}) {
  const provider = resolveNetworkToolProvider(options)

  return {
    name: 'network_list_flows',
    description: 'List network flows for one capture with bounded filtering. Omission-path reads use the latest persisted capture; explicit captureId may read active capture state.',
    inputSchema: createBaseNetworkToolJsonSchema({
      hostContains: { type: 'string' },
      protocol: { type: 'string' },
      direction: { type: 'string' },
      limit: { type: 'integer', minimum: 1 },
    }),
    async execute(input) {
      return normalizeNetworkToolResponse(provider, await provider.listFlows(input))
    },
  }
}
