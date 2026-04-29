import os from 'node:os'
import path from 'node:path'

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

import { createOpenReverseCuaToolRegistry } from '../cua-tool-registry.mjs'
import { createOpenReverseCuaHostRuntime } from '../providers/openreverse-cua-host-runtime.mjs'
import { createWindowsCuaProvider } from '../providers/windows-cua-provider.mjs'
import { createOpenReverseResourceRegistry } from '../resource-registry.mjs'
import { createBrokerManager } from '../runtime/broker-manager.mjs'
import { createBrokerHealthCheck, createServerApi, registerCuaTools, registerResources } from './openreverse-server-common.mjs'

export function createOpenReverseCuaMcpServer(options = {}) {
  const artifactsRoot = options.artifactsRoot ?? path.join(os.tmpdir(), 'openreverse-artifacts')
  const cuaHostRuntime = options.cua?.hostRuntime
    ?? options.cuaHostRuntime
    ?? (options.createCuaHostRuntime ?? ((input = {}) => createOpenReverseCuaHostRuntime(input)))({
      runtimeRepoPath: options.cua?.runtimeRepoPath ?? options.runtimeRepoPath,
      brokerEndpoint: options.cua?.brokerEndpoint ?? options.brokerEndpoint,
      ai: options.cua?.ai ?? options.ai,
      fetchImpl: options.fetchImpl,
    })
  const cuaProvider = options.cuaProvider
    ?? options.cua?.provider
    ?? createWindowsCuaProvider({
      ...(options.cua ?? {}),
      artifactsRoot,
      hostRuntime: cuaHostRuntime,
      runtimeRepoPath: options.cua?.runtimeRepoPath ?? options.runtimeRepoPath,
      brokerEndpoint: options.cua?.brokerEndpoint ?? options.brokerEndpoint,
      ai: options.cua?.ai ?? options.ai,
      fetchImpl: options.fetchImpl,
    })
  const brokerManager = options.brokerManager ?? createBrokerManager({
    startBroker: options.startBroker,
    stopBroker: options.stopBroker,
    healthCheck: createBrokerHealthCheck({
      ...options,
      fetchImpl: options.fetchImpl,
    }),
    pollIntervalMs: options.pollIntervalMs,
    maxAttempts: options.maxAttempts,
  })

  const toolRegistry = createOpenReverseCuaToolRegistry({
    ...options,
    artifactsRoot,
    cuaProvider,
  })
  const resourceRegistry = createOpenReverseResourceRegistry({
    artifactsRoot,
    resourceScopes: ['core', 'cua'],
    cuaRuntimeConfig: () => cuaProvider.getRuntimeConfig?.() ?? {
      runtime_repo_path: options.cua?.runtimeRepoPath ?? options.runtimeRepoPath ?? null,
      runtime_repo_windows_path: options.cua?.runtimeRepoWindowsPath ?? options.runtimeRepoWindowsPath ?? null,
      broker_start_script_path: options.cua?.brokerStartScriptPath ?? options.brokerStartScriptPath ?? null,
      broker_start_script_windows_path: options.cua?.brokerStartScriptWindowsPath ?? options.brokerStartScriptWindowsPath ?? null,
      runtime_path_source: options.cua?.runtimePathSource ?? options.runtimePathSource ?? null,
      managed_runtime_root: options.cua?.managedRuntimeRoot ?? options.managedRuntimeRoot ?? null,
      managed_runtime_local_root: options.cua?.managedRuntimeLocalRoot ?? options.managedRuntimeLocalRoot ?? null,
      managed_runtime_windows_root: options.cua?.managedRuntimeWindowsRoot ?? options.managedRuntimeWindowsRoot ?? null,
      runtime_dependency_manifest_path: options.cua?.runtimeDependencyManifestPath ?? options.runtimeDependencyManifestPath ?? null,
      broker_endpoint: options.cua?.brokerEndpoint ?? options.brokerEndpoint ?? null,
      configured_broker_endpoint: options.cua?.brokerEndpoint ?? options.brokerEndpoint ?? null,
      effective_broker_endpoint: options.cua?.brokerEndpoint ?? options.brokerEndpoint ?? null,
      ai_configured: Boolean((options.cua?.ai ?? options.ai)?.baseUrl && (options.cua?.ai ?? options.ai)?.apiKey),
      ai_base_url: (options.cua?.ai ?? options.ai)?.baseUrl ?? null,
      transport_mode: 'openreverse_cua_host_http',
      targeting_contract: 'structured_target_window_with_explicit_engine_limitations',
      invocation_contract: 'structured_operation_first',
      multiline_contract: 'best_effort_text_injection_with_multiline_warning',
      host_state: 'not_started',
      engine_kind: 'windows-cua-lab',
    },
  })

  const server = new McpServer({
    name: 'openreverse-cua',
    version: '0.1.0',
    title: 'OpenReverse CUA MCP Server',
    description: 'Visual computer-use probe capabilities for OpenReverse.',
  })

  registerCuaTools(server, toolRegistry)
  registerResources(server, resourceRegistry, { resourceScopes: ['core', 'cua'] })

  return createServerApi({
    server,
    toolRegistry,
    resourceRegistry,
    brokerManager,
    stopHandlers: [() => cuaProvider.stopRuntime?.()],
    endpointResolver(input = {}) {
      return options.cua?.brokerEndpoint ?? options.brokerEndpoint ?? input.endpoint
    },
  })
}
