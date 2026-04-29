import { preHookDecisions } from './v1-closure-contracts.mjs'

export function decidePreHook({
  proposal = {},
  boundaryScope = 'in_scope',
  highImpactAction = null,
  requiresSecretRedaction = false,
  evidenceRefs = [],
} = {}) {
  const proposalRef = proposal.proposal_id ?? null
  const result = {
    decision: 'approve',
    reason_code: 'safe_to_execute',
    proposal_ref: proposalRef,
    evidence_refs: [...evidenceRefs],
  }

  if (boundaryScope === 'out_of_scope') {
    result.decision = 'block'
    result.reason_code = 'untrusted_external_surface'
  } else if (requiresSecretRedaction) {
    result.decision = 'redact'
    result.reason_code = 'secret_redaction_required'
  } else if (highImpactAction) {
    result.decision = 'confirm'
    result.reason_code = 'high_impact_action_requires_confirmation'
  }

  if (!preHookDecisions.includes(result.decision)) {
    throw new Error(`Unknown pre-hook decision: ${result.decision}`)
  }

  return result
}
