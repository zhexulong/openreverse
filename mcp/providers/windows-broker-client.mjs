import {
  createExplainActionPlanResponse,
  createResolveTargetResponse,
} from './windows-uia-contract-helpers.mjs'

function nextRequestIdFactory(sessionId) {
  let counter = 0
  return (command) => {
    counter += 1
    return `${sessionId}:${command}:${counter}`
  }
}

function createRequest({ command, sessionId, nextRequestId, targetWindow, payload, source = 'uia', riskClass = 'low' }) {
  return {
    command,
    request_id: nextRequestId(command),
    session_id: sessionId,
    target_window: targetWindow,
    source,
    risk_class: riskClass,
    payload,
  }
}

export function createWindowsBrokerClient({ transport, sessionId, targetWindow }) {
  const nextRequestId = nextRequestIdFactory(sessionId)

  function captureWindow(payload = { include_focused_element: true }) {
    return transport.send(createRequest({ command: 'capture_window', sessionId, nextRequestId, targetWindow, payload }))
  }

  function enumerateControls(payload = {}) {
    return transport.send(createRequest({ command: 'enumerate_controls', sessionId, nextRequestId, targetWindow, payload }))
  }

  function executeAction(payload, riskClass = 'low') {
    return transport.send(
      createRequest({ command: 'execute_action', sessionId, nextRequestId, targetWindow, payload, riskClass }),
    )
  }

  function verifyPostcondition(payload, riskClass = 'low') {
    return transport.send(
      createRequest({ command: 'verify_postcondition', sessionId, nextRequestId, targetWindow, payload, riskClass }),
    )
  }

  return {
    healthCheck() {
      return transport.healthCheck()
    },
    focusTargetWindow(payload = {}) {
      return transport.send(
        createRequest({ command: 'focus_window', sessionId, nextRequestId, targetWindow, payload, riskClass: 'low' }),
      )
    },
    captureWindow,
    enumerateControls,
    async resolveTarget(payload = {}, _riskClass = 'low') {
      const enumerateResponse = await enumerateControls({})
      return createResolveTargetResponse({
        enumerateResponse,
        selector: payload.target ?? {},
        visualHint: payload.visual_hint,
        targetWindow,
      })
    },
    executeAction,
    verifyPostcondition,
    explainActionPlan(payload = {}, _riskClass = 'low') {
      return createExplainActionPlanResponse({
        actionType: payload.action_type,
        selector: payload.target ?? {},
        operationFamily: payload.operation_family,
        expectedPostcondition: payload.expected_postcondition,
        targetWindow,
      })
    },
  }
}
