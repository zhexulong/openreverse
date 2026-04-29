import { composeToolRegistries, createToolRegistry } from './tool-registry-helpers.mjs'
import { createOpenReverseNetworkToolRegistry } from './network-tool-registry.mjs'
import { createSessionMutationToolRegistry } from './session-mutation-tool-registry.mjs'
import { createOpenReverseUiaToolRegistry } from './uia-tool-registry.mjs'
import { createOpenReverseCuaToolRegistry } from './cua-tool-registry.mjs'
import {
  createFinalizeDiscoverySessionTool,
  createRunDiscoverySessionTool,
  createStartDiscoverySessionTool,
  createSubmitDiscoveryProposalTool,
} from './tools/discovery-session-tool.mjs'
import { createNetworkCaptureTool } from './tools/network-capture-tool.mjs'
import { createReconcileSessionFindingsTool } from './tools/reconcile-session-findings-tool.mjs'
import { createRunCampaignSynthesisTool } from './tools/run-campaign-synthesis-tool.mjs'

export function createOpenReverseToolRegistry(options = {}) {
  const facadeOnlyRegistry = createToolRegistry([
    createNetworkCaptureTool(options.network),
    createStartDiscoverySessionTool({
      ...options.discovery,
      artifactsRoot: options.artifactsRoot,
      fetchImpl: options.fetchImpl,
      cua: options.cua,
      uia: options.uia,
      client: options.client,
      uiaProvider: options.uiaProvider,
      cuaProvider: options.cuaProvider,
      networkProvider: options.network?.provider,
    }),
    createSubmitDiscoveryProposalTool({
      ...options.discovery,
      artifactsRoot: options.artifactsRoot,
      fetchImpl: options.fetchImpl,
      cua: options.cua,
      uia: options.uia,
      client: options.client,
      uiaProvider: options.uiaProvider,
      cuaProvider: options.cuaProvider,
      networkProvider: options.network?.provider,
    }),
    createFinalizeDiscoverySessionTool({
      ...options.discovery,
      artifactsRoot: options.artifactsRoot,
      fetchImpl: options.fetchImpl,
      cua: options.cua,
      uia: options.uia,
      client: options.client,
      uiaProvider: options.uiaProvider,
      cuaProvider: options.cuaProvider,
      networkProvider: options.network?.provider,
    }),
    createRunDiscoverySessionTool({
      ...options.discovery,
      artifactsRoot: options.artifactsRoot,
      fetchImpl: options.fetchImpl,
      cua: options.cua,
      uia: options.uia,
      client: options.client,
      uiaProvider: options.uiaProvider,
      cuaProvider: options.cuaProvider,
      networkProvider: options.network?.provider,
    }),
    createReconcileSessionFindingsTool({
      artifactsRoot: options.artifactsRoot,
    }),
    createRunCampaignSynthesisTool({
      artifactsRoot: options.artifactsRoot,
    }),
  ])

  return composeToolRegistries(
    createOpenReverseUiaToolRegistry({
      ...(options.uia ?? {}),
      fetchImpl: options.fetchImpl,
      runtime: options.runtime,
      provider: options.uia?.provider ?? options.uiaProvider,
    }),
    createOpenReverseCuaToolRegistry(options),
    createOpenReverseNetworkToolRegistry(options),
    createSessionMutationToolRegistry({
      artifactsRoot: options.artifactsRoot,
    }),
    facadeOnlyRegistry,
  )
}
