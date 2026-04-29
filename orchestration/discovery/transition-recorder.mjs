function createTransitionId() {
  return `tr-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
}

export function recordTransition(input) {
  const transitionId = input.transition_id ?? createTransitionId()
  const revisitedState = input.revisited_state ?? input.from_state_hash === input.to_state_hash
  const details = {
    transition_id: transitionId,
    from_state_hash: input.from_state_hash,
    to_state_hash: input.to_state_hash,
    action_ref: input.action_ref,
    action_origin: input.action_origin,
    execution_provider: input.execution_provider,
    verification_outcome: input.verification_outcome,
    route_diagnostics: input.route_diagnostics ?? [],
    evidence_refs: input.evidence_refs ?? [],
    revisited_state: revisitedState,
    notes: input.notes ?? [],
  }

  const summary = `${input.from_state_hash} -> ${input.to_state_hash} via ${input.action_origin}:${input.action_ref}`
  return {
    transition: {
      id: transitionId,
      kind: 'state-transition',
      summary,
      details,
    },
    evidence: {
      id: transitionId,
      kind: 'state-transition',
      summary,
      details,
    },
  }
}
