import { createWindowsBrokerClient } from './windows-broker-client.mjs'
import { createWindowsBrokerTransport } from './windows-broker-transport.mjs'
import { createOpenReverseUiaHostRuntime } from './openreverse-uia-host-runtime.mjs'
import {
  createExplainActionPlanResponse,
  createResolveTargetResponse,
} from './windows-uia-contract-helpers.mjs'

function resolveTargetWindow(input = {}) {
  if (input.targetWindow) {
    return input.targetWindow
  }

  return {
    process_name: input.processName,
    title: input.windowTitle,
  }
}

function resolveSelector(input = {}) {
  return input.selector ?? input.target ?? input.payload?.target ?? undefined
}

function createSnapshotControlsFallback(captureResult = null) {
  return {
    nodes: [],
    raw_artifact_id: null,
    tree_confidence: null,
    resolved_scope_id: captureResult?.resolved_scope_id ?? null,
    resolved_hwnd: captureResult?.resolved_hwnd ?? null,
    resolved_pid: captureResult?.resolved_pid ?? null,
    resolved_process_name: captureResult?.resolved_process_name ?? null,
    resolved_window_title: captureResult?.resolved_window_title ?? null,
    resolved_scope_kind: captureResult?.resolved_scope_kind ?? null,
    scope_source: captureResult?.scope_source ?? null,
    resolved_scope_status: captureResult?.resolved_scope_status ?? null,
    scope_binding_mode: captureResult?.scope_binding_mode ?? null,
    sticky_scope_status: captureResult?.sticky_scope_status ?? null,
    sticky_scope_transition: captureResult?.sticky_scope_transition ?? null,
    verification_error_code: null,
    verified_state: captureResult?.verified_state ?? null,
    foreground_before: captureResult?.foreground_before ?? null,
    foreground_after: captureResult?.foreground_after ?? null,
    focused_element_before: captureResult?.focused_element_before ?? null,
    focused_element_after: captureResult?.focused_element_after ?? null,
    artifacts: [],
  }
}

function mergeSnapshotControlsContract(captureResult = null, controlsResult = null) {
  if (!controlsResult) {
    return createSnapshotControlsFallback(captureResult)
  }

  const merged = { ...controlsResult }
  for (const field of [
    'resolved_scope_id',
    'resolved_hwnd',
    'resolved_pid',
    'resolved_process_name',
    'resolved_window_title',
    'resolved_scope_kind',
    'scope_source',
    'resolved_scope_status',
    'scope_binding_mode',
    'sticky_scope_status',
    'sticky_scope_transition',
    'verified_state',
    'foreground_before',
    'foreground_after',
    'focused_element_before',
    'focused_element_after',
  ]) {
    if (merged[field] == null && captureResult?.[field] != null) {
      merged[field] = captureResult[field]
    }
  }

  return merged
}

function resolveClientFactory(options = {}) {
  if (typeof options.createClient === 'function') {
    return {
      createClient: options.createClient,
      isCustom: true,
    }
  }

  if (options.client) {
    return {
      createClient: () => options.client,
      isCustom: true,
    }
  }

  return {
    isCustom: false,
    createClient: ({ sessionId, targetWindow, endpoint, fetchImpl }) => {
      const resolvedEndpoint = endpoint ?? options.endpoint ?? options.brokerEndpoint
      const resolvedFetch = fetchImpl ?? options.fetchImpl

      if (!resolvedEndpoint && !resolvedFetch) {
        throw new Error('A UIA broker endpoint or createClient implementation is required.')
      }

      const transport = createWindowsBrokerTransport({
        endpoint: resolvedEndpoint ?? '',
        fetchImpl: resolvedFetch,
      })

      return createWindowsBrokerClient({
        transport,
        sessionId,
        targetWindow,
      })
    }
  }
}

