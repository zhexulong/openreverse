function hasRawScript(request) {
  return request.command === 'execute_action' && request.payload?.action_type === 'raw_script'
}

function normalizeEndpoint(endpoint) {
  return String(endpoint ?? '').replace(/\/+$/, '')
}

function createPolicyContext(request) {
  return {
    allowedRoots: [],
    blockedCapabilities: [],
    operator: 'openreverse',
    requiresHumanReview: request.risk_class === 'high',
  }
}

function createExpectedState(request, targetApp) {
  const expectedState = {}
  if (targetApp) {
    expectedState.targetApp = targetApp
  }
  if (request.payload?.expected_value) {
    expectedState.expectedValue = request.payload.expected_value
  }
  return expectedState
}

function extractTargetApp(request) {
  return request.target_window?.process_name ?? request.payload?.target?.process_name ?? ''
}

function createTargetWindow(targetWindow = {}, targetApp = '') {
  return {
    processName: targetWindow.process_name ?? targetApp,
    title: targetWindow.title ?? null,
    pid: targetWindow.pid ?? null,
    hwnd: targetWindow.hwnd ?? null,
  }
}

function createControlTarget(selector = {}, targetApp, defaults = {}) {
  return {
    processName: selector.process_name ?? targetApp,
    scopeId: selector.scope_id ?? null,
    promoteScope: selector.promote_scope ?? null,
    root: selector.root ?? defaults.root ?? null,
    nodeId: selector.node_id ?? null,
    automationId: selector.automation_id ?? null,
    controlType: selector.role ?? defaults.role ?? null,
    name: selector.name ?? defaults.name ?? null,
    bounds: selector.bounds ?? null,
    timeoutMs: selector.timeout_ms ?? defaults.timeoutMs ?? 3000,
  }
}

function normalizeVerifiedState(stateHandle) {
  return stateHandle?.verifiedState ?? (stateHandle?.resolvedScopeId ? 'not_checked' : null)
}

function toUnsupportedResponse(request, reason) {
  return {
    request_id: request.request_id,
    success: false,
    refusal_reason: reason,
    review: {
      second_pass_ok: false,
      allowlist_match: false,
    },
    logs: [],
  }
}

