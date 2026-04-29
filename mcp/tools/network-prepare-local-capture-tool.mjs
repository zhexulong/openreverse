import { createBaseNetworkToolJsonSchema } from '../contracts/network-mcp-schemas.mjs'
import { normalizeNetworkToolResponse, resolveNetworkToolProvider } from './network-tool-helpers.mjs'

export function createNetworkPrepareLocalCaptureTool(options = {}) {
  const provider = resolveNetworkToolProvider(options)

  return {
    name: 'network_prepare_local_capture',
    description: 'Prepare the local network capture lane before network_start_local_capture. This is the explicit prewarm/readiness path for elevation-sensitive runtimes.',
    inputSchema: createBaseNetworkToolJsonSchema({
      timeoutMs: { type: 'number' },
    }),
    async execute(input) {
      return normalizeNetworkToolResponse(provider, await provider.prepareLocalCapture(input))
    },
  }
}
