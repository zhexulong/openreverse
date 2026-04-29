import { normalizeNetworkToolResponse, resolveNetworkToolProvider } from './network-tool-helpers.mjs'
import { createBaseNetworkToolJsonSchema, networkCaptureScopeJsonSchema } from '../contracts/network-mcp-schemas.mjs'

function withCaptureLane(input = {}, captureLane) {
  return {
    ...input,
    scope: {
      ...(input.scope ?? {}),
      captureLane,
    },
  }
}

export function createForcedLaneNetworkStartTool({ name, description, captureLane, options = {} }) {
  const provider = resolveNetworkToolProvider(options)

  return {
    name,
    description,
    inputSchema: createBaseNetworkToolJsonSchema({
      scope: networkCaptureScopeJsonSchema,
      timeoutMs: { type: 'number' },
    }),
    async execute(input) {
      return normalizeNetworkToolResponse(provider, await provider.startCapture(withCaptureLane(input, captureLane)))
    },
  }
}
