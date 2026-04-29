import { createBaseCuaToolJsonSchema, cuaRegionHintJsonSchema } from '../contracts/cua-mcp-schemas.mjs'
import { normalizeCuaToolResponse, resolveCuaToolProvider } from './cua-tool-helpers.mjs'

export function createCuaSnapshotTool(options = {}) {
  const provider = resolveCuaToolProvider(options)

  return {
    name: 'cua_snapshot',
    description: 'Capture one CUA observation snapshot for the current target window.',
    inputSchema: createBaseCuaToolJsonSchema({
      regionHint: cuaRegionHintJsonSchema,
      timeoutMs: { type: 'number' },
    }),
    async execute(input) {
      const response = await provider.snapshot(input)
      return normalizeCuaToolResponse(provider, response)
    },
  }
}
