import { createBaseCuaToolJsonSchema } from '../contracts/cua-mcp-schemas.mjs'
import { normalizeCuaToolResponse, resolveCuaToolProvider } from './cua-tool-helpers.mjs'

export function createCuaPressKeyTool(options = {}) {
  const provider = resolveCuaToolProvider(options)

  return {
    name: 'cua_press_key',
    description: 'Send a bounded keyboard shortcut through the OpenReverse CUA lane.',
    inputSchema: createBaseCuaToolJsonSchema({
      snapshotRef: { type: 'string' },
      keys: {
        type: 'array',
        items: { type: 'string' },
      },
      timeoutMs: { type: 'number' },
      expectedPostcondition: { type: 'string' },
    }, ['keys']),
    async execute(input) {
      const response = await provider.pressKey(input)
      return normalizeCuaToolResponse(provider, response)
    },
  }
}
