export function createCheckpointEvent(input) {
  return {
    timestamp: input.timestamp ?? new Date().toISOString(),
    phase: input.phase,
    status: input.status,
    reason: input.reason,
  }
}

export function createRouteGap(input) {
  return {
    kind: input.kind,
    summary: input.summary,
    evidence_refs: input.evidence_refs ?? [],
  }
}

export function createProposedRoute(input) {
  return {
    route_id: input.route_id,
    summary: input.summary,
    required_action: input.required_action,
  }
}
