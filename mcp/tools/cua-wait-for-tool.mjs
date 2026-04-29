import { createCuaWaitForToolJsonSchema } from '../contracts/cua-mcp-schemas.mjs'
import { normalizeCuaToolResponse, resolveCuaToolProvider } from './cua-tool-helpers.mjs'

export function createCuaWaitForTool(options = {}) {
  const provider = resolveCuaToolProvider(options)

  return {
    name: 'cua_wait_for',
    description: 'Wait for one visual condition through the OpenReverse CUA lane.',
    inputSchema: createCuaWaitForToolJsonSchema(),
    async execute(input) {
      const response = await provider.waitFor(input)
      return normalizeCuaToolResponse(provider, response)
    },
  }
}
