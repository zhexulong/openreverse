import { normalizeCuaToolResponse, resolveCuaToolProvider } from './cua-tool-helpers.mjs'

export function createCuaGetLastReportTool(options = {}) {
  const provider = resolveCuaToolProvider(options)

  return {
    name: 'cua_get_last_report',
    description: 'Read the latest persisted normalized CUA report for a session.',
    inputSchema: {
      type: 'object',
      required: ['sessionId'],
      properties: {
        sessionId: { type: 'string' },
      },
    },
    async execute(input) {
      const response = await provider.getLastReport(input)
      return normalizeCuaToolResponse(provider, response)
    },
  }
}
