import { createOpenReverseNetworkProvider } from '../providers/openreverse-network-provider.mjs'

export function normalizeNetworkToolResponse(provider, response) {
  return {
    providerKind: provider.providerKind ?? 'openreverse-network',
    success: response?.success === true,
    refusalReason: response?.refusal_reason,
    result: response?.result ?? null,
    review: response?.review ?? null,
    logs: response?.logs ?? [],
  }
}

export function resolveNetworkToolProvider(options = {}) {
  return options.provider ?? createOpenReverseNetworkProvider(options)
}
