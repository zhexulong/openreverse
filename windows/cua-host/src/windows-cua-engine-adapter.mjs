import os from 'node:os'
import path from 'node:path'
import { mkdtemp } from 'node:fs/promises'

import {
  invokeWindowsCuaLabEngineRuntime as defaultRuntimeInvoker,
  resolveWindowsCuaLabEngineReadiness as defaultReadinessResolver,
} from './windows-cua-lab-engine-runtime.mjs'
import { renderCuaRuntimeGoal } from './render-cua-runtime-goal.mjs'

export function createWindowsCuaEngineAdapter(options = {}) {
  const engineKind = options.engineKind ?? 'windows-cua-lab'
  const readinessResolver = options.readinessResolver
    ?? options.resolveDefaultRuntimeReadiness
    ?? defaultReadinessResolver
  const structuredRuntimeInvoker = options.structuredRuntimeInvoker
    ?? options.invokeStructuredWindowsCuaLabOperation
    ?? null
  const runtimeInvoker = options.runtimeInvoker
    ?? options.invokeWindowsCuaLabRuntime
    ?? defaultRuntimeInvoker
  const mkdtempImpl = options.mkdtempImpl ?? mkdtemp
  const defaultTargetingContract = 'structured_target_window_with_explicit_engine_limitations'
  const defaultInvocationContract = (structuredRuntimeInvoker || runtimeInvoker === defaultRuntimeInvoker)
    ? 'structured_operation_first'
    : 'goal_string_plus_structured_context'

  return {
    engineKind,
    async preflight(input = {}) {
      const readiness = await readinessResolver({
        runtimeRepoPath: input.runtimeRepoPath ?? options.runtimeRepoPath,
        brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
        aiBaseUrl: input.aiBaseUrl ?? options.aiBaseUrl,
        aiApiKey: input.aiApiKey ?? options.aiApiKey,
        fetchImpl: options.fetchImpl,
      })

      return {
        ...readiness,
        engine_kind: engineKind,
        engine_transport_mode: readiness.transport_mode ?? null,
        engine_targeting_contract: readiness.targeting_contract ?? null,
        engine_invocation_contract: readiness.invocation_contract ?? null,
        transport_mode: 'openreverse_cua_host_engine_adapter',
        targeting_contract: defaultTargetingContract,
        invocation_contract: defaultInvocationContract,
      }
    },
    async execute(input = {}) {
      const operation = input.operation ?? {}
      const outputDir = input.outputDir ?? await mkdtempImpl(path.join(os.tmpdir(), `${input.sessionId ?? 'openreverse-cua-host'}-windows-cua-`))
      const runtimeResult = structuredRuntimeInvoker
        ? await structuredRuntimeInvoker({
          sessionId: input.sessionId,
          runtimeRepoPath: input.runtimeRepoPath ?? options.runtimeRepoPath,
          outputDir,
          operation,
          brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
          aiBaseUrl: input.aiBaseUrl ?? options.aiBaseUrl,
          aiApiKey: input.aiApiKey ?? options.aiApiKey,
          fetchImpl: options.fetchImpl,
        })
        : await runtimeInvoker({
          runtimeRepoPath: input.runtimeRepoPath ?? options.runtimeRepoPath,
          targetWindow: input.targetWindow ?? operation.targetWindow,
          operation,
          goalTemplate: renderCuaRuntimeGoal(operation),
          stepBudget: operation.stepBudget ?? 1,
          outputDir,
          brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
          aiBaseUrl: input.aiBaseUrl ?? options.aiBaseUrl,
          aiApiKey: input.aiApiKey ?? options.aiApiKey,
          fetchImpl: options.fetchImpl,
        })

      return {
        success: runtimeResult.exitCode === 0,
        exit_code: runtimeResult.exitCode,
        output_dir: runtimeResult.outputDir ?? outputDir,
        stdout: runtimeResult.stdout ?? '',
        stderr: runtimeResult.stderr ?? '',
        readiness: runtimeResult.readiness ?? null,
        raw_report: runtimeResult.report ?? null,
        raw_replay_trace: runtimeResult.replayTrace ?? null,
        raw_verifier_trace: runtimeResult.verifierTrace ?? [],
        raw_action_trace: runtimeResult.actionTrace ?? [],
      }
    },
    async close() {
    },
  }
}
