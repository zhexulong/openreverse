import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

import { createOpenReverseCuaHostRuntime } from '../providers/openreverse-cua-host-runtime.mjs'
import { createWindowsCuaProvider } from '../providers/windows-cua-provider.mjs'
import { createOpenReverseNetworkProvider } from '../providers/openreverse-network-provider.mjs'
import { createOpenReverseUiaHostRuntime } from '../providers/openreverse-uia-host-runtime.mjs'
import { createWindowsUiaProvider } from '../providers/windows-uia-provider.mjs'
import { createOpenReverseResourceRegistry } from '../resource-registry.mjs'
import { createOpenReverseToolRegistry } from '../tool-registry.mjs'
import { createBrokerManager } from '../runtime/broker-manager.mjs'
import {
  createBrokerHealthCheck,
  createServerApi,
  registerCuaTools,
  registerFacadeOnlyTools,
  registerNetworkTools,
  registerSessionMutationTools,
  registerResources,
  registerUiaTools,
} from './openreverse-server-common.mjs'

function createDefaultFacadeCuaRuntimeConfig(options = {}) {
  const brokerEndpoint = options.cua?.brokerEndpoint ?? null
  const runtimeRepoPath = options.cua?.runtimeRepoPath ?? null
  const aiConfig = options.cua?.ai ?? null
  const baseConfig = {
    runtime_repo_path: runtimeRepoPath,
    runtime_repo_windows_path: options.cua?.runtimeRepoWindowsPath ?? null,
    broker_start_script_path: options.cua?.brokerStartScriptPath ?? null,
    broker_start_script_windows_path: options.cua?.brokerStartScriptWindowsPath ?? null,
    runtime_path_source: options.cua?.runtimePathSource ?? null,
    managed_runtime_root: options.cua?.managedRuntimeRoot ?? null,
    managed_runtime_local_root: options.cua?.managedRuntimeLocalRoot ?? null,
    managed_runtime_windows_root: options.cua?.managedRuntimeWindowsRoot ?? null,
    runtime_dependency_manifest_path: options.cua?.runtimeDependencyManifestPath ?? null,
    broker_endpoint: brokerEndpoint,
    configured_broker_endpoint: brokerEndpoint,
    effective_broker_endpoint: brokerEndpoint,
    ai_configured: Boolean(aiConfig?.baseUrl && aiConfig?.apiKey),
    ai_base_url: aiConfig?.baseUrl ?? null,
    multiline_contract: 'best_effort_text_injection_with_multiline_warning',
    engine_kind: 'windows-cua-lab',
  }

  if (options.cua?.runtimeInvoker) {
    return {
      ...baseConfig,
      transport_mode: 'default_windows_cua_lab_cli',
      targeting_contract: 'process_name_plus_optional_title_only',
      invocation_contract: 'goal_string_plus_structured_context',
      host_state: 'not_configured',
    }
  }

  return {
    ...baseConfig,
    transport_mode: 'openreverse_cua_host_http',
    targeting_contract: 'structured_target_window_with_explicit_engine_limitations',
    invocation_contract: 'structured_operation_first',
    host_state: 'not_started',
  }
}

