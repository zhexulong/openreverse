import { createBaseToolJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaEnumerateControlsTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_enumerate_controls',
    description: 'Enumerate the current target window accessibility tree through the UIA lane.',
    inputSchema: createBaseToolJsonSchema(),
    async execute(input) {
      const response = await provider.enumerateControls({
        sessionId: input.sessionId,
        processName: input.processName,
        windowTitle: input.windowTitle,
        targetWindow: input.targetWindow,
        endpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        fetchImpl: options.fetchImpl,
      })

      return normalizeUiaToolResponse(provider, response)
    },
  }
}