export function createWindowsUiaProvider(options = {}) {
  const clientFactory = resolveClientFactory(options)
  const createClient = clientFactory.createClient
  const runtime = options.runtime
    ? options.runtime
    : options.autoStartRuntime === false
      ? null
      : createOpenReverseUiaHostRuntime(options.runtimeOptions ?? {
        fetchImpl: options.fetchImpl,
      })
  let runtimeHandle

  async function resolveEndpoint(input = {}) {
    const explicitEndpoint = input.endpoint ?? input.brokerEndpoint ?? options.endpoint ?? options.brokerEndpoint
    if (explicitEndpoint) {
      return explicitEndpoint
    }
    if (clientFactory.isCustom) {
      return undefined
    }
    if (!runtime) {
      return undefined
    }
    if (!runtimeHandle) {
      runtimeHandle = await runtime.start(input)
    }
    return runtimeHandle.endpoint
  }

  async function getClient(input = {}) {
    const endpoint = await resolveEndpoint(input)
    return createClient({
      sessionId: input.sessionId,
      targetWindow: resolveTargetWindow(input),
      endpoint,
      fetchImpl: input.fetchImpl,
    })
  }

  return {
    providerKind: 'windows-uia',
    async createClient(input = {}) {
      return getClient(input)
    },
    async healthCheck(input = {}) {
      if (!input.endpoint && !input.brokerEndpoint && runtime) {
        const endpoint = await resolveEndpoint(input)
        return runtime.healthCheck({ ...runtimeHandle, endpoint }, input)
      }
      return (await getClient(input)).healthCheck()
    },
    async focusWindow(input = {}) {
      return (await getClient(input)).focusTargetWindow(input.payload ?? {})
    },
    async captureWindow(input = {}) {
      return (await getClient(input)).captureWindow({
        include_focused_element: input.includeFocusedElement ?? input.include_focused_element ?? true,
      })
    },
    async screenshot(input = {}) {
      return this.captureWindow(input)
    },
    async snapshot(input = {}) {
      const capture = await this.captureWindow(input)
      const controls = await this.enumerateControls(input)
      const success = capture?.success === true && controls?.success === true
      const captureResult = capture?.result ?? null
      const controlsResult = mergeSnapshotControlsContract(captureResult, controls?.result)
      return {
        success,
        refusal_reason: success ? undefined : capture?.refusal_reason ?? controls?.refusal_reason,
        review: capture?.review ?? controls?.review ?? null,
        logs: [...(capture?.logs ?? []), ...(controls?.logs ?? [])],
        result: {
          capture: captureResult,
          controls: controlsResult,
        },
      }
    },
    async enumerateControls(input = {}) {
      return (await getClient(input)).enumerateControls(input.payload ?? {})
    },
    async resolveTarget(input = {}) {
      const client = await getClient(input)
      if (typeof client.resolveTarget === 'function') {
        return client.resolveTarget({
          target: resolveSelector(input) ?? {},
          visual_hint: input.visualHint ?? input.visual_hint,
        }, input.riskClass ?? 'low')
      }

      const enumerateResponse = await client.enumerateControls({})
      return createResolveTargetResponse({
        enumerateResponse,
        selector: resolveSelector(input) ?? {},
        visualHint: input.visualHint ?? input.visual_hint,
        targetWindow: resolveTargetWindow(input),
      })
    },
    async click(input = {}) {
      return (await getClient(input)).executeAction({
        action_type: 'uia_invoke',
        operation_family: 'uia_invoke',
        target: resolveSelector(input),
        expected_postcondition: input.expectedPostcondition,
        expected_postcondition_template: input.expectedPostconditionTemplate ?? input.expected_postcondition_template,
      }, input.riskClass ?? 'low')
    },
    async expand(input = {}) {
      return (await getClient(input)).executeAction({
        action_type: 'uia_expand',
        operation_family: 'uia_expand',
        target: resolveSelector(input),
        expected_postcondition: input.expectedPostcondition,
        expected_postcondition_template: input.expectedPostconditionTemplate ?? input.expected_postcondition_template,
      }, input.riskClass ?? 'low')
    },
    async select(input = {}) {
      return (await getClient(input)).executeAction({
        action_type: 'uia_select',
        operation_family: 'uia_select',
        target: resolveSelector(input),
        expected_postcondition: input.expectedPostcondition,
        expected_postcondition_template: input.expectedPostconditionTemplate ?? input.expected_postcondition_template,
      }, input.riskClass ?? 'low')
    },
    async activate(input = {}) {
      return (await getClient(input)).executeAction({
        action_type: 'uia_activate_target',
        operation_family: 'uia_activate_target',
        target: resolveSelector(input),
        hotkey: input.keys,
        expected_postcondition: input.expectedPostcondition,
        expected_postcondition_template: input.expectedPostconditionTemplate ?? input.expected_postcondition_template,
      }, input.riskClass ?? 'low')
    },
    async fill(input = {}) {
      return (await getClient(input)).executeAction({
        action_type: 'uia_set_value',
        operation_family: 'uia_set_value',
        target: resolveSelector(input),
        text: input.text ?? '',
        expected_postcondition: input.expectedPostcondition,
        expected_postcondition_template: input.expectedPostconditionTemplate ?? input.expected_postcondition_template,
      }, input.riskClass ?? 'low')
    },
    async getValue(input = {}) {
      return (await getClient(input)).executeAction({
        action_type: 'uia_get_value',
        operation_family: 'uia_get_value',
        target: resolveSelector(input),
      }, input.riskClass ?? 'low')
    },
    async waitForWindow(input = {}) {
      return (await getClient(input)).executeAction({
        action_type: 'uia_wait_window',
        operation_family: 'uia_wait_window',
        target: resolveSelector(input),
      }, input.riskClass ?? 'low')
    },
    async pressKey(input = {}) {
      return (await getClient(input)).executeAction({
        action_type: 'uia_hotkey',
        operation_family: 'uia_hotkey',
        hotkey: input.keys ?? [],
        expected_postcondition: input.expectedPostcondition,
        expected_postcondition_template: input.expectedPostconditionTemplate ?? input.expected_postcondition_template,
      }, input.riskClass ?? 'low')
    },
    async executeAction(input = {}) {
      return (await getClient(input)).executeAction(input.payload ?? {}, input.riskClass ?? 'low')
    },
    async explainActionPlan(input = {}) {
      const client = await getClient(input)
      const payload = {
        action_type: input.actionType ?? input.action_type ?? input.payload?.action_type,
        target: resolveSelector(input),
        operation_family: input.operationFamily ?? input.operation_family ?? input.payload?.operation_family,
        helper_name: input.helperName ?? input.helper_name ?? input.payload?.helper_name,
        expected_postcondition: input.expectedPostcondition
          ?? input.expected_postcondition
          ?? input.payload?.expected_postcondition,
      }

      if (typeof client.explainActionPlan === 'function') {
        return client.explainActionPlan(payload, input.riskClass ?? 'low')
      }

      return createExplainActionPlanResponse({
        actionType: payload.action_type,
        selector: payload.target ?? {},
        operationFamily: payload.operation_family,
        expectedPostcondition: payload.expected_postcondition,
        targetWindow: resolveTargetWindow(input),
      })
    },
    async verifyPostcondition(input = {}) {
      return (await getClient(input)).verifyPostcondition(input.payload ?? {}, input.riskClass ?? 'low')
    },
    async stopRuntime() {
      if (runtime && runtimeHandle) {
        await runtime.stop(runtimeHandle)
        runtimeHandle = undefined
      }
    },
  }
}
