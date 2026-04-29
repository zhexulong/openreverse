import { createCuaTypeToolJsonSchema } from '../contracts/cua-mcp-schemas.mjs'
import { normalizeCuaToolResponse, resolveCuaToolProvider } from './cua-tool-helpers.mjs'

export function createCuaTypeTool(options = {}) {
  const provider = resolveCuaToolProvider(options)

  return {
    name: 'cua_type',
    description: 'Type text through the OpenReverse CUA lane, optionally grounded to one visual target. Multiline text is allowed but returns a warning because newline handling is not a guaranteed submit or execute semantic.',
    inputSchema: createCuaTypeToolJsonSchema(),
    async execute(input) {
      const response = await provider.type(input)
      return normalizeCuaToolResponse(provider, response)
    },
  }
}
