import { createBaseToolJsonSchema, uiaSelectorJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaWaitForWindowTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_wait_for_window',
    description: 'Wait for a grounded UIA modal or root window context to become available.',
    inputSchema: createBaseToolJsonSchema({
      selector: uiaSelectorJsonSchema,
    }, ['selector']),
    async execute(input) {
      const response = await provider.waitForWindow({
        sessionId: input.sessionId,
        processName: input.processName,
        windowTitle: input.windowTitle,
        targetWindow: input.targetWindow,
        selector: input.selector,
        riskClass: input.riskClass,
        endpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        fetchImpl: options.fetchImpl,
      })

      return normalizeUiaToolResponse(provider, response)
    },
  }
}
