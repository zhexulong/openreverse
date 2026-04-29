export const discoveryReadinessReasonCodes = Object.freeze([
  'startup_stage_timeout',
  'host_refused',
  'target_not_found',
  'target_not_foreground',
  'transport_error',
  'empty_tree',
  'weak_uia',
])

function normalizeMessage(reason) {
  return typeof reason === 'string' && reason.trim().length > 0
    ? reason.trim()
    : null
}

export function createDiscoveryReadinessClassification({
  probe_outcome,
  reason_code = null,
  refusal_reason = null,
  evidence_strength = 'classified',
} = {}) {
  return {
    probe_outcome,
    reason_code,
    refusal_reason,
    evidence_strength,
  }
}

export function classifyDiscoveryReadinessReason(reason, { fallback = 'transport_error' } = {}) {
  const refusalReason = normalizeMessage(reason)
  if (!refusalReason) {
    return createDiscoveryReadinessClassification({
      probe_outcome: fallback,
      reason_code: fallback,
      refusal_reason: null,
      evidence_strength: 'inferred_from_absence',
    })
  }

  const normalized = refusalReason.toLowerCase()

  if (
    normalized.includes('target_app_not_found')
    || normalized.includes('target_window_not_resolved')
    || normalized.includes('not_found')
    || normalized.includes('not found')
  ) {
    return createDiscoveryReadinessClassification({
      probe_outcome: 'target_not_found',
      reason_code: 'target_not_found',
      refusal_reason: refusalReason,
      evidence_strength: 'classified_from_message',
    })
  }

  if (
    normalized.includes('target_app_not_foreground')
    || normalized.includes('not_foreground')
    || normalized.includes('not foreground')
    || normalized.includes('foreground')
  ) {
    return createDiscoveryReadinessClassification({
      probe_outcome: 'target_not_foreground',
      reason_code: 'target_not_foreground',
      refusal_reason: refusalReason,
      evidence_strength: 'classified_from_message',
    })
  }

  if (
    normalized.includes('transport')
    || normalized.includes('unreachable')
    || normalized.includes('timeout')
    || normalized.includes('econn')
    || normalized.includes('socket')
    || normalized.includes('network')
    || normalized.includes('connection reset')
  ) {
    return createDiscoveryReadinessClassification({
      probe_outcome: 'transport_error',
      reason_code: 'transport_error',
      refusal_reason: refusalReason,
      evidence_strength: 'classified_from_message',
    })
  }

  if (
    normalized.includes('refus')
    || normalized.includes('not allowed')
    || normalized.includes('not permitted')
    || normalized.includes('forbidden')
    || normalized.includes('denied')
    || normalized.includes('disallow')
    || normalized.includes('policy')
  ) {
    return createDiscoveryReadinessClassification({
      probe_outcome: 'host_refused',
      reason_code: 'host_refused',
      refusal_reason: refusalReason,
      evidence_strength: 'classified_from_message',
    })
  }

  if (normalized.includes('empty_tree') || normalized.includes('empty tree')) {
    return createDiscoveryReadinessClassification({
      probe_outcome: 'empty_tree',
      reason_code: 'empty_tree',
      refusal_reason: refusalReason,
      evidence_strength: 'classified_from_message',
    })
  }

  if (normalized.includes('weak_uia') || normalized.includes('weak uia')) {
    return createDiscoveryReadinessClassification({
      probe_outcome: 'weak_uia',
      reason_code: 'weak_uia',
      refusal_reason: refusalReason,
      evidence_strength: 'classified_from_message',
    })
  }

  return createDiscoveryReadinessClassification({
    probe_outcome: fallback,
    reason_code: fallback,
    refusal_reason: refusalReason,
    evidence_strength: 'classified_from_message',
  })
}

export function classifyDiscoveryUiaEnumeration({ nodes = [], refusal_reason = null } = {}) {
  if (refusal_reason) {
    return classifyDiscoveryReadinessReason(refusal_reason, { fallback: 'transport_error' })
  }

  return createDiscoveryReadinessClassification({
    probe_outcome: Array.isArray(nodes) && nodes.length > 0 ? 'success' : 'empty_tree',
    reason_code: Array.isArray(nodes) && nodes.length > 0 ? null : 'empty_tree',
    refusal_reason: null,
    evidence_strength: 'direct_observation',
  })
}

export function classifyStartupFailureReason(error, { fallback = 'startup_observation_failed' } = {}) {
  if (error?.code === 'startup_stage_timeout') {
    return {
      probe_outcome: 'startup_stage_timeout',
      reason_code: 'startup_stage_timeout',
      refusal_reason: normalizeMessage(error.message),
      evidence_strength: 'stage_timeout',
    }
  }
  const message = error instanceof Error ? error.message : String(error)
  const classified = classifyDiscoveryReadinessReason(message, { fallback })
  return {
    ...classified,
    refusal_reason: normalizeMessage(message),
  }
}
