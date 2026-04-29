import { validateDisposition } from '../../mcp/contracts/validators.mjs'

export function finalizeRuntimeVerification({ requiredClaims, claimResults, reviewAssessments }) {
  const requiredSet = new Set(requiredClaims)
  const claimById = new Map(claimResults.map((claim) => [claim.claim_id, claim]))
  const reviewById = new Map(reviewAssessments.map((review) => [review.claim_id, review]))

  const blockers = []
  const satisfiedClaims = []
  const unsatisfiedClaims = []

  for (const claimId of requiredSet) {
    const claim = claimById.get(claimId)
    const review = reviewById.get(claimId)
    if (!claim) {
      unsatisfiedClaims.push(claimId)
      blockers.push(`missing-claim:${claimId}`)
      continue
    }
    if (claim.status === 'satisfied' && review?.review_status === 'approved') {
      satisfiedClaims.push(claimId)
    } else {
      unsatisfiedClaims.push(claimId)
      if (claim.status === 'contradicted') blockers.push(`contradicted:${claimId}`)
      if (claim.status === 'escalate' || review?.review_status === 'escalate') blockers.push(`escalate:${claimId}`)
      if (claim.status === 'insufficient-evidence') blockers.push(`insufficient:${claimId}`)
    }
  }

  let outcome = 'pass'
  if (blockers.some((item) => item.startsWith('escalate:'))) {
    outcome = 'escalate'
  } else if (blockers.some((item) => item.startsWith('contradicted:'))) {
    outcome = 'fail'
  } else if (blockers.length > 0) {
    outcome = 'inconclusive'
  }

  const summary =
    outcome === 'pass'
      ? 'All required claims were satisfied and approved.'
      : outcome === 'fail'
        ? 'One or more required claims were contradicted.'
        : outcome === 'escalate'
          ? 'Human or stronger review is required before closure.'
          : 'The session did not gather enough grounded evidence for a trustworthy pass/fail result.'

  return validateDisposition({
    outcome,
    summary,
    required_claims: [...requiredSet],
    satisfied_claims: satisfiedClaims,
    unsatisfied_claims: unsatisfiedClaims,
    blockers,
    escalation_reason: outcome === 'escalate' ? 'Required claim or review requested escalation.' : undefined,
  })
}

export function summarizeRuntimeDisposition({ disposition, claimResults, reviewAssessments }) {
  const lines = [
    '# OpenReverse Verification Summary',
    '',
    `- outcome: ${disposition.outcome}`,
    `- summary: ${disposition.summary}`,
    `- required_claims: ${disposition.required_claims.join(', ')}`,
    `- satisfied_claims: ${disposition.satisfied_claims.join(', ') || 'none'}`,
    `- unsatisfied_claims: ${disposition.unsatisfied_claims.join(', ') || 'none'}`,
    '',
    '## Claim Results',
  ]

  for (const claim of claimResults) {
    lines.push(`- ${claim.claim_id}: ${claim.status} (${claim.claim_level})`)
  }

  lines.push('', '## Review Assessments')
  for (const review of reviewAssessments) {
    lines.push(`- ${review.claim_id}: ${review.review_status}`)
  }

  return `${lines.join('\n')}\n`
}
