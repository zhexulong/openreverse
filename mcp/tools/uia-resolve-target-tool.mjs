import { createBaseToolJsonSchema, uiaSelectorJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaResolveTargetTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_resolve_target',
    description: 'Resolve one grounded UIA target selector against the current accessibility tree.',
    inputSchema: createBaseToolJsonSchema({
      selector: uiaSelectorJsonSchema,
      visualHint: { type: 'string' },
    }, ['selector']),
    async execute(input) {
      const response = await provider.resolveTarget({
        sessionId: input.sessionId,
        processName: input.processName,
        windowTitle: input.windowTitle,
        targetWindow: input.targetWindow,
        selector: input.selector,
        visualHint: input.visualHint,
        riskClass: input.riskClass,
        endpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        fetchImpl: options.fetchImpl,
      })

      return normalizeUiaToolResponse(provider, response)
    },
  }
}
