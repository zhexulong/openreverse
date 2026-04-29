import { createBaseNetworkToolJsonSchema } from '../contracts/network-mcp-schemas.mjs'
import { normalizeNetworkToolResponse, resolveNetworkToolProvider } from './network-tool-helpers.mjs'

export function createNetworkGetFlowSummaryTool(options = {}) {
  const provider = resolveNetworkToolProvider(options)

  return {
    name: 'network_get_flow_summary',
    description: 'Read the flow summary view for one network capture. Omission-path reads use the latest persisted capture; explicit captureId may read active capture state.',
    inputSchema: createBaseNetworkToolJsonSchema(),
    async execute(input) {
      return normalizeNetworkToolResponse(provider, await provider.getFlowSummary(input))
    },
  }
}
