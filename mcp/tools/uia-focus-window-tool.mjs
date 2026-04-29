import { createBaseToolJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaFocusWindowTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_focus_window',
    description: 'Bring the target application window to the foreground through the UIA lane.',
    inputSchema: createBaseToolJsonSchema(),
    async execute(input) {
      const response = await provider.focusWindow({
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
