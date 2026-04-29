import { z } from 'zod'
import {
  explicitProxyActivationStates,
  networkIngressVerificationStatuses,
} from './network-ingress-contract.mjs'

export const proxyIngressStates = explicitProxyActivationStates

export const targetActionabilityStates = ['ready', 'blocked']

export const proxyIngressCapabilityIds = {
  configuration_surface: 'network.proxy.configuration_surface',
  endpoint_applied: 'network.proxy.endpoint_applied',
  ingress_verified: 'network.proxy.ingress_verified',
}

export const proxyIngressStatusSchema = z.object({
  ingress_family: z.literal('explicit_proxy_ingress'),
  state: z.enum(proxyIngressStates),
  blocking_reasons: z.array(z.string()),
  activation_requirements: z.array(z.string()),
  verification_status: z.enum(networkIngressVerificationStatuses),
  source: z.enum(['provider_baseline', 'session_runtime']),
}).strict()

export const targetActionabilitySchema = z.object({
  runtime_state: z.enum(targetActionabilityStates),
  blocking_reasons: z.array(z.string()),
  blocked_goal: z.string().nullable().optional(),
  recommended_probe_kind: z.enum(['prerequisite_probe', 'verification_probe', 'exploration_probe']).nullable().optional(),
  source: z.literal('target_actionability'),
}).strict()

export function validateProxyIngressStatus(value) {
  return proxyIngressStatusSchema.parse(value)
}

export function validateTargetActionability(value) {
  return targetActionabilitySchema.parse(value)
}
