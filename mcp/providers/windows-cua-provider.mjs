import { mkdtemp } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { createCuaOperationInvocation, renderCuaRuntimeGoal } from '../adapters/cua-action-adapter.mjs'
import {
  allocateCuaRunId,
  parseCuaSnapshotRef,
  persistCuaArtifacts,
  readPersistedCuaSnapshot,
} from '../adapters/cua-artifact-adapter.mjs'
import { normalizeCuaActionResult, normalizeCuaLastReportResult, normalizeCuaSnapshotResult } from '../adapters/cua-result-adapter.mjs'
import { appendCuaReportIndexEntry, readLatestCuaReportIndexEntry } from '../../evidence/indexes/cua-report-index.mjs'
import { createOpenReverseCuaHostClient } from './openreverse-cua-host-client.mjs'
import {
  invokeWindowsCuaLabRuntime,
  resolveWindowsCuaLabRuntimeReadiness,
} from './windows-cua-lab-runtime-bridge.mjs'

function summarizeStep(action) {
  if (action.kind === 'click') return `Clicked ${action.target ?? 'visual target'}`
  if (action.kind === 'double_click') return `Double-clicked ${action.target ?? 'visual target'}`
  if (action.kind === 'type') return `Typed into ${action.target ?? 'visual target'}`
  if (action.kind === 'hotkey' || action.kind === 'keypress') return `Pressed ${(action.keys ?? []).join('+') || 'keys'}`
  if (action.kind === 'scroll') return `Scrolled ${action.target ?? 'visual target'}`
  if (action.kind === 'move') return `Moved over ${action.target ?? 'visual target'}`
  if (action.kind === 'drag') return `Dragged ${action.target ?? 'visual target'}`
  if (action.kind === 'screenshot') return 'Captured screenshot'
  return 'Waited for UI to settle'
}

function createContractError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

function validateDefaultRuntimeTargetWindow(targetWindow = {}) {
  if (!targetWindow.process_name) {
    throw createContractError('target_window_unresolvable')
  }

  if (targetWindow.hwnd || targetWindow.pid) {
    throw createContractError('target_window_unresolvable')
  }
}

function resolveObservationTargetWindowMapping(snapshotTargetWindow = {}, targetWindow = {}) {
  const fields = ['hwnd', 'pid', 'process_name', 'title']
  let sharedIdentityCount = 0

  for (const field of fields) {
    const snapshotValue = snapshotTargetWindow[field]
    const targetValue = targetWindow[field]

    if (!snapshotValue || !targetValue) {
      continue
    }

    sharedIdentityCount += 1
    if (snapshotValue !== targetValue) {
      return 'mismatch'
    }
  }

  return sharedIdentityCount > 0 ? 'matched' : 'unresolvable'
}

export const resolveDefaultRuntimeReadiness = resolveWindowsCuaLabRuntimeReadiness
export { invokeWindowsCuaLabRuntime }

const legacyRuntimeConfigContract = {
  transport_mode: 'default_windows_cua_lab_cli',
  targeting_contract: 'process_name_plus_optional_title_only',
  invocation_contract: 'goal_string_plus_structured_context',
}

const hostRuntimeConfigContract = {
  transport_mode: 'openreverse_cua_host_http',
  targeting_contract: 'structured_target_window_with_explicit_engine_limitations',
  invocation_contract: 'structured_operation_first',
}

function resolveConfiguredAi(options = {}) {
  const ai = options.ai ?? {}
  const baseUrl = ai.baseUrl ?? null
  const apiKey = ai.apiKey ?? null
  return {
    baseUrl,
    apiKey,
    configured: Boolean(baseUrl && apiKey),
  }
}

function createLegacyProbeOperation(input = {}) {
  return {
    toolName: 'cua_run_task',
    actionKind: 'run_task',
    targetWindow: input.targetWindow,
    goalTemplate: input.goalTemplate ?? 'Run one bounded fallback visual task when the atomic CUA tool surface is insufficient.',
    observationMode: 'task',
    createsFreshObservation: false,
    stepBudget: input.stepBudget ?? 1,
    targetSummary: null,
  }
}

