import { createBaseNetworkToolJsonSchema } from '../contracts/network-mcp-schemas.mjs'
import { normalizeNetworkToolResponse, resolveNetworkToolProvider } from './network-tool-helpers.mjs'

export function createNetworkExportHarTool(options = {}) {
  const provider = resolveNetworkToolProvider(options)

  return {
    name: 'network_export_har',
    description: 'Read or export the HAR artifact for one persisted network capture.',
    inputSchema: createBaseNetworkToolJsonSchema(),
    async execute(input) {
      return normalizeNetworkToolResponse(provider, await provider.exportHar(input))
    },
  }
}
