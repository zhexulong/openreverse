import { z } from 'zod'
import {
  ingressProviderProbeSchema,
  networkIngressSchema,
} from '../../orchestration/runtime/network-ingress-contract.mjs'
import { proxyIngressStatusSchema } from '../../orchestration/runtime/proxy-ingress-prerequisite-contract.mjs'

export const networkToolNames = [
  'network_export_har',
  'network_get_flow',
  'network_get_flow_summary',
  'network_get_last_flow_report',
  'network_get_last_report',
  'network_get_request',
  'network_get_summary',
  'network_list_flows',
  'network_list_requests',
  'network_preflight',
  'network_prepare_local_capture',
  'network_start_local_capture',
  'network_start_proxy_capture',
  'network_start_capture',
  'network_status',
  'network_stop_capture',
]

export const networkCaptureScopeJsonSchema = {
  type: 'object',
  properties: {
    captureLane: {
      type: 'string',
      enum: ['proxy', 'local'],
    },
    mode: {
      type: 'string',
      enum: ['http_observe', 'http_observe_with_bodies'],
    },
    captureHttpBodies: { type: 'boolean' },
    captureRawTcpFlows: { type: 'boolean' },
    captureWebSockets: { type: 'boolean' },
    includeHosts: { type: 'array', items: { type: 'string' } },
    excludeHosts: { type: 'array', items: { type: 'string' } },
    tcpHostPatterns: { type: 'array', items: { type: 'string' } },
    bodySizeLimitBytes: { type: 'integer', minimum: 0 },
  },
}

export const networkCaptureScopeSchema = z.object({
  captureLane: z.enum(['proxy', 'local']).optional(),
  mode: z.enum(['http_observe', 'http_observe_with_bodies']).optional(),
  captureHttpBodies: z.boolean().optional(),
  captureRawTcpFlows: z.boolean().optional(),
  captureWebSockets: z.boolean().optional(),
  includeHosts: z.array(z.string()).optional(),
  excludeHosts: z.array(z.string()).optional(),
  tcpHostPatterns: z.array(z.string()).optional(),
  bodySizeLimitBytes: z.number().int().nonnegative().optional(),
})

export const networkProxyPathDescriptorSchema = z.object({
  path_kind: z.literal('proxy'),
  readiness_state: z.string(),
  binding_status: z.enum(['bound', 'not_bound', 'unknown', 'not_applicable']).optional(),
  proxy_endpoint: z.record(z.string(), z.unknown()).nullable().optional(),
  limitations: z.array(z.string()).optional(),
  blocking_reasons: z.array(z.string()).optional(),
}).passthrough()

export const networkLocalPathDescriptorSchema = z.object({
  path_kind: z.literal('local'),
  session_id: z.string().optional(),
  readiness_state: z.string(),
  attachment_mode: z.enum(['single_pid', 'pid_set', 'single_process_name', 'process_name_set', 'unbound']).optional(),
  binding_strategy: z.enum(['process_name_match', 'pid_snapshot']).optional(),
  membership_stability: z.enum(['stable', 'drift_detected', 'unknown']).optional(),
  root_target: z.object({
    process_name: z.string().nullable().optional(),
    pid: z.number().int().positive().nullable().optional(),
  }).passthrough().optional(),
  attached_pids: z.array(z.number().int().positive()).optional(),
  attached_process_names: z.array(z.string()).optional(),
  mediated_by_local_proxy: z.boolean().optional(),
  mediator_pids: z.array(z.number().int().positive()).optional(),
  same_host_path: z.boolean().optional(),
  binding_confidence: z.enum(['low', 'medium', 'high']).optional(),
  limitations: z.array(z.string()).optional(),
  blocking_reasons: z.array(z.string()).optional(),
}).passthrough()

export const networkPreflightResultSchema = z.object({
  network_ingress: networkIngressSchema.optional(),
  ingress_provider_probe: ingressProviderProbeSchema.optional(),
  proxy_ingress: proxyIngressStatusSchema.optional(),
}).passthrough()

