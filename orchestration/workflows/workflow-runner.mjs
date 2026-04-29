function makeEvidence(id, kind, summary, details = {}) {
  return { id, kind, summary, details }
}

function assertSuccess(response, message) {
  if (!response?.success) {
    throw new Error(response?.refusal_reason ?? message)
  }
  return response
}

async function inspectSnapshot(client, label) {
  const capture = assertSuccess(await client.captureWindow(), `Failed to capture window during ${label}`)
  const enumeration = assertSuccess(await client.enumerateControls(), `Failed to enumerate controls during ${label}`)
  return {
    window: capture.result ?? {},
    nodes: enumeration.result?.nodes ?? [],
    accessibility_artifact_id: enumeration.result?.raw_artifact_id,
    tree_confidence: enumeration.result?.tree_confidence,
  }
}

export async function runWindowsWorkflow({ client, plan, onEvent = () => {} }) {
  const evidence = []
  const stepResults = []

  const initialSnapshot = await inspectSnapshot(client, 'initial inspection')
  evidence.push(makeEvidence('ev-live-initial-window', 'capture_window', 'Captured initial target window', initialSnapshot.window))
  evidence.push(makeEvidence('ev-live-initial-controls', 'enumerate_controls', 'Enumerated initial controls', {
    nodes: initialSnapshot.nodes,
    accessibility_artifact_id: initialSnapshot.accessibility_artifact_id,
    tree_confidence: initialSnapshot.tree_confidence,
  }))

  for (const step of plan.steps) {
    onEvent({ phase: 'workflow-step', step_id: step.step_id, status: 'started', reason: step.expected_effect })
    const snapshot = await inspectSnapshot(client, `pre-step ${step.step_id}`)
    evidence.push(makeEvidence(`ev-step-${step.step_id}-preinspect`, 'enumerate_controls', `Inspected controls before ${step.step_id}`, {
      window: snapshot.window,
      nodes: snapshot.nodes,
    }))

    const payload = typeof step.resolvePayload === 'function'
      ? step.resolvePayload({ snapshot })
      : step.payload

    const response = assertSuccess(
      await client.executeAction(payload, step.risk_class ?? 'low'),
      `Failed to execute step ${step.step_id}`,
    )
    evidence.push(
      makeEvidence(`ev-step-${step.step_id}-action`, 'execute_action', `Executed ${step.step_id}`, {
        payload,
        result: response.result ?? null,
        review: response.review,
        logs: response.logs,
      }),
    )

    if (step.verify) {
      const verifyPayload = typeof step.verify.resolvePayload === 'function'
        ? step.verify.resolvePayload({ snapshot })
        : step.verify.payload
      const verification = assertSuccess(
        await client.verifyPostcondition(verifyPayload, step.verify.risk_class ?? 'low'),
        `Failed to verify postcondition for ${step.step_id}`,
      )
      evidence.push(
        makeEvidence(`ev-step-${step.step_id}-verify`, 'verify_postcondition', `Verified ${step.step_id}`, {
          payload: verifyPayload,
          result: verification.result ?? null,
          review: verification.review,
          logs: verification.logs,
        }),
      )
      stepResults.push({ step_id: step.step_id, response, verification })
    } else {
      stepResults.push({ step_id: step.step_id, response })
    }

    onEvent({ phase: 'workflow-step', step_id: step.step_id, status: 'completed', reason: step.expected_effect })
  }

  return { evidence, stepResults }
}
