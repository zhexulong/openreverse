import { createBaseToolJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaScreenshotTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_screenshot',
    description: 'Capture the current target window as a UIA-grounded screenshot observation.',
    inputSchema: createBaseToolJsonSchema({
      includeFocusedElement: { type: 'boolean' },
    }),
    async execute(input) {
      const response = await provider.screenshot({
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
