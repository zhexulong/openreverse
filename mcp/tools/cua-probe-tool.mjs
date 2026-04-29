import { createWindowsCuaProvider } from '../providers/windows-cua-provider.mjs'
import { adaptCuaProbeToEvidence } from '../adapters/cua-trace-adapter.mjs'

export function createCuaProbeTool(options = {}) {
  const provider = createWindowsCuaProvider(options)

  return {
    name: 'run_cua_probe',
    description: 'Run one bounded Windows CUA probe and return normalized evidence references and trace summaries.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'processName', 'goalTemplate'],
      properties: {
        sessionId: { type: 'string' },
        processName: { type: 'string' },
        windowTitle: { type: 'string' },
        goalTemplate: { type: 'string' },
        stepBudget: { type: 'number' },
        outputDir: { type: 'string' },
      },
    },
    async execute(input) {
      const result = await provider.runProbe({
        sessionId: input.sessionId,
        targetWindow: {
          process_name: input.processName,
          title: input.windowTitle,
        },
        goalTemplate: input.goalTemplate,
        stepBudget: input.stepBudget,
        outputDir: input.outputDir,
      })

      const adapted = adaptCuaProbeToEvidence(result)
      return {
        providerKind: result.providerKind,
        sessionId: input.sessionId,
        refused: result.refused,
        refusalReason: result.refusal_reason,
        outputDir: result.outputDir,
        stepSummaries: result.stepSummaries,
        evidence: adapted.evidence,
        summary: adapted.summary,
      }
    },
  }
}
