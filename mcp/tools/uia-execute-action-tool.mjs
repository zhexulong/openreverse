import { createBaseToolJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaExecuteActionTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_execute_action',
    description: 'Execute one grounded UIA action against the target window.',
    inputSchema: createBaseToolJsonSchema({
      payload: {
        type: 'object',
        additionalProperties: true,
      },
    }, ['payload']),
    async execute(input) {
      const response = await provider.executeAction({
        sessionId: input.sessionId,
        processName: input.processName,
        windowTitle: input.windowTitle,
        targetWindow: input.targetWindow,
        riskClass: input.riskClass,
        payload: input.payload,
        endpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        fetchImpl: options.fetchImpl,
      })

      return normalizeUiaToolResponse(provider, response)
    },
  }
}
