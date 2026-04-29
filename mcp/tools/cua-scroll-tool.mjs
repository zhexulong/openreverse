import { createCuaScrollToolJsonSchema } from '../contracts/cua-mcp-schemas.mjs'
import { normalizeCuaToolResponse, resolveCuaToolProvider } from './cua-tool-helpers.mjs'

export function createCuaScrollTool(options = {}) {
  const provider = resolveCuaToolProvider(options)

  return {
    name: 'cua_scroll',
    description: 'Scroll a bounded visual region or a snapshot-bound target window through the OpenReverse CUA lane.',
    inputSchema: createCuaScrollToolJsonSchema(),
    async execute(input) {
      const response = await provider.scroll(input)
      return normalizeCuaToolResponse(provider, response)
    },
  }
}