function adaptActionRequest(request) {
  const targetApp = extractTargetApp(request)
  const targetWindow = createTargetWindow(request.target_window ?? {}, targetApp)
  const selector = request.payload?.target ?? {}
  const envelope = {
    requestId: request.request_id,
    sessionId: request.session_id,
    policyContext: createPolicyContext(request),
    expectedState: createExpectedState(request, targetApp),
  }

  switch (request.command) {
    case 'focus_window':
      return {
        ...envelope,
        action: {
          kind: 'focus_window',
          target: targetApp,
          targetWindow,
        },
      }
    case 'capture_window':
      return {
        ...envelope,
        action: {
          kind: 'screenshot',
          scope: 'window',
          target: targetApp,
          targetWindow,
        },
      }
    case 'enumerate_controls':
      return {
        ...envelope,
        action: {
          kind: 'enumerate_controls',
          target: targetApp,
          targetWindow,
        },
      }
    case 'verify_postcondition':
      return {
        ...envelope,
        action: {
          kind: 'verify_postcondition',
          target: targetApp,
          targetWindow,
          expectedCondition: request.payload?.expected_condition ?? '',
          expectedPostconditionTemplate: request.payload?.expected_postcondition_template ?? null,
          controlTarget: createControlTarget(selector, targetApp),
        },
      }
    case 'execute_action': {
      const actionType = request.payload?.action_type
      if (actionType === 'focus_window') {
        return {
          ...envelope,
          action: {
            kind: 'focus_window',
            target: targetApp,
            targetWindow,
          },
        }
      }
      if (actionType === 'bounded_text_input') {
        return {
          ...envelope,
          action: {
            kind: 'bounded_text_input',
            target: targetApp,
            targetWindow,
            text: request.payload?.text ?? '',
            controlTarget: createControlTarget(selector, targetApp),
          },
        }
      }
      if (
        actionType === 'uia_click'
        || actionType === 'uia_invoke'
        || actionType === 'uia_expand'
        || actionType === 'uia_select'
        || actionType === 'uia_activate_target'
        || actionType === 'bounded_visual_click'
      ) {
        return {
          ...envelope,
          action: {
            kind: actionType === 'uia_click' ? 'uia_invoke' : actionType,
            target: targetApp,
            targetWindow,
            text: request.payload?.text ?? '',
            keys: request.payload?.hotkey ?? [],
            expectedCondition: request.payload?.expected_postcondition ?? null,
            expectedPostconditionTemplate: request.payload?.expected_postcondition_template ?? null,
            controlTarget: createControlTarget(selector, targetApp),
          },
        }
      }
      if (actionType === 'uia_wait_window') {
        return {
          ...envelope,
          action: {
            kind: 'uia_wait_window',
            target: targetApp,
            targetWindow,
            controlTarget: createControlTarget(selector, targetApp, {
              root: 'active_modal_window',
              role: 'Window',
            }),
          },
        }
      }
      if (actionType === 'uia_set_value' || actionType === 'uia_get_value') {
        return {
          ...envelope,
          action: {
            kind: actionType,
            target: targetApp,
            targetWindow,
            text: request.payload?.text ?? '',
            controlTarget: createControlTarget(selector, targetApp, {
              root: 'active_modal_window',
            }),
          },
        }
      }
      if (actionType === 'uia_hotkey') {
        return {
          ...envelope,
          action: {
            kind: 'hotkey',
            target: targetApp,
            targetWindow,
            keys: request.payload?.hotkey ?? [],
            expectedCondition: request.payload?.expected_postcondition ?? null,
            expectedPostconditionTemplate: request.payload?.expected_postcondition_template ?? null,
          },
        }
      }
      return null
    }
    default:
      return null
  }
}

