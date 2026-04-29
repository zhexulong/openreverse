import {
  classifyDiscoveryUiaEnumeration,
} from './discovery-readiness-classification.mjs'

function makeEvidence(id, kind, summary, details = {}) {
  return { id, kind, summary, details }
}

function assertSuccess(response, message) {
  if (!response?.success) {
    throw new Error(response?.refusal_reason ?? message)
  }
  return response
}

function readViewport(result = {}) {
  const viewport = result.viewport ?? {}
  return {
    width: viewport.width ?? result.width ?? result.bounds?.width ?? 0,
    height: viewport.height ?? result.height ?? result.bounds?.height ?? 0,
  }
}

function readScreenshotRef(result = {}) {
  return result.screenshot_artifact_id
    ?? result.screenshot_ref
    ?? result.capture_id
    ?? result.image_path
    ?? result.window_id
    ?? null
}

function readFingerprint(result = {}, screenshotRef) {
  return result.fingerprint ?? result.image_hash ?? screenshotRef ?? 'unknown-frame'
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

async function ensureTargetWindowReady(client, targetWindow, { maxAttempts = 3, retryDelayMs = 150 } = {}) {
  if (!targetWindow || typeof client?.focusTargetWindow !== 'function') {
    return null
  }

  let lastFocusResponse = null
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const focusResponse = assertSuccess(
      await client.focusTargetWindow(),
      'Failed to focus the requested target window before observation.',
    )
    lastFocusResponse = focusResponse
    const focusResult = focusResponse?.result ?? {}
    if (focusResult.target_resolved === true && focusResult.target_activated === true) {
      return focusResponse
    }
    if (attempt < maxAttempts && focusResult.target_resolved !== false) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
      continue
    }
    break
  }

  return assertTargetWindowFocused(
    lastFocusResponse,
    'Target window did not become active before runtime observation.',
  )
}

export function createRuntimeOwnedBrokerObservation(options = {}) {
  if (!options.client) {
    throw new Error('A Windows broker client is required to observe discovery state.')
  }

  let observationCounter = 0

  return async function observe(context = {}) {
    observationCounter += 1
    await ensureTargetWindowReady(options.client, options.targetWindow)
    const capture = assertSuccess(
      await options.client.captureWindow({ include_focused_element: true }),
      `Failed to capture target window during ${context.phase ?? 'observation'}`,
    )

    let enumeration
    try {
      enumeration = await options.client.enumerateControls()
    } catch (error) {
      enumeration = {
        success: false,
        refusal_reason: error instanceof Error ? error.message : String(error),
      }
    }

    const captureResult = capture.result ?? {}
    const enumerateResult = enumeration?.success ? (enumeration.result ?? {}) : {}
    const screenshotRef = readScreenshotRef(captureResult)
    const viewport = readViewport(captureResult)
    const nodes = Array.isArray(enumerateResult.nodes) ? enumerateResult.nodes : []
    const uiaProbe = classifyDiscoveryUiaEnumeration({
      nodes,
      refusal_reason: enumeration?.success ? null : enumeration?.refusal_reason,
    })
    const evidencePrefix = `ev-discovery-observation-${observationCounter}`

    return {
      sessionId: options.sessionId,
      targetWindow: options.targetWindow,
      windowRef: screenshotRef ?? enumerateResult.raw_artifact_id ?? options.targetWindow?.process_name ?? 'unknown-window',
      observationQuality: nodes.length > 0 ? 'uia-plus-visual' : 'visual-only',
      uia: {
        window: captureResult,
        nodes,
        probe_outcome: uiaProbe.probe_outcome,
        reason_code: uiaProbe.reason_code,
        refusal_reason: enumeration?.success ? null : enumeration?.refusal_reason ?? null,
        evidence_strength: uiaProbe.evidence_strength,
        tree_confidence: enumerateResult.tree_confidence ?? (nodes.length > 0 ? 1 : 0),
        raw_artifact_id: enumerateResult.raw_artifact_id ?? enumerateResult.accessibility_artifact_id ?? null,
      },
      visual: {
        screenshotRef,
        viewport,
        fingerprint: readFingerprint(captureResult, screenshotRef),
        hints: Array.isArray(captureResult.hints) ? captureResult.hints : [],
        candidates: Array.isArray(captureResult.candidates) ? captureResult.candidates : [],
        changeConfidence: captureResult.change_confidence ?? null,
      },
      emitted_evidence: [
        makeEvidence(
          `${evidencePrefix}-capture`,
          'capture_window',
          `Captured discovery snapshot during ${context.phase ?? 'observation'}`,
          {
            phase: context.phase ?? 'observation',
            screenshot_ref: screenshotRef,
            viewport,
            target_window: options.targetWindow ?? null,
          },
        ),
        makeEvidence(
          `${evidencePrefix}-uia`,
          'enumerate_controls',
          nodes.length > 0 ? 'Enumerated UIA controls for discovery state' : 'UIA unavailable for discovery state',
          {
            phase: context.phase ?? 'observation',
            node_count: nodes.length,
            probe_outcome: uiaProbe.probe_outcome,
            reason_code: uiaProbe.reason_code,
            evidence_strength: uiaProbe.evidence_strength,
            raw_artifact_id: enumerateResult.raw_artifact_id ?? null,
            tree_confidence: enumerateResult.tree_confidence ?? null,
            refusal_reason: enumeration?.success ? null : enumeration?.refusal_reason ?? null,
          },
        ),
      ],
    }
  }
}
