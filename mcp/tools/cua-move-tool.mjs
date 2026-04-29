import { createCuaMoveToolJsonSchema } from '../contracts/cua-mcp-schemas.mjs'
import { normalizeCuaToolResponse, resolveCuaToolProvider } from './cua-tool-helpers.mjs'

export function createCuaMoveTool(options = {}) {
  const provider = resolveCuaToolProvider(options)

  return {
    name: 'cua_move',
    description: 'Move the pointer to one visual target or region through the OpenReverse CUA lane.',
    inputSchema: createCuaMoveToolJsonSchema(),
    async execute(input) {
      const response = await provider.move(input)
      return normalizeCuaToolResponse(provider, response)
    },
  }
}
