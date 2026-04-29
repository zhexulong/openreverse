import { createBaseToolJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaCaptureWindowTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_capture_window',
    description: 'Capture the current target window through the UIA lane and return the raw grounded broker result.',
    inputSchema: createBaseToolJsonSchema({
      includeFocusedElement: { type: 'boolean' },
    }),
    async execute(input) {
      const response = await provider.captureWindow({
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