// Canonical flow fields are the agent-facing contract.
// Legacy fields such as protocol/first_seen_at/request_ref/tls remain allowed
// only so existing persisted artifacts and callers can be read without a
// breaking migration.
const flowProtocolFamilyValues = ['http', 'websocket', 'ssh', 'tcp', 'tls', 'udp', 'unknown']
const flowTransportValues = ['tcp', 'udp']

export const networkFlowEndpointJsonSchema = {
  type: 'object',
  required: ['host', 'port'],
  properties: {
    host: { type: ['string', 'null'] },
    port: { type: ['integer', 'null'] },
  },
}

export const networkFlowEndpointSchema = z.object({
  host: z.string().nullable(),
  port: z.number().int().positive().nullable(),
})

export const networkFlowSummaryJsonSchema = {
  type: 'object',
  required: [
    'flow_id',
    'capture_id',
    'protocol_family',
    'transport',
    'direction',
    'endpoint',
    'started_at',
    'finished_at',
  ],
  properties: {
    flow_id: { type: 'string' },
    capture_id: { type: 'string' },
    protocol_family: { type: 'string', enum: flowProtocolFamilyValues },
    transport: { type: ['string', 'null'], enum: [...flowTransportValues, null] },
    direction: { type: 'string' },
    endpoint: networkFlowEndpointJsonSchema,
    started_at: { type: ['string', 'null'] },
    finished_at: { type: ['string', 'null'] },
    message_count: { type: 'integer' },
    byte_count: { type: 'integer' },
    tags: { type: 'array', items: { type: 'string' } },
    facets: {
      type: ['object', 'null'],
      additionalProperties: true,
    },
    protocol: { type: 'string' },
    host: { type: ['string', 'null'] },
    port: { type: ['integer', 'null'] },
    first_seen_at: { type: ['string', 'null'] },
    last_seen_at: { type: ['string', 'null'] },
    request_id: { type: ['string', 'null'] },
    request_ref: { type: ['string', 'null'] },
    tls: {
      type: ['object', 'null'],
      additionalProperties: true,
    },
  },
}

export const networkFlowSummarySchema = z.object({
  flow_id: z.string(),
  capture_id: z.string(),
  protocol_family: z.enum(flowProtocolFamilyValues),
  transport: z.enum(flowTransportValues).nullable(),
  direction: z.string(),
  endpoint: networkFlowEndpointSchema,
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  message_count: z.number().int().nonnegative().optional(),
  byte_count: z.number().int().nonnegative().optional(),
  tags: z.array(z.string()).optional(),
  facets: z.record(z.string(), z.unknown()).nullable().optional(),
  protocol: z.string().optional(),
  host: z.string().nullable().optional(),
  port: z.number().int().positive().nullable().optional(),
  first_seen_at: z.string().nullable().optional(),
  last_seen_at: z.string().nullable().optional(),
  request_id: z.string().nullable().optional(),
  request_ref: z.string().nullable().optional(),
  tls: z.record(z.string(), z.unknown()).nullable().optional(),
}).passthrough()

export const networkFlowDetailJsonSchema = {
  type: 'object',
  required: [
    'flow_id',
    'capture_id',
    'protocol_family',
    'transport',
    'direction',
    'endpoint',
    'started_at',
    'finished_at',
    'timing',
  ],
  properties: {
    ...networkFlowSummaryJsonSchema.properties,
    timing: {
      type: 'object',
      required: ['started_at', 'finished_at'],
      properties: {
        started_at: { type: ['string', 'null'] },
        finished_at: { type: ['string', 'null'] },
      },
      additionalProperties: true,
    },
    messages: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: true,
      },
    },
    payload_refs: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: true,
      },
    },
    raw_refs: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: true,
      },
    },
    flow_ref: { type: 'string' },
  },
}

