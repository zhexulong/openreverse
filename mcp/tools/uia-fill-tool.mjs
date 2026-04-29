import { createBaseToolJsonSchema, expectedPostconditionTemplateJsonSchema, uiaSelectorJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaFillTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_fill',
    description: 'Set the value of a grounded UIA value/edit control.',
    inputSchema: createBaseToolJsonSchema({
      selector: uiaSelectorJsonSchema,
      text: { type: 'string' },
      expectedPostcondition: { type: 'string' },
      expectedPostconditionTemplate: expectedPostconditionTemplateJsonSchema,
    }, ['selector', 'text']),
    async execute(input) {
      const response = await provider.fill({
        sessionId: input.sessionId,
        processName: input.processName,
        windowTitle: input.windowTitle,
        targetWindow: input.targetWindow,
        selector: input.selector,
        text: input.text,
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
