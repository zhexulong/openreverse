import { validateRouteDiagnostic as parseRouteDiagnostic } from './route-diagnostic-contract.mjs'

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}

function assertString(value, field) {
  assert(typeof value === 'string', `${field} must be a string`)
}

function assertNumber(value, field) {
  assert(typeof value === 'number' && Number.isFinite(value), `${field} must be a finite number`)
}

function assertStringArray(value, field) {
  assert(Array.isArray(value), `${field} must be an array`)
  for (const item of value) {
    assert(typeof item === 'string', `${field} items must be strings`)
  }
}

function validateEvidenceEntry(value) {
  assert(isObject(value), 'evidence entry must be an object')
  assertString(value.id, 'evidence.id')
  assertString(value.kind, 'evidence.kind')
  assertString(value.summary, 'evidence.summary')
  if (value.details !== undefined) {
    assert(isObject(value.details), 'evidence.details must be an object')
  }
  if (value.kind === 'route-diagnostic') {
    parseRouteDiagnostic(value.details)
  }
  return value
}

function validateTransition(value) {
  assert(isObject(value), 'transition entry must be an object')
  assertString(value.transition_id, 'transition_id')
  assertString(value.kind, 'transition.kind')
  assertString(value.summary, 'transition.summary')
  assertStringArray(value.evidence_refs, 'transition.evidence_refs')
  return value
}

function validateOperationalSummary(value) {
  assert(isObject(value), 'operational summary must be an object')
  assertString(value.providerKind, 'providerKind')
  assertNumber(value.routeGapCount, 'routeGapCount')
  assertNumber(value.routeDiagnosticCount, 'routeDiagnosticCount')
  assertStringArray(value.routeReasonCodes, 'routeReasonCodes')
  assertNumber(value.eventCount, 'eventCount')
  assertStringArray(value.evidenceKinds, 'evidenceKinds')
  return value
}

function validateHypothesis(value) {
  assert(isObject(value), 'hypothesis entry must be an object')
  assertString(value.hypothesis_id, 'hypothesis_id')
  assertString(value.summary, 'hypothesis.summary')
  if (value.evidence_refs !== undefined) {
    assertStringArray(value.evidence_refs, 'hypothesis.evidence_refs')
  }
  return value
}

export function validateClaimResult(value) {
  assert(isObject(value), 'ClaimResult must be an object')
  assertString(value.claim_id, 'claim_id')
  assert(['satisfied', 'contradicted', 'insufficient-evidence', 'escalate'].includes(value.status), 'status is invalid')
  assert(['Observed', 'Verified', 'Inferred', 'Doc-derived', 'Unknown'].includes(value.claim_level), 'claim_level is invalid')
  assertNumber(value.confidence, 'confidence')
  assert(value.confidence >= 0 && value.confidence <= 1, 'confidence must be between 0 and 1')
  assertStringArray(value.evidence_refs, 'evidence_refs')
  assertString(value.rationale, 'rationale')
  if (value.issues !== undefined) {
    assertStringArray(value.issues, 'issues')
  }
  if (value.followup_probes !== undefined) {
    assertStringArray(value.followup_probes, 'followup_probes')
  }
  return value
}

export function validateReviewAssessment(value) {
  assert(isObject(value), 'ReviewAssessment must be an object')
  assertString(value.claim_id, 'claim_id')
  assert(['approved', 'issues-found', 'escalate'].includes(value.review_status), 'review_status is invalid')
  assertNumber(value.confidence, 'confidence')
  assert(value.confidence >= 0 && value.confidence <= 1, 'confidence must be between 0 and 1')
  assertStringArray(value.issues, 'issues')
  assertStringArray(value.evidence_refs, 'evidence_refs')
  assertString(value.summary, 'summary')
  if (value.escalation_reason !== undefined) {
    assertString(value.escalation_reason, 'escalation_reason')
  }
  return value
}

export function validateDisposition(value) {
  assert(isObject(value), 'VerificationDisposition must be an object')
  assert(['pass', 'fail', 'inconclusive', 'escalate'].includes(value.outcome), 'outcome is invalid')
  assertString(value.summary, 'summary')
  assertStringArray(value.required_claims, 'required_claims')
  assertStringArray(value.satisfied_claims, 'satisfied_claims')
  assertStringArray(value.unsatisfied_claims, 'unsatisfied_claims')
  if (value.blockers !== undefined) {
    assertStringArray(value.blockers, 'blockers')
  }
  if (value.escalation_reason !== undefined) {
    assertString(value.escalation_reason, 'escalation_reason')
  }
  return value
}

export function validateArtifactIndex(value) {
  assert(isObject(value), 'ArtifactIndex must be an object')
  assertString(value.session_id, 'session_id')
  assert(Array.isArray(value.artifacts), 'artifacts must be an array')
  for (const artifact of value.artifacts) {
    assert(isObject(artifact), 'artifact entry must be an object')
    assertString(artifact.kind, 'artifact.kind')
    assertString(artifact.path, 'artifact.path')
    if (artifact.description !== undefined) {
      assertString(artifact.description, 'artifact.description')
    }
  }
  return value
}

export function validateRouteDiagnostic(value) {
  return parseRouteDiagnostic(value)
}

export function validateBundle(value) {
  assert(isObject(value), 'VerificationBundle must be an object')
  assertString(value.session_id, 'session_id')
  assert(Array.isArray(value.claims), 'claims must be an array')
  assert(Array.isArray(value.reviews), 'reviews must be an array')
  for (const claim of value.claims) {
    validateClaimResult(claim)
  }
  for (const review of value.reviews) {
    validateReviewAssessment(review)
  }
  validateDisposition(value.disposition)
  assertStringArray(value.artifacts, 'artifacts')
  assert(isObject(value.metadata), 'metadata must be an object')
  assertString(value.metadata.timestamp, 'metadata.timestamp')
  if (value.metadata.provider_kind !== undefined) {
    assertString(value.metadata.provider_kind, 'metadata.provider_kind')
  }
  if (value.metadata.artifact_count !== undefined) {
    assertNumber(value.metadata.artifact_count, 'metadata.artifact_count')
  }
  if (value.metadata.route_diagnostic_count !== undefined) {
    assertNumber(value.metadata.route_diagnostic_count, 'metadata.route_diagnostic_count')
  }
  assert(isObject(value.layers), 'layers must be an object')
  for (const layerName of ['L0_Log', 'L1_Transitions', 'L2_WorkflowVerify', 'L3_Coverage', 'L4_Operational', 'L5_Hypothesis']) {
    assert(Array.isArray(value.layers[layerName]), `${layerName} must be an array`)
  }
  for (const entry of value.layers.L0_Log) {
    validateEvidenceEntry(entry)
  }
  for (const entry of value.layers.L1_Transitions) {
    validateTransition(entry)
  }
  for (const entry of value.layers.L4_Operational) {
    validateOperationalSummary(entry)
  }
  for (const entry of value.layers.L5_Hypothesis) {
    validateHypothesis(entry)
  }
  return value
}
