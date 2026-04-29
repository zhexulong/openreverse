import { validateIngressProviderProbe } from '../../../orchestration/runtime/network-ingress-contract.mjs'
import { createMihomoControllerClient } from './mihomo-controller-client.mjs'

function uniqueIntegers(values = []) {
  return [...new Set(
    values.filter((value) => Number.isInteger(value) && value > 0),
  )].sort((left, right) => left - right)
}

function buildListenerPorts(configs = {}, candidate = {}) {
  return uniqueIntegers([
    candidate?.shared_listener_ports ?? [],
    configs?.['mixed-port'],
    configs?.port,
    configs?.['socks-port'],
    configs?.['redir-port'],
    configs?.['tproxy-port'],
  ].flat())
}

function deriveProviderMode(configs = {}, candidate = {}) {
  if (configs?.tun?.enable === true) {
    return 'tun'
  }
  if (typeof candidate.system_proxy_owner === 'string' && candidate.system_proxy_owner.length > 0) {
    return 'system_proxy_managed_by_wrapper'
  }
  return 'mixed_proxy_only'
}

function deriveRouteControlConfidence({
  candidate = {},
  controllerTransport = 'unknown',
  sharedListenerPorts = [],
  readPathVerified = false,
} = {}) {
  if (!readPathVerified || controllerTransport === 'unknown') {
    return 'low'
  }
  if (
    sharedListenerPorts.length > 0
    && (
      typeof candidate.wrapper_owned_pipe_path === 'string'
      || typeof candidate.system_proxy_owner === 'string'
      || typeof candidate.tun_owner === 'string'
    )
  ) {
    return 'high'
  }
  return 'medium'
}

function deriveSharedDataPlaneReuse({
  configs = {},
  proxies = {},
  proxyProviders = {},
  rules = {},
  sharedListenerPorts = [],
} = {}) {
  if (
    sharedListenerPorts.length > 0
    || Object.keys(proxies?.proxies ?? {}).length > 0
    || Object.keys(proxyProviders?.providers ?? {}).length > 0
    || (rules?.rules ?? []).length > 0
    || Number.isInteger(configs?.['mixed-port'])
  ) {
    return 'verified'
  }
  return 'unknown'
}

function buildCoexistenceTruth(candidate = {}, configs = {}) {
  return {
    wrapper_owned_pipe_path: candidate.wrapper_owned_pipe_path ?? null,
    active_mihomo_process_ids: uniqueIntegers(candidate.active_mihomo_process_ids ?? []),
    shared_listener_ports: buildListenerPorts(configs, candidate),
  }
}

function buildDegradedProbeResult({
  providerInstanceIdentity,
  candidate = null,
  reasonCodes = [],
} = {}) {
  const ingressProviderProbe = validateIngressProviderProbe({
    provider_kind: 'mihomo',
    provider_instance_identity: providerInstanceIdentity ?? candidate?.provider_instance_identity ?? 'mihomo:unknown',
    controller_transport: candidate?.controller_transport ?? 'unknown',
    provider_mode: 'mixed_proxy_only',
    system_proxy_owner: candidate?.system_proxy_owner ?? null,
    tun_owner: candidate?.tun_owner ?? null,
    route_control_confidence: 'low',
    shared_data_plane_reuse: 'unknown',
    shared_control_plane_reuse: 'unknown',
    reason_codes: [...reasonCodes],
  })
  return {
    provider_kind: 'mihomo',
    provider_instance_identity: ingressProviderProbe.provider_instance_identity,
    ingress_provider_probe: ingressProviderProbe,
    coexistence_truth: {
      wrapper_owned_pipe_path: candidate?.wrapper_owned_pipe_path ?? null,
      active_mihomo_process_ids: uniqueIntegers(candidate?.active_mihomo_process_ids ?? []),
      shared_listener_ports: uniqueIntegers(candidate?.shared_listener_ports ?? []),
    },
    read_path_truth: null,
  }
}

