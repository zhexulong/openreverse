import { createBaseNetworkToolJsonSchema } from '../contracts/network-mcp-schemas.mjs'
import { normalizeNetworkToolResponse, resolveNetworkToolProvider } from './network-tool-helpers.mjs'

export function createNetworkStopCaptureTool(options = {}) {
  const provider = resolveNetworkToolProvider(options)

  return {
    name: 'network_stop_capture',
    description: 'Stop one active session-scoped network capture and flush persisted artifacts.',
    inputSchema: createBaseNetworkToolJsonSchema(),
    async execute(input) {
      return normalizeNetworkToolResponse(provider, await provider.stopCapture(input))
    },
  }
}
