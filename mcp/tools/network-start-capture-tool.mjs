import { createForcedLaneNetworkStartTool } from './network-start-tool-shared.mjs'

export function createNetworkStartCaptureTool(options = {}) {
  return createForcedLaneNetworkStartTool({
    name: 'network_start_capture',
    description: 'Start one session-scoped network capture through the default proxy path. This is a stable compatibility alias for network_start_proxy_capture.',
    captureLane: 'proxy',
    options,
  })
}
