import { normalizeCuaToolResponse, resolveCuaToolProvider } from './cua-tool-helpers.mjs'

const inputSchema = {
  type: 'object',
  properties: {
    sessionId: { type: 'string' },
    processName: { type: 'string' },
    windowTitle: { type: 'string' },
    targetWindow: {
      type: 'object',
      properties: {
        process_name: { type: 'string' },
        title: { type: 'string' },
        pid: { type: 'string' },
        hwnd: { type: 'string' },
      },
    },
    brokerEndpoint: { type: 'string' },
  },
}

export function createCuaPreflightTool(options = {}) {
  const provider = resolveCuaToolProvider(options)

  return {
    name: 'cua_preflight',
    description: 'Read the effective OpenReverse CUA runtime readiness and contract metadata for this server instance.',
    inputSchema,
    async execute(input) {
      return normalizeCuaToolResponse(provider, await provider.preflight(input))
    },
  }
}
