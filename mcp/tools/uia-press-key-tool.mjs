import { createBaseToolJsonSchema, expectedPostconditionTemplateJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaPressKeyTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_press_key',
    description: 'Send a bounded UIA keyboard shortcut to the target window.',
    inputSchema: createBaseToolJsonSchema({
      keys: {
        type: 'array',
        items: { type: 'string' },
      },
      expectedPostcondition: { type: 'string' },
      expectedPostconditionTemplate: expectedPostconditionTemplateJsonSchema,
    }, ['keys']),
    async execute(input) {
      const response = await provider.pressKey({
        sessionId: input.sessionId,
        processName: input.processName,
        windowTitle: input.windowTitle,
        targetWindow: input.targetWindow,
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
