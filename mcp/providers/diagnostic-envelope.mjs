import { validateRouteDiagnostic } from '../contracts/route-diagnostic-contract.mjs'

export function createDiagnosticEnvelope(input) {
  const diagnosticId = `diag-${input.sessionId}-${Date.now()}`
  const diagnostic = {
    diagnostic_id: diagnosticId,
    route_id: input.routeId ?? diagnosticId,
    category: input.category,
    primary_provider: input.primaryProvider,
    trigger_type: input.triggerType,
    reason_code: input.reasonCode ?? 'UNKNOWN',
    reason_message: input.reasonMessage ?? 'No diagnostic reason message provided.',
    outcome: input.outcome,
    timestamp: input.timestamp ?? new Date().toISOString(),
    evidence_refs: input.evidenceRefs ?? [],
  }

  if (typeof input.fallbackProvider === 'string' && input.fallbackProvider.length > 0) {
    diagnostic.fallback_provider = input.fallbackProvider
  }

  const fallbackOutcome = input.fallbackOutcome
    ?? (typeof input.fallbackProvider === 'string' && input.fallbackProvider.length > 0 ? input.outcome : null)
  if (typeof fallbackOutcome === 'string' && fallbackOutcome.length > 0) {
    diagnostic.fallback_outcome = fallbackOutcome
  }

  return validateRouteDiagnostic(diagnostic)
}
