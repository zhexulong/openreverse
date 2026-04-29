import { createWindowsUiaProvider } from '../providers/windows-uia-provider.mjs'

export function normalizeUiaToolResponse(provider, response) {
  return {
    providerKind: provider.providerKind ?? 'windows-uia',
    success: response?.success === true,
    refusalReason: response?.refusal_reason,
    result: response?.result ?? null,
    review: response?.review ?? null,
    logs: response?.logs ?? [],
  }
}

export function resolveToolProvider(options = {}) {
  return options.provider ?? createWindowsUiaProvider(options)
}
