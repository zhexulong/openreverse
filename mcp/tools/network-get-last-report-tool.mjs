import { createBaseNetworkToolJsonSchema } from '../contracts/network-mcp-schemas.mjs'
import { normalizeNetworkToolResponse, resolveNetworkToolProvider } from './network-tool-helpers.mjs'

export function createNetworkGetLastReportTool(options = {}) {
  const provider = resolveNetworkToolProvider(options)

  return {
    name: 'network_get_last_report',
    description: 'Read the latest persisted normalized network capture report for a session.',
    inputSchema: createBaseNetworkToolJsonSchema(),
    async execute(input) {
      return normalizeNetworkToolResponse(provider, await provider.getLastReport(input))
    },
  }
}