async function parseResponse(response) {
  const text = await response.text()
  if (!text.trim()) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function createLogs(response) {
  return (response.artifacts ?? [])
    .filter((artifact) => artifact.kind === 'log')
    .map((artifact) => ({
      message: artifact.ref ?? artifact.kind ?? 'broker-log',
      artifact,
    }))
}

function getCaptureContractViolation(response) {
  const screenshotArtifact = (response.artifacts ?? []).find((artifact) => artifact.kind === 'screenshot')
  if (!screenshotArtifact) {
    return 'Broker screenshot response did not include a screenshot artifact.'
  }
  if (!screenshotArtifact.ref) {
    return 'Broker screenshot response did not include a screenshot artifact ref.'
  }
  if (!screenshotArtifact.contentBase64) {
    return 'Broker screenshot response did not include artifact.contentBase64.'
  }
  return null
}

function normalizeCaptureResult(response, targetApp) {
  const screenshotArtifact = (response.artifacts ?? []).find((artifact) => artifact.kind === 'screenshot')
  return {
    screenshot_ref: response.stateHandle?.screenshotRef ?? screenshotArtifact?.ref ?? null,
    window_ref: response.stateHandle?.windowRef ?? targetApp ?? null,
    state_label: response.stateHandle?.stateLabel ?? null,
    evidence_refs: response.stateHandle?.evidenceRefs ?? [],
    target_resolved: response.stateHandle?.targetResolved,
    scope_used: response.stateHandle?.scopeUsed ?? null,
    actual_process_name: response.stateHandle?.actualProcessName ?? null,
    actual_window_title: response.stateHandle?.actualWindowTitle ?? null,
    resolved_scope_id: response.stateHandle?.resolvedScopeId ?? null,
    resolved_hwnd: response.stateHandle?.resolvedHwnd ?? null,
    resolved_pid: response.stateHandle?.resolvedPid ?? null,
    resolved_process_name: response.stateHandle?.resolvedProcessName ?? null,
    resolved_window_title: response.stateHandle?.resolvedWindowTitle ?? null,
    resolved_scope_kind: response.stateHandle?.resolvedScopeKind ?? null,
    scope_source: response.stateHandle?.scopeSource ?? null,
    resolved_scope_status: response.stateHandle?.resolvedScopeStatus ?? null,
    scope_binding_mode: response.stateHandle?.scopeBindingMode ?? null,
    sticky_scope_status: response.stateHandle?.stickyScopeStatus ?? null,
    sticky_scope_transition: response.stateHandle?.stickyScopeTransition ?? null,
    verification_error_code: response.stateHandle?.verificationErrorCode ?? null,
    verified_state: normalizeVerifiedState(response.stateHandle),
    foreground_before: normalizeForegroundSnapshot(response.stateHandle?.foregroundBefore),
    foreground_after: normalizeForegroundSnapshot(response.stateHandle?.foregroundAfter),
    focused_element_before: normalizeFocusedElementSnapshot(response.stateHandle?.focusedElementBefore),
    focused_element_after: normalizeFocusedElementSnapshot(response.stateHandle?.focusedElementAfter),
    artifacts: response.artifacts ?? [],
  }
}

function normalizeEnumerateResult(response) {
  return {
    nodes: response.stateHandle?.nodes ?? [],
    raw_artifact_id: response.stateHandle?.rawArtifactId ?? null,
    tree_confidence: response.stateHandle?.treeConfidence ?? null,
    resolved_scope_id: response.stateHandle?.resolvedScopeId ?? null,
    resolved_hwnd: response.stateHandle?.resolvedHwnd ?? null,
    resolved_pid: response.stateHandle?.resolvedPid ?? null,
    resolved_process_name: response.stateHandle?.resolvedProcessName ?? null,
    resolved_window_title: response.stateHandle?.resolvedWindowTitle ?? null,
    resolved_scope_kind: response.stateHandle?.resolvedScopeKind ?? null,
    scope_source: response.stateHandle?.scopeSource ?? null,
    resolved_scope_status: response.stateHandle?.resolvedScopeStatus ?? null,
    scope_binding_mode: response.stateHandle?.scopeBindingMode ?? null,
    sticky_scope_status: response.stateHandle?.stickyScopeStatus ?? null,
    sticky_scope_transition: response.stateHandle?.stickyScopeTransition ?? null,
    verification_error_code: response.stateHandle?.verificationErrorCode ?? null,
    verified_state: normalizeVerifiedState(response.stateHandle),
    foreground_before: normalizeForegroundSnapshot(response.stateHandle?.foregroundBefore),
    foreground_after: normalizeForegroundSnapshot(response.stateHandle?.foregroundAfter),
    focused_element_before: normalizeFocusedElementSnapshot(response.stateHandle?.focusedElementBefore),
    focused_element_after: normalizeFocusedElementSnapshot(response.stateHandle?.focusedElementAfter),
    artifacts: response.artifacts ?? [],
  }
}

function normalizeVerifyResult(response) {
  return {
    verified: response.stateHandle?.verified ?? false,
    verified_state: normalizeVerifiedState(response.stateHandle),
    verification_error_code: response.stateHandle?.verificationErrorCode ?? null,
    top_level_target_hwnd: response.stateHandle?.topLevelTargetHwnd ?? null,
    top_level_target_title: response.stateHandle?.topLevelTargetTitle ?? null,
    top_level_target_pid: response.stateHandle?.topLevelTargetPid ?? null,
    top_level_target_process_name: response.stateHandle?.topLevelTargetProcessName ?? null,
    foreground_before: normalizeForegroundSnapshot(response.stateHandle?.foregroundBefore),
    foreground_after: normalizeForegroundSnapshot(response.stateHandle?.foregroundAfter),
    focused_element_before: normalizeFocusedElementSnapshot(response.stateHandle?.focusedElementBefore),
    focused_element_after: normalizeFocusedElementSnapshot(response.stateHandle?.focusedElementAfter),
    evidence: response.stateHandle?.evidence ?? [],
    summary: response.stateHandle?.summary ?? null,
    artifacts: response.artifacts ?? [],
  }
}

function normalizeActionResult(response) {
  return {
    artifacts: response.artifacts ?? [],
    state_label: response.stateHandle?.stateLabel ?? null,
    window_ref: response.stateHandle?.windowRef ?? null,
    evidence_refs: response.stateHandle?.evidenceRefs ?? [],
    target_resolved: response.stateHandle?.targetResolved,
    target_activated: response.stateHandle?.targetActivated,
    actual_process_name: response.stateHandle?.actualProcessName ?? null,
    actual_window_title: response.stateHandle?.actualWindowTitle ?? null,
    current_value: response.stateHandle?.currentValue ?? null,
    before_value: response.stateHandle?.beforeValue ?? null,
    expected_value: response.stateHandle?.expectedValue ?? null,
    matched_automation_id: response.stateHandle?.matchedAutomationId ?? null,
    matched_name: response.stateHandle?.matchedName ?? null,
    matched_control_type: response.stateHandle?.matchedControlType ?? null,
    matched_framework_id: response.stateHandle?.matchedFrameworkId ?? null,
    matched_is_enabled: response.stateHandle?.matchedIsEnabled ?? null,
    resolved_scope_id: response.stateHandle?.resolvedScopeId ?? null,
    resolved_hwnd: response.stateHandle?.resolvedHwnd ?? null,
    resolved_pid: response.stateHandle?.resolvedPid ?? null,
    resolved_process_name: response.stateHandle?.resolvedProcessName ?? null,
    resolved_window_title: response.stateHandle?.resolvedWindowTitle ?? null,
    resolved_scope_kind: response.stateHandle?.resolvedScopeKind ?? null,
    scope_source: response.stateHandle?.scopeSource ?? null,
    resolved_scope_status: response.stateHandle?.resolvedScopeStatus ?? null,
    scope_binding_mode: response.stateHandle?.scopeBindingMode ?? null,
    sticky_scope_status: response.stateHandle?.stickyScopeStatus ?? null,
    sticky_scope_transition: response.stateHandle?.stickyScopeTransition ?? null,
    resolution_error_code: response.stateHandle?.resolutionErrorCode ?? null,
    verification_error_code: response.stateHandle?.verificationErrorCode ?? null,
    verified_state: normalizeVerifiedState(response.stateHandle),
    top_level_target_hwnd: response.stateHandle?.topLevelTargetHwnd ?? null,
    top_level_target_title: response.stateHandle?.topLevelTargetTitle ?? null,
    top_level_target_pid: response.stateHandle?.topLevelTargetPid ?? null,
    top_level_target_process_name: response.stateHandle?.topLevelTargetProcessName ?? null,
    foreground_before: normalizeForegroundSnapshot(response.stateHandle?.foregroundBefore),
    foreground_after: normalizeForegroundSnapshot(response.stateHandle?.foregroundAfter),
    focused_element_before: normalizeFocusedElementSnapshot(response.stateHandle?.focusedElementBefore),
    focused_element_after: normalizeFocusedElementSnapshot(response.stateHandle?.focusedElementAfter),
    evidence: response.stateHandle?.evidence ?? [],
    summary: response.stateHandle?.summary ?? null,
  }
}

function normalizeFocusResult(response, targetApp) {
  return {
    artifacts: response.artifacts ?? [],
    state_label: response.stateHandle?.stateLabel ?? null,
    window_ref: response.stateHandle?.windowRef ?? targetApp ?? null,
    evidence_refs: response.stateHandle?.evidenceRefs ?? [],
    target_resolved: response.stateHandle?.targetResolved,
    target_activated: response.stateHandle?.targetActivated,
    actual_process_name: response.stateHandle?.actualProcessName ?? null,
    actual_window_title: response.stateHandle?.actualWindowTitle ?? null,
    foreground_before: normalizeForegroundSnapshot(response.stateHandle?.foregroundBefore),
    foreground_after: normalizeForegroundSnapshot(response.stateHandle?.foregroundAfter),
    focused_element_before: normalizeFocusedElementSnapshot(response.stateHandle?.focusedElementBefore),
    focused_element_after: normalizeFocusedElementSnapshot(response.stateHandle?.focusedElementAfter),
  }
}

function normalizeForegroundSnapshot(snapshot) {
  return {
    hwnd: snapshot?.hwnd ?? null,
    pid: snapshot?.pid ?? null,
    process_name: snapshot?.processName ?? null,
    window_title: snapshot?.windowTitle ?? null,
  }
}

function normalizeFocusedElementSnapshot(snapshot) {
  return {
    automation_id: snapshot?.automationId ?? null,
    name: snapshot?.name ?? null,
    role: snapshot?.role ?? null,
  }
}

function normalizeBrokerResponse(request, response) {
  const decision = response.safetyEvent?.decision ?? 'review_required'
  const captureContractViolation = request.command === 'capture_window'
    ? getCaptureContractViolation(response)
    : null
  const success = response.status === 'executed'
    && decision === 'allowed'
    && !response.error
    && !captureContractViolation
  const targetApp = extractTargetApp(request)
  let result = null
  if (request.command === 'capture_window') {
    result = normalizeCaptureResult(response, targetApp)
  } else if (request.command === 'enumerate_controls') {
    result = normalizeEnumerateResult(response)
  } else if (request.command === 'verify_postcondition') {
    result = normalizeVerifyResult(response)
  } else if (request.command === 'focus_window') {
    result = normalizeFocusResult(response, targetApp)
  } else if (request.command === 'execute_action') {
    result = normalizeActionResult(response)
  }

  return {
    request_id: request.request_id,
    success,
    diagnosis_code: captureContractViolation ? 'broker_screenshot_contract_violation' : undefined,
    refusal_reason: success
      ? undefined
      : captureContractViolation
          ?? response.error?.message
          ?? response.safetyEvent?.reason
          ?? `Broker returned status ${response.status ?? 'unknown'}`,
    result,
    review: {
      second_pass_ok: success,
      allowlist_match: decision === 'allowed',
      destructive_blocked: decision === 'blocked',
    },
    logs: createLogs(response),
    raw_response: response,
  }
}

export function createWindowsBrokerTransport({ endpoint, fetchImpl = globalThis.fetch }) {
  if (!fetchImpl) {
    throw new Error('A fetch implementation is required for the Windows broker transport.')
  }

  const normalizedEndpoint = normalizeEndpoint(endpoint)

  return {
    endpoint: normalizedEndpoint,
    async healthCheck() {
      const response = await fetchImpl(`${normalizedEndpoint}/health`)
      if (!response.ok) {
        throw new Error(`Broker health check failed with status ${response.status}`)
      }
      return response.json()
    },
    async send(request) {
      if (hasRawScript(request)) {
        return {
          request_id: request.request_id,
          success: false,
          refusal_reason: 'Raw script payloads cannot cross the Windows broker boundary.',
          review: {
            second_pass_ok: false,
            allowlist_match: false,
            destructive_blocked: true,
          },
          logs: [],
        }
      }

      const brokerRequest = adaptActionRequest(request)
      if (!brokerRequest) {
        return toUnsupportedResponse(
          request,
          `UIA_BLINDSPOT: ${request.command} is unsupported by the current windows-cua-lab /v1/action contract.`,
        )
      }

      const response = await fetchImpl(`${normalizedEndpoint}/v1/action`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(brokerRequest),
      })
      const parsed = await parseResponse(response)
      if (parsed) {
        return normalizeBrokerResponse(request, parsed)
      }

      return {
        request_id: request.request_id,
        success: false,
        refusal_reason: `Broker returned a non-JSON response with status ${response.status}`,
        review: {
          second_pass_ok: false,
          allowlist_match: false,
        },
        logs: [],
      }
    },
  }
}
