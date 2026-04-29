import { createBaseToolJsonSchema, uiaActionTypeJsonSchema, uiaSelectorJsonSchema } from '../contracts/uia-mcp-schemas.mjs'
import { normalizeUiaToolResponse, resolveToolProvider } from './uia-tool-helpers.mjs'

export function createUiaExplainActionPlanTool(options = {}) {
  const provider = resolveToolProvider(options)

  return {
    name: 'uia_explain_action_plan',
    description: 'Render a deterministic dry-run explanation for one grounded UIA action.',
    inputSchema: createBaseToolJsonSchema({
      actionType: uiaActionTypeJsonSchema,
      selector: uiaSelectorJsonSchema,
      operationFamily: { type: 'string' },
      helperName: { type: 'string' },
      expectedPostcondition: { type: 'string' },
    }, ['actionType']),
    async execute(input) {
      const response = await provider.explainActionPlan({
        sessionId: input.sessionId,
        processName: input.processName,
        windowTitle: input.windowTitle,
        targetWindow: input.targetWindow,
        actionType: input.actionType,
        selector: input.selector,
        operationFamily: input.operationFamily,
        helperName: input.helperName,
        expectedPostcondition: input.expectedPostcondition,
        riskClass: input.riskClass,
        endpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        fetchImpl: options.fetchImpl,
      })

      return normalizeUiaToolResponse(provider, response)
    },
  }
}
