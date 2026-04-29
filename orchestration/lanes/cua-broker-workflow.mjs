function makeEvidence(id, kind, summary, details = {}) {
  return { id, kind, summary, details }
}

function assertSuccess(response, message) {
  if (!response?.success) {
    throw new Error(response?.refusal_reason ?? message)
  }
  return response
}

function extractActionEvidence(stepId, response, payload) {
  return makeEvidence(`ev-${stepId}-action`, 'execute_action', `Executed ${stepId}`, {
    payload,
    result: response.result ?? null,
    review: response.review,
    logs: response.logs,
  })
}

function extractCaptureEvidence(evidenceId, summary, response) {
  return makeEvidence(evidenceId, 'capture_window', summary, {
    result: response.result ?? null,
    review: response.review,
    logs: response.logs,
  })
}

function assertTargetWindowBound(response, message) {
  const result = response?.result ?? {}
  const scopeUsed = result.scope_used ?? null
  const targetResolved = result.target_resolved
  if (targetResolved !== true || scopeUsed !== 'window') {
    const actualProcess = result.actual_process_name ? ` actual_process=${result.actual_process_name};` : ''
    const actualTitle = result.actual_window_title ? ` actual_window_title=${result.actual_window_title};` : ''
    throw new Error(`TARGET_WINDOW_NOT_RESOLVED: ${message}${actualProcess}${actualTitle} scope_used=${scopeUsed ?? 'unknown'}`)
  }

  return response
}

function assertTargetWindowFocused(response, message) {
  const result = response?.result ?? {}
  if (result.target_resolved === false) {
    throw new Error(`TARGET_APP_NOT_FOUND: ${message}`)
  }

  if (result.target_activated !== true) {
    const actualProcess = result.actual_process_name ? ` actual_process=${result.actual_process_name};` : ''
    const actualTitle = result.actual_window_title ? ` actual_window_title=${result.actual_window_title};` : ''
    throw new Error(`TARGET_APP_NOT_FOREGROUND: ${message}${actualProcess}${actualTitle}`)
  }

  return response
}

async function ensureTargetWindowReady({ client, onEvent, maxAttempts = 3, retryDelayMs = 150 }) {
  let lastFocusResponse = null

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    onEvent({ phase: 'target-window-focus', status: 'started', attempt, reason: 'Ensuring target window is foregrounded before broker interaction' })
    const focusResponse = assertSuccess(await client.focusTargetWindow(), 'Failed to focus the requested target window.')
    lastFocusResponse = focusResponse
    const focusResult = focusResponse?.result ?? {}
    if (focusResult.target_resolved === true && focusResult.target_activated === true) {
      onEvent({ phase: 'target-window-focus', status: 'completed', attempt, reason: 'Target window focus acknowledged' })
      return focusResponse
    }

    onEvent({ phase: 'target-window-focus', status: 'retrying', attempt, reason: 'Requested window is not foregrounded yet' })
    if (attempt < maxAttempts && focusResult.target_resolved !== false) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
      continue
    }

    break
  }

  return assertTargetWindowFocused(
    lastFocusResponse,
    'Target window did not become active within the bounded retry budget.',
  )
}

export async function runWindowsCuaBrokerWorkflow({ client, plan, onEvent = () => {} }) {
  const evidence = []
  const stepResults = []

  await ensureTargetWindowReady({ client, onEvent })
  const initialCapture = assertTargetWindowBound(
    assertSuccess(await client.captureWindow(), 'Failed to capture the initial target surface.'),
    'Broker could not bind the initial capture to the requested target window.',
  )
  evidence.push(extractCaptureEvidence('ev-session-entry-screen', 'Captured initial target surface', initialCapture))

  for (const step of plan.steps) {
    onEvent({ phase: 'workflow-step', step_id: step.step_id, status: 'started', reason: step.expected_effect })
    await ensureTargetWindowReady({ client, onEvent })

    let snapshot = undefined
    if (typeof step.resolvePayload === 'function' && typeof client.enumerateControls === 'function') {
      const enumerateResponse = assertSuccess(
        await client.enumerateControls(),
        `Failed to enumerate live controls for step ${step.step_id}`,
      )
      snapshot = {
        nodes: enumerateResponse?.result?.nodes ?? [],
      }
    }

    const payload = typeof step.resolvePayload === 'function'
      ? step.resolvePayload({ snapshot })
      : step.payload

    const response = assertSuccess(
      await client.executeAction(payload, step.risk_class ?? 'low'),
      `Failed to execute step ${step.step_id}`,
    )
    evidence.push(extractActionEvidence(step.step_id, response, payload))
    stepResults.push({ step_id: step.step_id, response })

    if (step.step_id === 'wait-for-save-dialog') {
      await ensureTargetWindowReady({ client, onEvent })
      const saveDialogCapture = assertSuccess(
        await client.captureWindow(),
        'Failed to capture target surface after save dialog grounding.',
      )
      evidence.push(extractCaptureEvidence('ev-save-dialog', 'Captured target surface after save dialog grounding', saveDialogCapture))
    }

    if (step.step_id === 'provide-filename-uia') {
      await ensureTargetWindowReady({ client, onEvent })
      const sandboxPathCapture = assertSuccess(
        await client.captureWindow(),
        'Failed to capture target surface after sandbox path entry.',
      )
      evidence.push(extractCaptureEvidence('ev-sandbox-path-entry', 'Captured target surface after sandbox path entry', sandboxPathCapture))
    }

    if (step.step_id === 'verify-filename-uia') {
      const actualValue = response?.result?.current_value ?? response?.result?.value ?? null
      if (actualValue !== payload.expected_value) {
        throw new Error(`UIA_VALUE_READBACK_MISMATCH: expected '${payload.expected_value}' but got '${actualValue ?? ''}'.`)
      }
    }

    if (step.step_id === 'confirm-save') {
      await ensureTargetWindowReady({ client, onEvent })
      const postConfirmCapture = assertSuccess(
        await client.captureWindow(),
        'Failed to capture target surface after save confirmation.',
      )
      evidence.push(extractCaptureEvidence('ev-post-confirm-save', 'Captured target surface after save confirmation', postConfirmCapture))
    }

    onEvent({ phase: 'workflow-step', step_id: step.step_id, status: 'completed', reason: step.expected_effect })
  }

  return {
    evidence,
    stepResults,
    facts: {
      sessionEntry: true,
      cuaPathEntryObserved: stepResults.some((step) => step.step_id === 'provide-filename-uia'),
    },
  }
}
