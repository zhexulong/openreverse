function makeEvidence(id, kind, summary, details = {}) {
  return { id, kind, summary, details }
}

export function adaptCuaProbeToEvidence(probeResult) {
  const evidence = []

  if (probeResult.replayTrace) {
    evidence.push(
      makeEvidence('ev-cua-replay-trace', 'cua-replay-trace', 'Imported windows-cua-lab replay trace', {
        traceId: probeResult.replayTrace.traceId,
        steps: probeResult.replayTrace.steps?.length ?? 0,
      }),
    )
  }

  if (Array.isArray(probeResult.verifierTrace) && probeResult.verifierTrace.length > 0) {
    evidence.push(
      makeEvidence('ev-cua-verifier-trace', 'cua-verifier-trace', 'Imported windows-cua-lab verifier trace', {
        entries: probeResult.verifierTrace.length,
      }),
    )
  }

  const semanticStates = probeResult.stepSummaries
    .map((step) => step.semanticState)
    .filter(Boolean)

  return {
    evidence,
    summary: {
      providerKind: probeResult.providerKind,
      refused: probeResult.refused,
      stepCount: probeResult.stepSummaries.length,
      semanticStates,
    },
  }
}
