import { createBaseToolJsonSchema, uiaSelectorJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaGetValueTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_get_value',
    description: 'Read the current value of a grounded UIA value/edit control.',
    inputSchema: createBaseToolJsonSchema({
      selector: uiaSelectorJsonSchema,
    }, ['selector']),
    async execute(input) {
      const response = await provider.getValue({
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
