import { createBaseToolJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaSnapshotTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_snapshot',
    description: 'Capture a UIA snapshot combining screenshot metadata and enumerated controls for the current target window.',
    inputSchema: createBaseToolJsonSchema({
      includeFocusedElement: { type: 'boolean' },
    }),
    async execute(input) {
      const response = await provider.snapshot({
        sessionId: input.sessionId,
        processName: input.processName,
        windowTitle: input.windowTitle,
        targetWindow: input.targetWindow,
        includeFocusedElement: input.includeFocusedElement,
        endpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        fetchImpl: options.fetchImpl,
      })

      return normalizeUiaToolResponse(provider, response)
    },
  }
}