export const networkFlowDetailSchema = networkFlowSummarySchema.extend({
  timing: z.object({
    started_at: z.string().nullable(),
    finished_at: z.string().nullable(),
  }).passthrough(),
  messages: z.array(z.record(z.string(), z.unknown())).optional(),
  payload_refs: z.array(z.record(z.string(), z.unknown())).optional(),
  raw_refs: z.array(z.record(z.string(), z.unknown())).optional(),
  flow_ref: z.string().optional(),
}).passthrough()

export const networkFlowViewSummaryJsonSchema = {
  type: 'object',
  required: [
    'flow_count',
    'protocol_buckets',
    'protocol_family_buckets',
    'transport_buckets',
    'direction_buckets',
    'started_at',
    'finished_at',
  ],
  properties: {
    flow_count: { type: 'integer', minimum: 0 },
    protocol_buckets: {
      type: 'object',
      additionalProperties: { type: 'integer' },
    },
    protocol_family_buckets: {
      type: 'object',
      additionalProperties: { type: 'integer' },
    },
    transport_buckets: {
      type: 'object',
      additionalProperties: { type: 'integer' },
    },
    direction_buckets: {
      type: 'object',
      additionalProperties: { type: 'integer' },
    },
    started_at: { type: ['string', 'null'] },
    finished_at: { type: ['string', 'null'] },
    first_seen_at: { type: ['string', 'null'] },
    last_seen_at: { type: ['string', 'null'] },
    flow_summary_ref: { type: ['string', 'null'] },
    capture_id: { type: 'string' },
  },
}

export const networkFlowViewSummarySchema = z.object({
  flow_count: z.number().int().nonnegative(),
  protocol_buckets: z.record(z.string(), z.number().int().nonnegative()),
  protocol_family_buckets: z.record(z.string(), z.number().int().nonnegative()),
  transport_buckets: z.record(z.string(), z.number().int().nonnegative()),
  direction_buckets: z.record(z.string(), z.number().int().nonnegative()),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  first_seen_at: z.string().nullable().optional(),
  last_seen_at: z.string().nullable().optional(),
  flow_summary_ref: z.string().nullable().optional(),
  capture_id: z.string().optional(),
}).passthrough()

const baseToolJsonProperties = {
  sessionId: { type: 'string' },
  targetProcessName: { type: 'string' },
  targetPid: { type: 'integer', minimum: 1 },
  captureId: { type: 'string' },
  flowId: { type: 'string' },
  requestId: { type: 'string' },
}

const baseToolZodShape = {
  sessionId: z.string(),
  targetProcessName: z.string().optional(),
  targetPid: z.number().int().positive().optional(),
  captureId: z.string().optional(),
  flowId: z.string().optional(),
  requestId: z.string().optional(),
}

export function createBaseNetworkToolJsonSchema(extraProperties = {}, required = []) {
  return {
    type: 'object',
    required: ['sessionId', ...required],
    properties: {
      ...baseToolJsonProperties,
      ...extraProperties,
    },
  }
}

export function createBaseNetworkToolZodSchema(extraShape = {}) {
  return z.object({
    ...baseToolZodShape,
    ...extraShape,
  }).passthrough()
}

export const networkFlowListResultSchema = z.object({
  flows: z.array(networkFlowSummarySchema),
  flow_summary: networkFlowViewSummarySchema,
  flow_report_ref: z.string().nullable().optional(),
}).passthrough()

export function createNetworkToolEnvelopeSchema(resultSchema = z.record(z.string(), z.unknown())) {
  return z.object({
    providerKind: z.string(),
    success: z.boolean().optional(),
    refusalReason: z.string().optional(),
    result: resultSchema.nullable().optional(),
    review: z.record(z.string(), z.unknown()).nullable().optional(),
    logs: z.array(z.any()).optional(),
  })
}

export const networkArtifactRefSchema = z.object({
  ref: z.string(),
  kind: z.enum(['report', 'summary', 'request_list', 'request_detail', 'flow_list', 'flow_detail', 'flow_summary', 'flow_report', 'har']),
  label: z.string().optional(),
  mimeType: z.string().optional(),
})

export const networkToolEnvelopeSchema = createNetworkToolEnvelopeSchema()
