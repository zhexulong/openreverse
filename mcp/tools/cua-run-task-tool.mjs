import { createBaseCuaToolJsonSchema } from '../contracts/cua-mcp-schemas.mjs'
import { runCuaTask } from '../../orchestration/lanes/run-cua-task.mjs'

export function createCuaRunTaskTool(options = {}) {
  const runCuaTaskImpl = options.runCuaTaskImpl ?? runCuaTask

  return {
    name: 'cua_run_task',
    description: 'Run one bounded fallback visual task through the OpenReverse CUA lane when the atomic tool surface is insufficient.',
    inputSchema: createBaseCuaToolJsonSchema({
      goal: { type: 'string' },
      stepBudget: { type: 'number' },
      timeoutMs: { type: 'number' },
    }, ['goal']),
    async execute(input) {
      return runCuaTaskImpl({
        ...input,
        artifactsRoot: options.artifactsRoot,
        brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        fetchImpl: options.fetchImpl,
        cua: options,
        provider: options.provider,
      })
    },
  }
}
