import { createBaseNetworkToolJsonSchema } from '../contracts/network-mcp-schemas.mjs'
import { normalizeNetworkToolResponse, resolveNetworkToolProvider } from './network-tool-helpers.mjs'

export function createNetworkListRequestsTool(options = {}) {
  const provider = resolveNetworkToolProvider(options)

  return {
    name: 'network_list_requests',
    description: 'List network requests for one capture with bounded filtering. Omission-path reads use the latest persisted capture; explicit captureId may read active capture state.',
    inputSchema: createBaseNetworkToolJsonSchema({
      hostContains: { type: 'string' },
      pathContains: { type: 'string' },
      method: { type: 'string' },
      statusCode: { type: 'integer' },
      limit: { type: 'integer', minimum: 1 },
    }),
    async execute(input) {
      return normalizeNetworkToolResponse(provider, await provider.listRequests(input))
    },
  }
}
