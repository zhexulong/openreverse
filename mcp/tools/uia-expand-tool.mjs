import { createBaseToolJsonSchema, uiaSelectorJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaExpandTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_expand',
    description: 'Expand or collapse a grounded UIA expandable control.',
    inputSchema: createBaseToolJsonSchema({
      selector: uiaSelectorJsonSchema,
      expectedPostcondition: { type: 'string' },
    }, ['selector']),
    async execute(input) {
      const response = await provider.expand({
        sessionId: input.sessionId,
        processName: input.processName,
        windowTitle: input.windowTitle,
        targetWindow: input.targetWindow,
        selector: input.selector,
        expectedPostcondition: input.expectedPostcondition,
        riskClass: input.riskClass,
        endpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        fetchImpl: options.fetchImpl,
      })

      return normalizeUiaToolResponse(provider, response)
    },
  }
}
