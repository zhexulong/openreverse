import { createBaseToolJsonSchema, uiaSelectorJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaClickTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_click',
    description: 'Invoke a grounded UIA control such as a button, menu item, or command target.',
    inputSchema: createBaseToolJsonSchema({
      selector: uiaSelectorJsonSchema,
      expectedPostcondition: { type: 'string' },
    }, ['selector']),
    async execute(input) {
      const response = await provider.click({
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
