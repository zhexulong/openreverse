import { randomUUID } from 'node:crypto'

export function createSecretIngressRecord({
  sessionId,
  turnId,
  kind,
  deliveryTarget,
  consumedByPreHookRef = null,
  evidenceRefs = [],
} = {}) {
  return {
    secret_ingress_id: `secret-${randomUUID()}`,
    session_id: sessionId,
    turn_id: turnId,
    kind,
    delivery_target: deliveryTarget,
    ingress_source: 'human_to_runtime',
    consumed_by_prehook_ref: consumedByPreHookRef,
    evidence_refs: [...evidenceRefs],
    created_at: new Date().toISOString(),
  }
}
