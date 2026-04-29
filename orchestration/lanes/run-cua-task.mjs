import { createWindowsCuaProvider } from '../../mcp/providers/windows-cua-provider.mjs'

function normalizeCuaResult(provider, response) {
  return {
    providerKind: provider.providerKind ?? 'windows-cua-lab',
    success: response?.success === true,
    refusalReason: response?.refusal_reason,
    result: response?.result ?? null,
    review: response?.review ?? null,
    logs: response?.logs ?? [],
  }
}

export async function runCuaTask(input = {}) {
  const provider = input.provider
    ?? input.cuaProvider
    ?? createWindowsCuaProvider({
      ...(input.cua ?? {}),
      artifactsRoot: input.artifactsRoot ?? input.cua?.artifactsRoot,
      brokerEndpoint: input.brokerEndpoint ?? input.cua?.brokerEndpoint,
      fetchImpl: input.fetchImpl ?? input.cua?.fetchImpl,
    })

  const response = await provider.runTask(input)
  return normalizeCuaResult(provider, response)
}
