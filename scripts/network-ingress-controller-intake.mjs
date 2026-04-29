import {
  buildExplicitControllerCandidates,
  buildResolvedControllerCandidates,
  summarizeResolvedControllerHandle,
} from './network-ingress-controller-handle.mjs'
import { runNetworkIngressControllerResolve as runDefaultNetworkIngressControllerResolve } from './run-network-ingress-controller-resolve.mjs'

export async function resolveMihomoControllerIntake(options = {}) {
  const explicitControllerCandidates = buildExplicitControllerCandidates(options)
  if (explicitControllerCandidates) {
    return {
      intake_mode: 'explicit',
      resolved_controller: null,
      controller_candidates: explicitControllerCandidates,
    }
  }

  const runNetworkIngressControllerResolve = options.runNetworkIngressControllerResolveImpl
    ?? runDefaultNetworkIngressControllerResolve
  const resolvedController = await runNetworkIngressControllerResolve({
    provider: options.provider ?? 'mihomo',
    ingressFamily: options.ingressFamily ?? 'external_managed_ingress',
    scopeMode: options.scopeMode ?? (options.scopeTarget ? 'process_name' : null),
    scopeTarget: options.scopeTarget ?? null,
  })

  return {
    intake_mode: 'resolved',
    resolved_controller: summarizeResolvedControllerHandle(resolvedController),
    controller_candidates: buildResolvedControllerCandidates(resolvedController),
  }
}
