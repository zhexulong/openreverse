import { createForcedLaneNetworkStartTool } from './network-start-tool-shared.mjs'

export function createNetworkStartLocalCaptureTool(options = {}) {
  return createForcedLaneNetworkStartTool({
    name: 'network_start_local_capture',
    description: 'Start one session-scoped local capture for one target process on the capture worker host. This is the advanced path and may require elevation.',
    captureLane: 'local',
    options,
  })
}