function normalizeCandidates(controllerCandidates = []) {
  return controllerCandidates
    .filter((candidate) => candidate && typeof candidate === 'object')
    .map((candidate) => ({ ...candidate }))
}

async function resolveReachableCandidate({
  providerInstanceIdentity = null,
  controllerCandidates = [],
  createControllerClient,
} = {}) {
  const normalizedCandidates = normalizeCandidates(controllerCandidates)
  const matchingCandidates = providerInstanceIdentity
    ? normalizedCandidates.filter((candidate) => candidate.provider_instance_identity === providerInstanceIdentity)
    : normalizedCandidates

  if (providerInstanceIdentity && matchingCandidates.length === 0) {
    return {
      candidate: null,
      client: null,
      version: null,
      failureReason: 'provider_instance_identity_unresolved',
    }
  }

  for (const candidate of matchingCandidates) {
    try {
      const client = createControllerClient(candidate)
      const version = await client.version()
      return {
        candidate,
        client,
        version,
        failureReason: null,
      }
    } catch {}
  }

  return {
    candidate: matchingCandidates[0] ?? null,
    client: null,
    version: null,
    failureReason: matchingCandidates.length > 0
      ? 'controller_transport_unreachable'
      : 'provider_instance_identity_unresolved',
  }
}

export async function probeMihomoProvider({
  providerInstanceIdentity = null,
  controllerCandidates = [],
  createControllerClient = (candidate) => createMihomoControllerClient({ transport: candidate }),
} = {}) {
  const resolved = await resolveReachableCandidate({
    providerInstanceIdentity,
    controllerCandidates,
    createControllerClient,
  })

  if (!resolved.client || !resolved.candidate) {
    return buildDegradedProbeResult({
      providerInstanceIdentity,
      candidate: resolved.candidate,
      reasonCodes: [resolved.failureReason ?? 'controller_transport_unreachable'],
    })
  }

  try {
    const [configs, proxies, proxyProviders, rules] = await Promise.all([
      resolved.client.getConfigs(),
      resolved.client.getProxies(),
      resolved.client.getProxyProviders(),
      resolved.client.getRules(),
    ])

    const coexistenceTruth = buildCoexistenceTruth(resolved.candidate, configs)
    const ingressProviderProbe = validateIngressProviderProbe({
      provider_kind: 'mihomo',
      provider_instance_identity: resolved.candidate.provider_instance_identity ?? providerInstanceIdentity ?? 'mihomo:unknown',
      controller_transport: resolved.candidate.controller_transport,
      provider_mode: deriveProviderMode(configs, resolved.candidate),
      system_proxy_owner: resolved.candidate.system_proxy_owner ?? null,
      tun_owner: configs?.tun?.enable === true
        ? (resolved.candidate.tun_owner ?? 'mihomo')
        : (resolved.candidate.tun_owner ?? null),
      route_control_confidence: deriveRouteControlConfidence({
        candidate: resolved.candidate,
        controllerTransport: resolved.candidate.controller_transport,
        sharedListenerPorts: coexistenceTruth.shared_listener_ports,
        readPathVerified: true,
      }),
      shared_data_plane_reuse: deriveSharedDataPlaneReuse({
        configs,
        proxies,
        proxyProviders,
        rules,
        sharedListenerPorts: coexistenceTruth.shared_listener_ports,
      }),
      shared_control_plane_reuse: resolved.candidate.shared_control_plane_reuse ?? 'unknown',
      reason_codes: [],
    })

    return {
      provider_kind: 'mihomo',
      provider_instance_identity: ingressProviderProbe.provider_instance_identity,
      ingress_provider_probe: ingressProviderProbe,
      coexistence_truth: coexistenceTruth,
      read_path_truth: {
        version: resolved.version,
        configs,
        proxies,
        proxy_providers: proxyProviders,
        rules,
      },
    }
  } catch {
    return buildDegradedProbeResult({
      providerInstanceIdentity: resolved.candidate.provider_instance_identity ?? providerInstanceIdentity,
      candidate: resolved.candidate,
      reasonCodes: ['controller_read_path_failed'],
    })
  }
}
