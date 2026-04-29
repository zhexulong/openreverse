import { createCuaDragToolJsonSchema } from '../contracts/cua-mcp-schemas.mjs'
import { normalizeCuaToolResponse, resolveCuaToolProvider } from './cua-tool-helpers.mjs'

export function createCuaDragTool(options = {}) {
  const provider = resolveCuaToolProvider(options)

  return {
    name: 'cua_drag',
    description: 'Drag between visual targets through the OpenReverse CUA lane.',
    inputSchema: createCuaDragToolJsonSchema(),
    async execute(input) {
      const response = await provider.drag(input)
      return normalizeCuaToolResponse(provider, response)
    },
  }
}
