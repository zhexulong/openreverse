import { z } from 'zod'

export const networkIngressKinds = [
  'explicit_proxy_ingress',
  'external_managed_ingress',
]

export const networkIngressVerificationStatuses = [
  'not_verified',
  'verified',
]

export const networkIngressSources = [
  'provider_baseline',
  'session_runtime',
]

export const explicitProxyActivationStates = [
  'activation_required',
  'observed_configuration_surface',
  'observed_endpoint_applied',
  'verified',
]

export const externalManagedProviderKinds = [
  'mihomo',
]

export const externalManagedProviderModes = [
  'tun',
  'mixed_proxy_only',
  'system_proxy_managed_by_wrapper',
]

export const externalManagedOwnershipModes = [
  'shared_existing_provider',
]

export const externalManagedCoexistenceModes = [
  'shared_existing_provider',
]

export const externalManagedControllerTransports = [
  'http_controller',
  'unix_socket_controller',
  'windows_named_pipe_controller',
  'unknown',
]

export const externalManagedProbeStatuses = [
  'probe_required',
  'read_path_verified',
  'write_path_verified',
  'degraded',
  'blocked',
]

export const externalManagedActivationStates = [
  'activation_required',
  'provider_ready',
  'overlay_applied',
  'verified',
  'degraded',
]

export const externalManagedOverlayModes = [
  'bounded_overlay',
]

export const externalManagedRestoreConvergenceStates = [
  'not_applicable',
  'unknown',
  'pending',
  'verified',
  'degraded',
]

export const externalManagedSharedDataPlaneReuseStates = [
  'unknown',
  'verified',
  'degraded',
]

export const externalManagedSharedControlPlaneReuseStates = [
  'unknown',
  'bounded_overlay_injection_verified',
  'degraded',
]

export const externalManagedRouteControlConfidenceLevels = [
  'low',
  'medium',
  'high',
]

const targetHintsSchema = z.object({
  process_name: z.string().nullable().optional(),
  process_path: z.string().nullable().optional(),
}).passthrough()

const proxyEndpointSchema = z.object({
  host: z.string(),
  port: z.number().int().positive(),
}).strict()

const commonNetworkIngressShape = {
  verification_status: z.enum(networkIngressVerificationStatuses),
  reason_codes: z.array(z.string()),
  scope_mode: z.string(),
  scope_target: z.string().nullable(),
  target_hints: targetHintsSchema,
  proxy_endpoint: proxyEndpointSchema,
  trust_preconditions: z.record(z.string(), z.unknown()),
  exclusion_set: z.array(z.string()),
  restore_strategy: z.string(),
  source: z.enum(networkIngressSources),
}

export const explicitProxyNetworkIngressSchema = z.object({
  ingress_kind: z.literal('explicit_proxy_ingress'),
  activation_state: z.enum(explicitProxyActivationStates),
  ...commonNetworkIngressShape,
  activation_requirements: z.array(z.string()),
}).strict()

export const externalManagedNetworkIngressSchema = z.object({
  ingress_kind: z.literal('external_managed_ingress'),
  activation_state: z.enum(externalManagedActivationStates),
  ...commonNetworkIngressShape,
  provider_kind: z.enum(externalManagedProviderKinds),
  provider_mode: z.enum(externalManagedProviderModes),
  ownership_mode: z.enum(externalManagedOwnershipModes),
  coexistence_mode: z.enum(externalManagedCoexistenceModes),
  controller_transport: z.enum(externalManagedControllerTransports),
  probe_status: z.enum(externalManagedProbeStatuses),
  overlay_mode: z.enum(externalManagedOverlayModes),
  restore_convergence_state: z.enum(externalManagedRestoreConvergenceStates),
  shared_data_plane_reuse: z.enum(externalManagedSharedDataPlaneReuseStates),
  shared_control_plane_reuse: z.enum(externalManagedSharedControlPlaneReuseStates),
  route_control_confidence: z.enum(externalManagedRouteControlConfidenceLevels),
}).strict()

export const networkIngressSchema = z.discriminatedUnion('ingress_kind', [
  explicitProxyNetworkIngressSchema,
  externalManagedNetworkIngressSchema,
])

export const ingressProviderProbeSchema = z.object({
  provider_kind: z.enum(externalManagedProviderKinds),
  provider_instance_identity: z.string(),
  controller_transport: z.enum(externalManagedControllerTransports),
  provider_mode: z.enum(externalManagedProviderModes),
  system_proxy_owner: z.string().nullable(),
  tun_owner: z.string().nullable(),
  route_control_confidence: z.enum(externalManagedRouteControlConfidenceLevels),
  shared_data_plane_reuse: z.enum(externalManagedSharedDataPlaneReuseStates),
  shared_control_plane_reuse: z.enum(externalManagedSharedControlPlaneReuseStates),
  reason_codes: z.array(z.string()),
}).strict()

export function validateNetworkIngress(value) {
  return networkIngressSchema.parse(value)
}

export function validateIngressProviderProbe(value) {
  return ingressProviderProbeSchema.parse(value)
}