export function createOpenReverseMcpServer(options = {}) {
  const runtime = options.runtime ?? createOpenReverseUiaHostRuntime({
    ...(options.runtimeOptions ?? {}),
    fetchImpl: options.fetchImpl,
  })
  const brokerManager = options.brokerManager ?? createBrokerManager({
    startBroker: options.startBroker ?? ((input = {}) => runtime.start(input)),
    stopBroker: options.stopBroker ?? ((handle) => runtime.stop(handle)),
    healthCheck: options.healthCheck ?? ((handle, input = {}) => runtime.healthCheck(handle, input)),
    pollIntervalMs: options.pollIntervalMs,
    maxAttempts: options.maxAttempts,
  })
  const uiaProvider = options.uiaProvider
    ?? options.uia?.provider
    ?? createWindowsUiaProvider({
      ...(options.uia ?? {}),
      runtime,
      fetchImpl: options.fetchImpl,
    })
  const cuaHostRuntime = options.cua?.hostRuntime
    ?? options.cuaHostRuntime
    ?? (options.cua?.runtimeInvoker
      ? null
      : (options.createCuaHostRuntime ?? ((input = {}) => createOpenReverseCuaHostRuntime(input)))({
        runtimeRepoPath: options.cua?.runtimeRepoPath ?? null,
        brokerEndpoint: options.cua?.brokerEndpoint ?? null,
        ai: options.cua?.ai ?? options.ai,
        fetchImpl: options.fetchImpl,
      }))
  const cuaProvider = options.cuaProvider
    ?? options.cua?.provider
    ?? createWindowsCuaProvider({
      ...(options.cua ?? {}),
      artifactsRoot: options.artifactsRoot,
      hostRuntime: cuaHostRuntime,
      runtimeRepoPath: options.cua?.runtimeRepoPath ?? null,
      brokerEndpoint: options.cua?.brokerEndpoint ?? null,
      ai: options.cua?.ai ?? options.ai,
      fetchImpl: options.fetchImpl,
    })
  const networkProvider = options.networkProvider
    ?? options.network?.provider
    ?? createOpenReverseNetworkProvider({
      ...(options.network ?? {}),
      artifactsRoot: options.artifactsRoot,
      fetchImpl: options.fetchImpl,
    })

  const toolRegistry = createOpenReverseToolRegistry({
    uia: options.uia,
    cua: options.cua,
    network: {
      ...(options.network ?? {}),
      provider: networkProvider,
    },
    discovery: options.discovery,
    artifactsRoot: options.artifactsRoot,
    fetchImpl: options.fetchImpl,
    client: options.client,
    uiaProvider,
    cuaProvider,
    runtime,
  })
  const resourceRegistry = createOpenReverseResourceRegistry({
    artifactsRoot: options.artifactsRoot,
    resourceScopes: ['core', 'cua', 'network'],
    cuaRuntimeConfig: () => cuaProvider.getRuntimeConfig?.() ?? createDefaultFacadeCuaRuntimeConfig(options),
    networkRuntimeConfig: () => networkProvider.getRuntimeConfig?.() ?? {
      runtime_topology: options.network?.runtimeTopology ?? 'windows_hosted',
      runtime_privilege: 'elevation_may_be_required',
      transport_mode: 'direct_mitmdump_cli',
      host_state: 'not_applicable',
      worker_host: 'windows',
      worker_endpoint: null,
      worker_id: null,
      process_id: null,
      local_lane_state: 'ready',
      proxy_lane_state: 'ready',
      blocking_reasons: [],
    },
  })

  const server = new McpServer({
    name: 'openreverse',
    version: '0.1.0',
    title: 'OpenReverse MCP Server',
    description: 'Spec-first desktop verification capabilities and read-only session artifacts for OpenReverse.',
  })

  registerUiaTools(server, toolRegistry)
  registerCuaTools(server, toolRegistry)
  registerNetworkTools(server, toolRegistry)
  registerSessionMutationTools(server, toolRegistry)
  registerFacadeOnlyTools(server, toolRegistry)
  registerResources(server, resourceRegistry, { resourceScopes: ['core', 'cua', 'network'] })

  return createServerApi({
    server,
    toolRegistry,
    resourceRegistry,
    brokerManager,
    stopHandlers: [() => uiaProvider.stopRuntime?.(), () => cuaProvider.stopRuntime?.(), () => networkProvider.dispose?.()],
    teardownHandlers: [() => networkProvider.teardownRuntime?.() ?? networkProvider.stopRuntime?.()],
    endpointResolver(input = {}) {
      return options.uia?.brokerEndpoint
        ?? options.cua?.brokerEndpoint
        ?? options.network?.brokerEndpoint
        ?? input.endpoint
    },
  })
}
