import { createBaseToolJsonSchema, expectedPostconditionTemplateJsonSchema, uiaSelectorJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaActivateTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_activate',
    description: 'Activate a grounded UIA control using either invoke or an explicit activation hotkey.',
    inputSchema: createBaseToolJsonSchema({
      selector: uiaSelectorJsonSchema,
      keys: {
        type: 'array',
        items: { type: 'string' },
      },
      expectedPostcondition: { type: 'string' },
      expectedPostconditionTemplate: expectedPostconditionTemplateJsonSchema,
    }, ['selector']),
    async execute(input) {
      const response = await provider.activate({
        sessionId: input.sessionId,
        processName: input.processName,
        windowTitle: input.windowTitle,
        targetWindow: input.targetWindow,
        selector: input.selector,
        keys: input.keys,
        expectedPostcondition: input.expectedPostcondition,
        expectedPostconditionTemplate: input.expectedPostconditionTemplate,
        riskClass: input.riskClass,
        endpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        fetchImpl: options.fetchImpl,
      })

      return normalizeUiaToolResponse(provider, response)
    },
  }
}
