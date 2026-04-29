import { adaptNetworkEventsToEvidence } from '../../mcp/adapters/network-evidence-adapter.mjs'
import { createNetworkEvidenceProvider } from '../../mcp/providers/network-evidence-provider.mjs'

function requireTargetProcessName(input = {}) {
  const targetProcessName = input.processName ?? input.targetProcessName ?? null
  if (typeof targetProcessName === 'string' && targetProcessName.trim().length > 0) {
    return targetProcessName.trim()
  }
  throw new Error('captureCurrentNetworkEvidence requires processName or targetProcessName.')
}

export async function captureCurrentNetworkEvidence(input = {}) {
  const providerFactory = input.createNetworkEvidenceProviderImpl ?? createNetworkEvidenceProvider
  const provider = typeof providerFactory === 'function'
    ? providerFactory(input.network ?? {})
    : providerFactory
  const targetProcessName = requireTargetProcessName(input)

  const events = await provider.capture({
    sessionId: input.sessionId,
    targetWindow: {
      process_name: targetProcessName,
    },
  })
  const adapted = adaptNetworkEventsToEvidence(events)

  return {
    eventCount: events.length,
    evidence: adapted.evidence,
    summary: adapted.summary,
  }
}
