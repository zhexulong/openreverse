import { createWindowsCuaProvider } from '../providers/windows-cua-provider.mjs'

export function normalizeCuaToolResponse(provider, response) {
  return {
    providerKind: provider.providerKind ?? 'windows-cua-lab',
    success: response?.success === true,
    refusalReason: response?.refusal_reason,
    result: response?.result ?? null,
    review: response?.review ?? null,
    logs: response?.logs ?? [],
  }
}

export function resolveCuaToolProvider(options = {}) {
  return options.provider ?? createWindowsCuaProvider(options)
}
