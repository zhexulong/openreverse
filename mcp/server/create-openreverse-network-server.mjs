import os from 'node:os'
import path from 'node:path'

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

import { createOpenReverseNetworkToolRegistry } from '../network-tool-registry.mjs'
import { createOpenReverseNetworkProvider } from '../providers/openreverse-network-provider.mjs'
import { createOpenReverseResourceRegistry } from '../resource-registry.mjs'
import { createServerApi, registerNetworkTools, registerResources } from './openreverse-server-common.mjs'

export function createOpenReverseNetworkMcpServer(options = {}) {
  const artifactsRoot = options.artifactsRoot ?? path.join(os.tmpdir(), 'openreverse-artifacts')
  const networkProvider = options.networkProvider
    ?? options.network?.provider
    ?? createOpenReverseNetworkProvider({
      ...(options.network ?? {}),
      ...options,
      artifactsRoot,
    })
  const toolRegistry = createOpenReverseNetworkToolRegistry({
    ...options,
    network: {
      ...(options.network ?? {}),
      provider: networkProvider,
    },
    artifactsRoot,
  })
  const resourceRegistry = createOpenReverseResourceRegistry({
    artifactsRoot,
    resourceScopes: ['network'],
    networkRuntimeConfig: () => networkProvider.getRuntimeConfig?.() ?? {
      runtime_topology: options.runtimeTopology ?? options.network?.runtimeTopology ?? 'windows_hosted',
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
    name: 'openreverse-network',
    version: '0.1.0',
    title: 'OpenReverse Network MCP Server',
    description: 'Session-scoped network observation capabilities for OpenReverse.',
  })

  registerNetworkTools(server, toolRegistry)
  registerResources(server, resourceRegistry, { resourceScopes: ['network'] })

  return createServerApi({
    server,
    toolRegistry,
    resourceRegistry,
    stopHandlers: [() => networkProvider.dispose?.()],
    endpointResolver(input = {}) {
      return options.network?.brokerEndpoint ?? options.brokerEndpoint ?? input.endpoint
    },
    teardownHandlers: [() => networkProvider.teardownRuntime?.() ?? networkProvider.stopRuntime?.()],
  })
}
