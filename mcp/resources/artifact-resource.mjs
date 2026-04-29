import { readSessionArtifact } from '../../evidence/readers/session-artifact-reader.mjs'

function getArtifactResourceDescriptor(input) {
  const kind = input.kind
  const sessionId = input.sessionId

  if (kind === 'bundle') {
    return {
      uri: `openreverse://session/${sessionId}/bundle`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'session-manifest') {
    return {
      uri: `openreverse://session/${sessionId}/final/session-manifest`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'disposition') {
    return {
      uri: `openreverse://session/${sessionId}/disposition`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'summary') {
    return {
      uri: `openreverse://session/${sessionId}/summary`,
      mimeType: 'text/markdown',
    }
  }

  if (kind === 'checkpoint-route-gaps') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/route-gaps`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'checkpoint-route-diagnostics') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/route-diagnostics`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'session-state') {
    return {
      uri: `openreverse://session/${sessionId}/runtime/session-state`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'run-contract') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/run-contract`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'pack-contract-snapshot') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/pack-contract.snapshot`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'verification-surface-catalog-snapshot') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/verification-surface-catalog.snapshot`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'workflow-family-contract-snapshot') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/workflow-family-contract.snapshot`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'knowledge-snapshot') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/knowledge-snapshot`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'preflight') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/preflight`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'prehook-decisions') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/prehook-decisions`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'secret-ingress') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/secret-ingress`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'state-registry') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/state-registry`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'transition-ledger') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/transition-ledger`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'verification-ledger') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/verification-ledger`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'discovery-finding-ledger') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/discovery-finding-ledger`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'capability-coverage') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/capability-coverage`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'session-discovery-model') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/session-discovery-model`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'current-runtime-observation') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/current-runtime-observation`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'current-phase') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/current-phase`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'current-turn-context') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/current-turn-context`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'current-turn-packet') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/current-turn-packet`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'current-session-packet') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/current-session-packet`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'current-verification-view') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/current-verification-view`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'current-discovery-findings-view') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/current-discovery-findings-view`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'current-coverage-view') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/current-coverage-view`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'read-before-act-snapshot') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/read-before-act-snapshot`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'proxy-ingress-status') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/proxy-ingress-status`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'network-ingress-state') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/network-ingress-state`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'ingress-provider-probe') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/ingress-provider-probe`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'bounded-overlay-graph-snapshot') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/bounded-overlay-graph-snapshot`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'state-families') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/state-families`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'transition-motifs') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/transition-motifs`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'workflow-skeleton') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/workflow-skeleton`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'protocol-clusters') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/protocol-clusters`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'hypothesis-set') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/hypothesis-set`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'contradiction-set') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/contradiction-set`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'open-question-set') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/open-question-set`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'current-graph-delta-view') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/current-graph-delta-view`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'checkpoint-discovery-summary') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/discovery-summary`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'checkpoint-discovery-registry') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/discovery-state-registry`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'checkpoint-discovery-frontier') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/discovery-frontier`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'checkpoint-discovery-transitions') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/discovery-transitions`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'turn-index') {
    return {
      uri: `openreverse://session/${sessionId}/turns`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'turn-manifest') {
    return {
      uri: `openreverse://session/${sessionId}/turns/${input.turnId}/manifest`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'turn-observation') {
    return {
      uri: `openreverse://session/${sessionId}/turns/${input.turnId}/observation`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'turn-proposal') {
    return {
      uri: `openreverse://session/${sessionId}/turns/${input.turnId}/proposal`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'turn-prehook') {
    return {
      uri: `openreverse://session/${sessionId}/turns/${input.turnId}/prehook`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'turn-execution') {
    return {
      uri: `openreverse://session/${sessionId}/turns/${input.turnId}/execution`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'turn-refusal') {
    return {
      uri: `openreverse://session/${sessionId}/turns/${input.turnId}/refusal`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'turn-verification') {
    return {
      uri: `openreverse://session/${sessionId}/turns/${input.turnId}/verification`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'turn-findings') {
    return {
      uri: `openreverse://session/${sessionId}/turns/${input.turnId}/findings`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'turn-transition') {
    return {
      uri: `openreverse://session/${sessionId}/turns/${input.turnId}/transition`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'turn-outcome') {
    return {
      uri: `openreverse://session/${sessionId}/turns/${input.turnId}/outcome`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'reconciliation-summary') {
    return {
      uri: `openreverse://session/${sessionId}/final/reconciliation-summary`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'reconciliation-status') {
    return {
      uri: `openreverse://session/${sessionId}/checkpoints/reconciliation-status`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'cua-report') {
    return {
      uri: `openreverse://session/${sessionId}/cua/report/${input.runId}`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'cua-snapshot') {
    return {
      uri: `openreverse://session/${sessionId}/cua/snapshots/${input.snapshotId}`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'cua-replay') {
    return {
      uri: `openreverse://session/${sessionId}/cua/replay/${input.runId}`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'cua-verifier') {
    return {
      uri: `openreverse://session/${sessionId}/cua/verifier/${input.runId}`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'network-report') {
    return {
      uri: `openreverse://session/${sessionId}/network/report/${input.captureId}`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'network-summary') {
    return {
      uri: `openreverse://session/${sessionId}/network/summary/${input.captureId}`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'network-requests') {
    return {
      uri: `openreverse://session/${sessionId}/network/requests/${input.captureId}`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'network-request') {
    return {
      uri: `openreverse://session/${sessionId}/network/request/${input.captureId}/${input.requestId}`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'network-har') {
    return {
      uri: `openreverse://session/${sessionId}/network/har/${input.captureId}`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'network-flow-report') {
    return {
      uri: `openreverse://session/${sessionId}/network/flow-report/${input.captureId}`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'network-flow-summary') {
    return {
      uri: `openreverse://session/${sessionId}/network/flow-summary/${input.captureId}`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'network-flows') {
    return {
      uri: `openreverse://session/${sessionId}/network/flows/${input.captureId}`,
      mimeType: 'application/json',
    }
  }

  if (kind === 'network-flow') {
    return {
      uri: `openreverse://session/${sessionId}/network/flow/${input.captureId}/${input.flowId}`,
      mimeType: 'application/json',
    }
  }

  throw new Error(`Unknown artifact resource kind: ${kind}`)
}

export async function readArtifactResource(input) {
  const descriptor = getArtifactResourceDescriptor(input)
  const artifact = await readSessionArtifact(input)
  return {
    ...descriptor,
    ...artifact,
  }
}
