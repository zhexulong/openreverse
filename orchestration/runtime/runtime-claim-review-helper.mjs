import { validateReviewAssessment } from '../../mcp/contracts/validators.mjs'

export function reviewRuntimeClaim(input) {
  const claimResult = input?.claimResult ?? input
  let review
  if (claimResult.status === 'escalate') {
    review = {
      claim_id: claimResult.claim_id,
      review_status: 'escalate',
      confidence: 0.6,
      issues: ['claim-requested-escalation'],
      evidence_refs: claimResult.evidence_refs,
      summary: 'The claim result itself requests escalation and should not be auto-approved.',
      escalation_reason: 'Operator judgment is required.',
    }
  } else if (claimResult.status === 'satisfied' && claimResult.evidence_refs.length > 0) {
    review = {
      claim_id: claimResult.claim_id,
      review_status: 'approved',
      confidence: Math.max(0.75, claimResult.confidence - 0.05),
      issues: [],
      evidence_refs: claimResult.evidence_refs,
      summary: 'The claim is grounded by the available evidence and does not appear overstated.',
    }
  } else {
    review = {
      claim_id: claimResult.claim_id,
      review_status: 'issues-found',
      confidence: 0.72,
      issues: ['insufficient-grounding-or-open-issue'],
      evidence_refs: claimResult.evidence_refs,
      summary: 'The claim is not yet strong enough to approve without caveat.',
    }
  }

  return validateReviewAssessment(review)
}
