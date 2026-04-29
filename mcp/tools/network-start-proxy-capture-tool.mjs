import { createForcedLaneNetworkStartTool } from './network-start-tool-shared.mjs'

export function createNetworkStartProxyCaptureTool(options = {}) {
  return createForcedLaneNetworkStartTool({
    name: 'network_start_proxy_capture',
    description: 'Start one session-scoped proxy capture. Returns the loopback proxy endpoint the client must use explicitly.',
    captureLane: 'proxy',
    options,
  })
}
