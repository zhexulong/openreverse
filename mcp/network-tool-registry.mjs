import { createOpenReverseNetworkProvider } from './providers/openreverse-network-provider.mjs'
import { createToolRegistry } from './tool-registry-helpers.mjs'
import { createNetworkExportHarTool } from './tools/network-export-har-tool.mjs'
import { createNetworkGetFlowTool } from './tools/network-get-flow-tool.mjs'
import { createNetworkGetFlowSummaryTool } from './tools/network-get-flow-summary-tool.mjs'
import { createNetworkGetLastFlowReportTool } from './tools/network-get-last-flow-report-tool.mjs'
import { createNetworkGetLastReportTool } from './tools/network-get-last-report-tool.mjs'
import { createNetworkGetRequestTool } from './tools/network-get-request-tool.mjs'
import { createNetworkGetSummaryTool } from './tools/network-get-summary-tool.mjs'
import { createNetworkListFlowsTool } from './tools/network-list-flows-tool.mjs'
import { createNetworkListRequestsTool } from './tools/network-list-requests-tool.mjs'
import { createNetworkPreflightTool } from './tools/network-preflight-tool.mjs'
import { createNetworkPrepareLocalCaptureTool } from './tools/network-prepare-local-capture-tool.mjs'
import { createNetworkStartLocalCaptureTool } from './tools/network-start-local-capture-tool.mjs'
import { createNetworkStartProxyCaptureTool } from './tools/network-start-proxy-capture-tool.mjs'
import { createNetworkStartCaptureTool } from './tools/network-start-capture-tool.mjs'
import { createNetworkStatusTool } from './tools/network-status-tool.mjs'
import { createNetworkStopCaptureTool } from './tools/network-stop-capture-tool.mjs'

export function createOpenReverseNetworkToolRegistry(options = {}) {
  const networkOptions = {
    ...options,
    ...(options.network ?? {}),
    provider: options.network?.provider ?? options.provider ?? options.networkProvider,
  }
  delete networkOptions.network
  delete networkOptions.networkProvider
  const provider = networkOptions.provider ?? createOpenReverseNetworkProvider(networkOptions)
  const toolOptions = {
    ...networkOptions,
    provider,
  }

  return createToolRegistry([
    createNetworkExportHarTool(toolOptions),
    createNetworkGetFlowTool(toolOptions),
    createNetworkGetFlowSummaryTool(toolOptions),
    createNetworkGetLastFlowReportTool(toolOptions),
    createNetworkGetLastReportTool(toolOptions),
    createNetworkGetRequestTool(toolOptions),
    createNetworkGetSummaryTool(toolOptions),
    createNetworkListFlowsTool(toolOptions),
    createNetworkListRequestsTool(toolOptions),
    createNetworkPreflightTool(toolOptions),
    createNetworkPrepareLocalCaptureTool(toolOptions),
    createNetworkStartLocalCaptureTool(toolOptions),
    createNetworkStartProxyCaptureTool(toolOptions),
    createNetworkStartCaptureTool(toolOptions),
    createNetworkStatusTool(toolOptions),
    createNetworkStopCaptureTool(toolOptions),
  ])
}
