import {
  finalizeDiscoverySession,
  startDiscoverySession,
  submitDiscoveryProposal,
} from '../../orchestration/discovery/discovery-session-protocol.mjs'
import { runDiscoverySession } from '../../orchestration/discovery/run-discovery-session.mjs'
import { discoverySessionCanonicalRouteId } from '../../orchestration/runtime/packet-contracts.mjs'

const targetHintSchema = {
  type: 'object',
  properties: {
    process_name: { type: 'string' },
    window_title: { type: 'string' },
    target_description: { type: 'string' },
  },
  additionalProperties: false,
}

const objectiveSketchSchema = {
  type: 'object',
  required: ['objective_family', 'summary'],
  properties: {
    objective_family: { type: 'string' },
    summary: { type: 'string' },
  },
  additionalProperties: false,
}

const budgetSchema = {
  type: 'object',
  properties: {
    max_steps: { type: 'number' },
    max_idle_revisits: { type: 'number' },
  },
  additionalProperties: false,
}

const knowledgeRefSchema = {
  type: 'object',
  required: ['target_class', 'target_identity', 'target_version'],
  properties: {
    target_class: { type: 'string' },
    target_identity: { type: 'string' },
    target_version: { type: 'string' },
  },
  additionalProperties: false,
}

const networkPrerequisitesSchema = {
  type: 'object',
  properties: {
    requires_proxy_request_send_surface: { type: 'boolean' },
  },
  additionalProperties: false,
}

const ingressFamiliesSchema = {
  type: 'array',
  items: {
    type: 'string',
    enum: ['explicit_proxy_ingress', 'external_managed_ingress'],
  },
}

const externalManagedProviderHintsSchema = {
  type: 'object',
  properties: {
    provider_kinds: {
      type: 'array',
      items: {
        type: 'string',
        enum: ['mihomo'],
      },
    },
  },
  additionalProperties: false,
}

