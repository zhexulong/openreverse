import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

import { createOpenReverseUiaHostRuntime } from '../providers/openreverse-uia-host-runtime.mjs'
import { createWindowsUiaProvider } from '../providers/windows-uia-provider.mjs'
import { createOpenReverseUiaToolRegistry } from '../uia-tool-registry.mjs'
import { createBrokerManager } from '../runtime/broker-manager.mjs'
import { createBrokerHealthCheck, createServerApi, registerUiaTools } from './openreverse-server-common.mjs'

export function createOpenReverseUiaMcpServer(options = {}) {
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
  const provider = options.provider
    ?? options.uia?.provider
    ?? createWindowsUiaProvider({
      ...(options.uia ?? {}),
      runtime,
      fetchImpl: options.fetchImpl,
    })

  const toolRegistry = createOpenReverseUiaToolRegistry({
    ...(options.uia ?? {}),
    provider,
    runtime,
    fetchImpl: options.fetchImpl,
  })

  const server = new McpServer({
    name: 'openreverse-uia',
    version: '0.1.0',
    title: 'OpenReverse UIA MCP Server',
    description: 'UIA-grounded desktop observation and action capabilities for OpenReverse.',
  })

  registerUiaTools(server, toolRegistry)

  return createServerApi({
    server,
    toolRegistry,
    brokerManager,
    stopHandlers: [() => provider.stopRuntime?.()],
    endpointResolver(input = {}) {
      return options.uia?.brokerEndpoint ?? options.brokerEndpoint ?? input.endpoint
    },
  })
}