export function createWindowsCuaProvider(options = {}) {
  const providerKind = 'windows-cua-lab'
  const hostRuntime = options.hostRuntime ?? options.runtime ?? null
  const explicitHostClient = options.hostClient ?? null
  const hostClientFactory = options.hostClientFactory ?? ((handle) => createOpenReverseCuaHostClient({
    endpoint: handle.endpoint,
    token: handle.token,
    fetchImpl: options.fetchImpl,
  }))
  let hostRuntimeHandle
  let cachedHostClient

  function hasHostRuntimeBoundary() {
    return Boolean(explicitHostClient || hostRuntime || options.hostClientFactory)
  }

  function canRecoverManagedHostRuntime() {
    return Boolean(hostRuntime && !explicitHostClient)
  }

  function createRefusal(code) {
    return {
      success: false,
      refusal_reason: code,
      result: null,
      review: null,
      logs: [],
    }
  }

  async function getHostClient(input = {}) {
    if (explicitHostClient) {
      return explicitHostClient
    }
    if (cachedHostClient) {
      return cachedHostClient
    }
    if (!hostRuntime) {
      throw new Error('OpenReverse CUA host runtime is not configured.')
    }

    hostRuntimeHandle = await hostRuntime.start({
      brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
    })
    cachedHostClient = hostClientFactory(hostRuntimeHandle)
    return cachedHostClient
  }

  async function resetManagedHostRuntime() {
    const staleHandle = hostRuntimeHandle
    hostRuntimeHandle = undefined
    cachedHostClient = undefined

    if (!staleHandle || typeof hostRuntime?.stop !== 'function') {
      return
    }

    try {
      await hostRuntime.stop(staleHandle)
    } catch {
      // Recovery should be best-effort; a dead host may already be unreachable.
    }
  }

  async function callHostClientWithRecovery(input = {}, invoke) {
    let attemptedRecovery = false

    while (true) {
      const client = await getHostClient(input)
      try {
        return await invoke(client)
      } catch (error) {
        if (attemptedRecovery || !canRecoverManagedHostRuntime()) {
          throw error
        }
        attemptedRecovery = true
        await resetManagedHostRuntime()
      }
    }
  }

  function getDefaultRuntimeConfig() {
    const ai = resolveConfiguredAi(options)
    return {
      runtime_repo_path: options.runtimeRepoPath ?? null,
      runtime_repo_windows_path: options.runtimeRepoWindowsPath ?? null,
      broker_start_script_path: options.brokerStartScriptPath ?? null,
      broker_start_script_windows_path: options.brokerStartScriptWindowsPath ?? null,
      runtime_path_source: options.runtimePathSource ?? null,
      managed_runtime_root: options.managedRuntimeRoot ?? null,
      managed_runtime_local_root: options.managedRuntimeLocalRoot ?? null,
      managed_runtime_windows_root: options.managedRuntimeWindowsRoot ?? null,
      runtime_dependency_manifest_path: options.runtimeDependencyManifestPath ?? null,
      broker_endpoint: options.brokerEndpoint ?? null,
      configured_broker_endpoint: options.brokerEndpoint ?? null,
      effective_broker_endpoint: options.brokerEndpoint ?? null,
      ai_configured: ai.configured,
      ai_base_url: ai.baseUrl,
      ...legacyRuntimeConfigContract,
      multiline_contract: 'best_effort_text_injection_with_multiline_warning',
      host_state: 'not_configured',
      engine_kind: 'windows-cua-lab',
    }
  }

  async function getLiveHostRuntimeConfig() {
    const client = cachedHostClient ?? explicitHostClient ?? null
    const ai = resolveConfiguredAi(options)
    const baseConfig = {
      runtime_repo_path: options.runtimeRepoPath ?? null,
      runtime_repo_windows_path: options.runtimeRepoWindowsPath ?? null,
      broker_start_script_path: options.brokerStartScriptPath ?? null,
      broker_start_script_windows_path: options.brokerStartScriptWindowsPath ?? null,
      runtime_path_source: options.runtimePathSource ?? null,
      managed_runtime_root: options.managedRuntimeRoot ?? null,
      managed_runtime_local_root: options.managedRuntimeLocalRoot ?? null,
      managed_runtime_windows_root: options.managedRuntimeWindowsRoot ?? null,
      runtime_dependency_manifest_path: options.runtimeDependencyManifestPath ?? null,
      broker_endpoint: options.brokerEndpoint ?? null,
      configured_broker_endpoint: options.brokerEndpoint ?? null,
      effective_broker_endpoint: options.brokerEndpoint ?? null,
      ai_configured: ai.configured,
      ai_base_url: ai.baseUrl,
      ...hostRuntimeConfigContract,
      multiline_contract: 'best_effort_text_injection_with_multiline_warning',
      engine_kind: 'windows-cua-lab',
      host_state: hostRuntimeHandle
        ? 'started'
        : (explicitHostClient ? 'externally_managed' : 'not_started'),
      host_endpoint: hostRuntimeHandle?.endpoint ?? explicitHostClient?.endpoint ?? null,
      host_handle_id: hostRuntimeHandle?.handleId ?? null,
    }

    if (!client || (!hostRuntimeHandle && !explicitHostClient)) {
      return baseConfig
    }

    try {
      const [health, preflight] = await Promise.all([
        typeof client.healthCheck === 'function'
          ? client.healthCheck()
          : null,
        typeof client.preflight === 'function'
          ? client.preflight({
            brokerEndpoint: options.brokerEndpoint ?? null,
          })
          : null,
      ])

      const effectiveBrokerEndpoint =
        preflight?.effective_broker_endpoint
        ?? preflight?.broker_endpoint
        ?? health?.broker_endpoint
        ?? health?.brokerEndpoint
        ?? baseConfig.effective_broker_endpoint

      return {
        ...baseConfig,
        runtime_repo_path: preflight?.runtime_path ?? baseConfig.runtime_repo_path,
        runtime_path: preflight?.runtime_path ?? null,
        runtime_build_found: preflight?.runtime_build_found ?? null,
        host_state: health?.host_state ?? health?.hostState ?? baseConfig.host_state,
        host_version: health?.host_version ?? health?.hostVersion ?? null,
        process_id: health?.process_id ?? health?.processId ?? null,
        broker_health: health?.broker_health ?? health?.brokerHealth ?? null,
        broker_endpoint: preflight?.broker_endpoint ?? health?.broker_endpoint ?? health?.brokerEndpoint ?? baseConfig.broker_endpoint,
        configured_broker_endpoint: baseConfig.configured_broker_endpoint,
        effective_broker_endpoint: effectiveBrokerEndpoint,
        ai_configured: preflight?.ai_configured ?? baseConfig.ai_configured,
        ai_base_url: preflight?.ai_base_url ?? baseConfig.ai_base_url,
        transport_mode: preflight?.transport_mode ?? baseConfig.transport_mode,
        targeting_contract: preflight?.targeting_contract ?? baseConfig.targeting_contract,
        invocation_contract: preflight?.invocation_contract ?? baseConfig.invocation_contract,
        engine_kind: preflight?.engine_kind ?? health?.engine_kind ?? health?.engineKind ?? baseConfig.engine_kind,
      }
    } catch (error) {
      return {
        ...baseConfig,
        host_error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  async function assertSnapshotRefResolvable(invocation) {
    if (!invocation.snapshotRef) {
      return
    }

    const parsedSnapshotRef = parseCuaSnapshotRef(invocation.snapshotRef)
    if (!parsedSnapshotRef) {
      throw createContractError('snapshot_ref_unresolvable')
    }

    // Session mismatch is already checked at the contract layer; keep provider-side fallback for malformed callers.
    if (parsedSnapshotRef.sessionId !== invocation.sessionId) {
      throw createContractError('snapshot_ref_mismatch')
    }

    const snapshotPayload = await readPersistedCuaSnapshot({
      artifactsRoot: options.artifactsRoot,
      sessionId: parsedSnapshotRef.sessionId,
      snapshotId: parsedSnapshotRef.snapshotId,
    })
    if (!snapshotPayload) {
      throw createContractError('snapshot_ref_unresolvable')
    }

    const mappingState = resolveObservationTargetWindowMapping(
      snapshotPayload.target_window ?? {},
      invocation.targetWindow ?? {},
    )
    if (mappingState === 'mismatch') {
      throw createContractError('snapshot_ref_mismatch')
    }
    if (mappingState === 'unresolvable') {
      throw createContractError('snapshot_ref_unresolvable')
    }
  }

  async function invokeRuntimeForOperation(toolName, input = {}) {
    const invocation = createCuaOperationInvocation(toolName, input)
    invocation.sessionId = input.sessionId
    await assertSnapshotRefResolvable(invocation)

    if (hasHostRuntimeBoundary()) {
      const runtimeResult = await callHostClientWithRecovery(input, (hostClient) => hostClient.execute({
        sessionId: input.sessionId,
        brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        targetWindow: invocation.targetWindow,
        operation: invocation,
      }))

      return {
        invocation,
        outputDir: runtimeResult.outputDir ?? null,
        runtimeResult,
      }
    }

    const outputDir = await mkdtemp(path.join(os.tmpdir(), `${input.sessionId}-windows-cua-`))
    const runtimeInvoker = options.runtimeInvoker ?? invokeWindowsCuaLabRuntime
    if (runtimeInvoker === invokeWindowsCuaLabRuntime) {
      validateDefaultRuntimeTargetWindow(invocation.targetWindow)
    }
    const runtimeResult = await runtimeInvoker({
      runtimeRepoPath: options.runtimeRepoPath,
      targetWindow: invocation.targetWindow,
      operation: invocation,
      goalTemplate: renderCuaRuntimeGoal(invocation),
      stepBudget: invocation.stepBudget,
      outputDir,
      brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
      aiBaseUrl: options.ai?.baseUrl,
      aiApiKey: options.ai?.apiKey,
      fetchImpl: options.fetchImpl,
    })

    return {
      invocation,
      outputDir,
      runtimeResult,
    }
  }

  function createLogs(runtimeResult) {
    return [runtimeResult.stdout, runtimeResult.stderr]
      .filter((entry) => entry && entry.trim())
      .map((message) => ({ message: message.trim() }))
  }

  async function persistNormalizedResult({ toolName, input, runtimeResult, targetSummary }) {
    const runId = await allocateCuaRunId({
      artifactsRoot: options.artifactsRoot,
      sessionId: input.sessionId,
    })
    const runSequence = Number.parseInt(runId.slice(4), 10)
    const shouldCreateFreshObservation = toolName === 'cua_snapshot'
      || (toolName === 'cua_scroll' && input.regionHint && !input.snapshotRef)
      || (toolName === 'cua_wait_for'
        && ['text_appears', 'text_disappears', 'window_title_contains'].includes(input.condition?.type)
        && !input.snapshotRef)
      || (toolName === 'cua_type' && !input.target && !input.snapshotRef)
    const snapshotId = shouldCreateFreshObservation ? `shot-${String(runSequence).padStart(4, '0')}` : null
    const observationRef = toolName === 'cua_snapshot'
      ? null
      : (input.snapshotRef ?? (snapshotId ? `openreverse://session/${input.sessionId}/cua/snapshots/${snapshotId}` : null))
    const observationOrigin = toolName === 'cua_snapshot'
      ? null
      : (input.snapshotRef ? 'bound' : (snapshotId ? 'one_shot_fresh' : null))
    const snapshotPayload = snapshotId ? {
      sessionId: input.sessionId,
      snapshotId,
      action_kind: toolName.replace(/^cua_/, ''),
      target_window: input.targetWindow ?? {
        process_name: input.processName,
        title: input.windowTitle,
      },
      viewport: runtimeResult.report?.viewport ?? null,
      focused_target: runtimeResult.report?.focused_target ?? null,
    } : null
    const multilineDetected = toolName === 'cua_type' && typeof input.text === 'string' && /(?:\r\n|\n|\r)/.test(input.text)
    const warnings = multilineDetected
      ? [{
        code: 'multiline_input_undefined',
        message: 'cua_type accepts multiline text, but newline handling is undefined; only best-effort text injection is guaranteed. Use explicit cua_press_key calls for submit or enter semantics.',
      }]
      : []
    const multilineGoalStateOverride = multilineDetected
      ? (runtimeResult.report?.verification_state === 'verified_true' ? null : 'inconclusive')
      : null
    const multilineGoalSummaryOverride = multilineDetected && runtimeResult.report?.verification_state !== 'verified_true'
      ? 'Multiline text injection was attempted, but newline semantics are undefined; newline may not have been honored by the target application.'
      : null
    const extraSummary = toolName === 'cua_type'
      ? {
        input_semantics: 'best_effort_text_injection',
        multiline_detected: multilineDetected,
        text_line_count: typeof input.text === 'string' && input.text.length > 0
          ? input.text.split(/\r\n|\n|\r/).length
          : 0,
        multiline_guidance: multilineDetected
          ? 'Use explicit cua_press_key actions when submit, enter, or command execution semantics are required.'
          : null,
      }
      : {}

    const persisted = await persistCuaArtifacts({
      artifactsRoot: options.artifactsRoot,
      sessionId: input.sessionId,
      runId,
      snapshotId,
      snapshotPayload,
      report: runtimeResult.report ?? { outcome: runtimeResult.exitCode === 0 ? 'pass' : 'fail' },
      replayTrace: runtimeResult.replayTrace ?? { steps: [] },
      verifierTrace: runtimeResult.verifierTrace ?? [],
    })

    const result = toolName === 'cua_snapshot'
      ? normalizeCuaSnapshotResult({
        runtimeResult,
        artifacts: persisted.artifacts,
        snapshotRef: persisted.refs.snapshot_ref,
        snapshotPayload: snapshotPayload ?? {},
      })
      : normalizeCuaActionResult({
        actionKind: toolName.replace(/^cua_/, ''),
        runtimeResult,
        targetSummary,
        artifacts: persisted.artifacts,
        refs: persisted.refs,
        observationRef,
        observationOrigin,
        verificationRefreshed: Boolean(runtimeResult.report?.verification_refreshed),
        expectedPostcondition: input.expectedPostcondition,
        warnings,
        extraSummary,
        goalStateOverride: multilineGoalStateOverride,
        goalSummaryOverride: multilineGoalSummaryOverride,
        focusedTarget: toolName === 'cua_type' && !input.target
          ? (runtimeResult.report?.focused_target ?? { description: 'current visual focus' })
          : null,
        focusEvidenceRef: toolName === 'cua_type' && !input.target ? observationRef : null,
      })

    await appendCuaReportIndexEntry({
      artifactsRoot: options.artifactsRoot ?? persisted.artifactsRoot,
      sessionId: input.sessionId,
      entry: {
        runId,
        actionKind: toolName.replace(/^cua_/, ''),
        finishedAt: new Date().toISOString(),
        report_ref: persisted.refs.report_ref,
        replay_ref: persisted.refs.replay_ref,
        verifier_ref: persisted.refs.verifier_ref,
        state_label: result.state_label,
        summary: result.summary,
      },
    })

    return {
      success: runtimeResult.exitCode === 0,
      refusal_reason: runtimeResult.exitCode === 0
        ? undefined
        : runtimeResult.stderr?.trim() || runtimeResult.stdout?.trim() || 'windows-cua-lab runtime failed',
      result,
      review: null,
      logs: createLogs(runtimeResult),
    }
  }

  async function runOperation(toolName, input = {}) {
    try {
      const { invocation, runtimeResult } = await invokeRuntimeForOperation(toolName, input)
      return persistNormalizedResult({
        toolName,
        input,
        runtimeResult,
        targetSummary: invocation.targetSummary,
      })
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
        return createRefusal(error.code)
      }
      throw error
    }
  }

  return {
    providerKind,
    async snapshot(input = {}) {
      return runOperation('cua_snapshot', input)
    },
    async click(input = {}) {
      return runOperation('cua_click', input)
    },
    async doubleClick(input = {}) {
      return runOperation('cua_double_click', input)
    },
    async type(input = {}) {
      return runOperation('cua_type', input)
    },
    async pressKey(input = {}) {
      return runOperation('cua_press_key', input)
    },
    async scroll(input = {}) {
      return runOperation('cua_scroll', input)
    },
    async move(input = {}) {
      return runOperation('cua_move', input)
    },
    async drag(input = {}) {
      return runOperation('cua_drag', input)
    },
    async waitFor(input = {}) {
      return runOperation('cua_wait_for', input)
    },
    async runTask(input = {}) {
      return runOperation('cua_run_task', input)
    },
    async getLastReport(input = {}) {
      const entry = await readLatestCuaReportIndexEntry({
        artifactsRoot: options.artifactsRoot ?? path.join(os.tmpdir(), 'openreverse-artifacts'),
        sessionId: input.sessionId,
      })

      return {
        success: Boolean(entry),
        refusal_reason: entry ? undefined : 'last_report_not_found',
        result: normalizeCuaLastReportResult(entry),
        review: null,
        logs: [],
      }
    },
    async preflight(input = {}) {
      if (hasHostRuntimeBoundary()) {
        const readiness = await callHostClientWithRecovery(input, (client) => client.preflight({
          sessionId: input.sessionId,
          processName: input.processName,
          windowTitle: input.windowTitle,
          targetWindow: input.targetWindow,
          brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        }))
        return {
          success: true,
          refusal_reason: undefined,
          result: readiness,
          review: null,
          logs: [],
        }
      }

      const readiness = await resolveDefaultRuntimeReadiness({
        runtimeRepoPath: options.runtimeRepoPath,
        brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        aiBaseUrl: options.ai?.baseUrl,
        aiApiKey: options.ai?.apiKey,
        fetchImpl: options.fetchImpl,
      })
      return {
        success: readiness.readiness_state === 'ready',
        refusal_reason: readiness.readiness_state === 'ready' ? undefined : 'cua_runtime_not_ready',
        result: readiness,
        review: null,
        logs: [],
      }
    },
    async getRuntimeConfig() {
      if (hasHostRuntimeBoundary()) {
        return getLiveHostRuntimeConfig()
      }
      return getDefaultRuntimeConfig()
    },
    async stopRuntime() {
      if (!hostRuntime || !hostRuntimeHandle || typeof hostRuntime.stop !== 'function') {
        return
      }
      const handle = hostRuntimeHandle
      hostRuntimeHandle = undefined
      cachedHostClient = undefined
      await hostRuntime.stop(handle)
    },
    async runProbe(input) {
      if (hasHostRuntimeBoundary()) {
        const operation = createLegacyProbeOperation(input)
        const runtimeResult = await callHostClientWithRecovery(input, (hostClient) => hostClient.execute({
          sessionId: input.sessionId,
          brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
          targetWindow: input.targetWindow,
          operation,
        }))

        const replayTrace = runtimeResult.replayTrace ?? { steps: [] }
        const verifierTrace = runtimeResult.verifierTrace ?? []

        return {
          providerKind,
          outputDir: runtimeResult.outputDir ?? null,
          refused: runtimeResult.exitCode !== 0,
          refusal_reason: runtimeResult.exitCode !== 0 ? runtimeResult.stderr.trim() || runtimeResult.stdout.trim() || 'windows-cua-lab runtime failed' : undefined,
          logs: [runtimeResult.stdout, runtimeResult.stderr].filter((entry) => entry && entry.trim()).map((message) => ({ message: message.trim() })),
          replayTrace,
          verifierTrace,
          report: runtimeResult.report,
          stepSummaries: (replayTrace.steps ?? []).map((step, index) => ({
            step_id: `cua-step-${index + 1}`,
            summary: step.verification?.summary ?? summarizeStep(step.action),
            status: step.verification?.status ?? 'unknown',
            semanticState: step.verification?.semanticState,
            evidenceRefs: step.verification?.evidenceRefs ?? [],
          })),
        }
      }

      const outputDir = input.outputDir ?? (await mkdtemp(path.join(os.tmpdir(), `${input.sessionId}-windows-cua-`)))
      const runtimeInvoker = options.runtimeInvoker ?? invokeWindowsCuaLabRuntime
      if (runtimeInvoker === invokeWindowsCuaLabRuntime) {
        validateDefaultRuntimeTargetWindow(input.targetWindow ?? {})
      }
      const runtimeResult = await runtimeInvoker({
        runtimeRepoPath: options.runtimeRepoPath,
        targetWindow: input.targetWindow,
        goalTemplate: input.goalTemplate,
        stepBudget: input.stepBudget ?? 1,
        outputDir,
        brokerEndpoint: options.brokerEndpoint,
        aiBaseUrl: options.ai?.baseUrl,
        aiApiKey: options.ai?.apiKey,
        fetchImpl: options.fetchImpl,
      })

      const replayTrace = runtimeResult.replayTrace ?? { steps: [] }
      const verifierTrace = runtimeResult.verifierTrace ?? []

      return {
        providerKind,
        outputDir,
        refused: runtimeResult.exitCode !== 0,
        refusal_reason: runtimeResult.exitCode !== 0 ? runtimeResult.stderr.trim() || runtimeResult.stdout.trim() || 'windows-cua-lab runtime failed' : undefined,
        logs: [runtimeResult.stdout, runtimeResult.stderr].filter((entry) => entry && entry.trim()).map((message) => ({ message: message.trim() })),
        replayTrace,
        verifierTrace,
        report: runtimeResult.report,
        stepSummaries: (replayTrace.steps ?? []).map((step, index) => ({
          step_id: `cua-step-${index + 1}`,
          summary: step.verification?.summary ?? summarizeStep(step.action),
          status: step.verification?.status ?? 'unknown',
          semanticState: step.verification?.semanticState,
          evidenceRefs: step.verification?.evidenceRefs ?? [],
        })),
      }
    },
  }
}