const preparedProxyPathSchema = {
  type: 'object',
  properties: {
    path_kind: {
      type: 'string',
      enum: ['proxy'],
    },
    session_id: { type: 'string' },
    readiness_state: { type: 'string' },
    binding_status: {
      type: 'string',
      enum: ['bound', 'not_bound', 'unknown', 'not_applicable'],
    },
    proxy_endpoint: {
      type: ['object', 'null'],
      additionalProperties: true,
    },
    limitations: {
      type: 'array',
      items: { type: 'string' },
    },
    blocking_reasons: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  additionalProperties: true,
}

function createCommonOptions(options = {}) {
  return {
    repoRoot: options.repoRoot,
    artifactsRoot: options.artifactsRoot,
    fetchImpl: options.fetchImpl,
    client: options.client,
    uia: options.uia,
    uiaProvider: options.uiaProvider,
    cua: options.cua,
    cuaProvider: options.cuaProvider,
    networkProvider: options.networkProvider,
    brokerEndpoint: options.brokerEndpoint,
    uiaBrokerEndpoint: options.uiaBrokerEndpoint,
  }
}

export function createRunDiscoverySessionTool(options = {}) {
  const runDiscoverySessionImpl = options.runDiscoverySessionImpl ?? runDiscoverySession

  return {
    name: 'run_discovery_session',
    description: 'Compatibility batch entry: run a bounded discovery session and persist discovery checkpoints and summary artifacts in one call.',
    inputSchema: {
      type: 'object',
      required: ['sessionId'],
      properties: {
        sessionId: { type: 'string' },
        processName: { type: 'string' },
        networkCaptureMode: {
          type: 'string',
          enum: ['proxy', 'local'],
        },
        packId: { type: 'string' },
        catalogId: { type: 'string' },
        workflowFamilyId: { type: 'string' },
        targetHint: targetHintSchema,
        objectiveSketch: objectiveSketchSchema,
        budget: budgetSchema,
        networkPrerequisites: networkPrerequisitesSchema,
        preparedProxyPath: preparedProxyPathSchema,
        acceptedIngressFamilies: ingressFamiliesSchema,
        preferredIngressFamily: {
          type: 'string',
          enum: ['explicit_proxy_ingress', 'external_managed_ingress'],
        },
        externalManagedProviderHints: externalManagedProviderHintsSchema,
        knowledgeRef: knowledgeRefSchema,
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
        windowTitle: { type: 'string' },
        maxSteps: { type: 'number' },
        maxIdleRevisits: { type: 'number' },
        brokerEndpoint: { type: 'string' },
      },
    },
    async execute(input) {
      const result = await runDiscoverySessionImpl({
        ...createCommonOptions(options),
        sessionId: input.sessionId,
        packId: input.packId,
        catalogId: input.catalogId,
        workflowFamilyId: input.workflowFamilyId,
        targetHint: input.targetHint,
        objectiveSketch: input.objectiveSketch,
        budget: input.budget,
        networkCaptureMode: input.networkCaptureMode,
        networkPrerequisites: input.networkPrerequisites,
        preparedProxyPath: input.preparedProxyPath,
        acceptedIngressFamilies: input.acceptedIngressFamilies,
        preferredIngressFamily: input.preferredIngressFamily,
        externalManagedProviderHints: input.externalManagedProviderHints,
        knowledgeRef: input.knowledgeRef,
        targetIdentity: input.targetIdentity,
        targetVersion: input.targetVersion,
        processName: input.processName,
        windowTitle: input.windowTitle,
        targetWindow: {
          process_name: input.processName ?? input.targetHint?.process_name,
          title: input.windowTitle ?? input.targetHint?.window_title,
        },
        maxSteps: input.maxSteps,
        maxIdleRevisits: input.maxIdleRevisits,
        brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
      })

      return {
        routeId: result.routeId ?? discoverySessionCanonicalRouteId,
        providerKind: result.providerKind,
        sessionId: result.sessionId,
        stopReason: result.stopReason,
        runtimeStopReason: result.runtimeStopReason,
        artifactRoot: result.artifactRoot,
        summary: result.summary,
        disposition: result.disposition,
      }
    },
  }
}

export function createStartDiscoverySessionTool(options = {}) {
  const startDiscoverySessionImpl = options.startDiscoverySessionImpl ?? startDiscoverySession

  return {
    name: 'start_discovery_session',
    description: 'Primary generic discovery entry: start a proposal-driven discovery session, persist the run contract and initial observation, and return the current proposal context.',
    inputSchema: {
      type: 'object',
      required: ['sessionId'],
      properties: {
        sessionId: { type: 'string' },
        processName: { type: 'string' },
        networkCaptureMode: {
          type: 'string',
          enum: ['proxy', 'local'],
        },
        packId: { type: 'string' },
        catalogId: { type: 'string' },
        workflowFamilyId: { type: 'string' },
        targetHint: targetHintSchema,
        objectiveSketch: objectiveSketchSchema,
        budget: budgetSchema,
        networkPrerequisites: networkPrerequisitesSchema,
        preparedProxyPath: preparedProxyPathSchema,
        acceptedIngressFamilies: ingressFamiliesSchema,
        preferredIngressFamily: {
          type: 'string',
          enum: ['explicit_proxy_ingress', 'external_managed_ingress'],
        },
        externalManagedProviderHints: externalManagedProviderHintsSchema,
        knowledgeRef: knowledgeRefSchema,
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
        windowTitle: { type: 'string' },
        brokerEndpoint: { type: 'string' },
      },
    },
    async execute(input) {
      const result = await startDiscoverySessionImpl({
        ...createCommonOptions(options),
        sessionId: input.sessionId,
        packId: input.packId,
        catalogId: input.catalogId,
        workflowFamilyId: input.workflowFamilyId,
        targetHint: input.targetHint,
        objectiveSketch: input.objectiveSketch,
        budget: input.budget,
        networkCaptureMode: input.networkCaptureMode,
        networkPrerequisites: input.networkPrerequisites,
        preparedProxyPath: input.preparedProxyPath,
        acceptedIngressFamilies: input.acceptedIngressFamilies,
        preferredIngressFamily: input.preferredIngressFamily,
        externalManagedProviderHints: input.externalManagedProviderHints,
        knowledgeRef: input.knowledgeRef,
        targetIdentity: input.targetIdentity,
        targetVersion: input.targetVersion,
        processName: input.processName,
        windowTitle: input.windowTitle,
        brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
      })
      return {
        routeId: result.routeId ?? discoverySessionCanonicalRouteId,
        ...result,
      }
    },
  }
}

export function createSubmitDiscoveryProposalTool(options = {}) {
  const submitDiscoveryProposalImpl = options.submitDiscoveryProposalImpl ?? submitDiscoveryProposal

  return {
    name: 'submit_discovery_proposal',
    description: 'Primary proposal-driven turn entry: submit one agent-authored proposal for an existing discovery session and return the next observation or stop condition.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'proposalId', 'requestedLane', 'actionKind'],
      properties: {
        sessionId: { type: 'string' },
        proposalId: { type: 'string' },
        requestedLane: { type: 'string' },
        actionKind: { type: 'string' },
        targetRef: {},
        payload: {},
        postconditionIntent: {},
        visualHints: {
          type: 'array',
          items: {},
        },
        riskClass: { type: 'string' },
        brokerEndpoint: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(input) {
      const result = await submitDiscoveryProposalImpl({
        ...createCommonOptions(options),
        sessionId: input.sessionId,
        proposalId: input.proposalId,
        requestedLane: input.requestedLane,
        actionKind: input.actionKind,
        targetRef: input.targetRef,
        payload: input.payload,
        postconditionIntent: input.postconditionIntent,
        visualHints: input.visualHints,
        riskClass: input.riskClass,
        brokerEndpoint: input.brokerEndpoint ?? options.brokerEndpoint,
      })
      return {
        routeId: result.routeId ?? discoverySessionCanonicalRouteId,
        ...result,
      }
    },
  }
}

export function createFinalizeDiscoverySessionTool(options = {}) {
  const finalizeDiscoverySessionImpl = options.finalizeDiscoverySessionImpl ?? finalizeDiscoverySession

  return {
    name: 'finalize_discovery_session',
    description: 'Primary proposal-driven close entry: finalize one discovery session into canonical summary, disposition, and bundle artifacts.',
    inputSchema: {
      type: 'object',
      required: ['sessionId'],
      properties: {
        sessionId: { type: 'string' },
        stopReason: { type: 'string' },
        runtimeStopReason: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(input) {
      const result = await finalizeDiscoverySessionImpl({
        ...createCommonOptions(options),
        sessionId: input.sessionId,
        stopReason: input.stopReason,
        runtimeStopReason: input.runtimeStopReason,
      })
      return {
        routeId: result.routeId ?? discoverySessionCanonicalRouteId,
        ...result,
      }
    },
  }
}
