import { createSnapshotBoundCuaToolJsonSchema, cuaRegionHintJsonSchema, cuaVisualTargetJsonSchema } from '../contracts/cua-mcp-schemas.mjs'
import { normalizeCuaToolResponse, resolveCuaToolProvider } from './cua-tool-helpers.mjs'

export function createCuaClickTool(options = {}) {
  const provider = resolveCuaToolProvider(options)

  return {
    name: 'cua_click',
    description: 'Click one visual target through the OpenReverse CUA lane.',
    inputSchema: createSnapshotBoundCuaToolJsonSchema({
      target: cuaVisualTargetJsonSchema,
      snapshotRef: { type: 'string' },
      visualHint: { type: 'string' },
      regionHint: cuaRegionHintJsonSchema,
      button: { type: 'string', enum: ['left', 'right', 'middle'] },
      timeoutMs: { type: 'number' },
      expectedPostcondition: { type: 'string' },
    }, ['target']),
    async execute(input) {
      const response = await provider.click(input)
      return normalizeCuaToolResponse(provider, response)
    },
  }
}
