import { networkCaptureScopeJsonSchema } from '../contracts/network-mcp-schemas.mjs'
import { normalizeNetworkToolResponse, resolveNetworkToolProvider } from './network-tool-helpers.mjs'

const inputSchema = {
  type: 'object',
  properties: {
    sessionId: { type: 'string' },
    scope: networkCaptureScopeJsonSchema,
    timeoutMs: { type: 'number' },
    acceptedIngressFamilies: {
      type: 'array',
      items: { type: 'string' },
    },
    preferredIngressFamily: { type: 'string' },
    externalManagedProviderHints: { type: 'object' },
  },
}

export function createNetworkPreflightTool(options = {}) {
  const provider = resolveNetworkToolProvider(options)

  return {
    name: 'network_preflight',
    description: 'Read the live readiness and health verdict for one network capture lane without triggering prepare, UAC, or capture startup.',
    inputSchema,
    async execute(input) {
      return normalizeNetworkToolResponse(provider, await provider.preflight(input))
    },
  }
}
