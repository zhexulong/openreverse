import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

import {
  validateIngressProviderProbe,
  validateNetworkIngress,
} from '../../orchestration/runtime/network-ingress-contract.mjs'

export const networkIngressLiveProofStateArtifactPath = 'checkpoints/network-ingress-live-proof-state.json'

function getNetworkIngressLiveProofStatePath({ artifactsRoot, sessionId }) {
  return path.join(artifactsRoot, sessionId, networkIngressLiveProofStateArtifactPath)
}

function assertString(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field}_required`)
  }
}

function validateProxyEndpoint(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('proxy_endpoint_invalid')
  }
  assertString(value.host, 'proxy_endpoint.host')
  if (!Number.isInteger(value.port) || value.port <= 0) {
    throw new Error('proxy_endpoint.port_invalid')
  }
  return {
    host: value.host,
    port: value.port,
  }
}

function validateNetworkIngressLiveProofState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    throw new Error('state_invalid')
  }

  assertString(state.session_id, 'session_id')
  assertString(state.provider, 'provider')
  assertString(state.ingress_family, 'ingress_family')
  assertString(state.scope_mode, 'scope_mode')
  assertString(state.scope_target, 'scope_target')
  assertString(state.controller_transport, 'controller_transport')
  assertString(state.restore_path, 'restore_path')
  assertString(state.capture_id, 'capture_id')
  assertString(state.prepared_at, 'prepared_at')

  if (state.provider_instance_identity != null) {
    assertString(state.provider_instance_identity, 'provider_instance_identity')
  }
  if (state.controller_socket_path != null) {
    assertString(state.controller_socket_path, 'controller_socket_path')
  }
  if (state.controller_endpoint != null) {
    assertString(state.controller_endpoint, 'controller_endpoint')
  }
  if (state.controller_secret != null) {
    assertString(state.controller_secret, 'controller_secret')
  }

  return {
    session_id: state.session_id,
    provider: state.provider,
    ingress_family: state.ingress_family,
    scope_mode: state.scope_mode,
    scope_target: state.scope_target,
    provider_instance_identity: state.provider_instance_identity ?? null,
    controller_transport: state.controller_transport,
    controller_socket_path: state.controller_socket_path ?? null,
    controller_endpoint: state.controller_endpoint ?? null,
    controller_secret: state.controller_secret ?? null,
    restore_path: state.restore_path,
    capture_id: state.capture_id,
    proxy_endpoint: validateProxyEndpoint(state.proxy_endpoint),
    ingress_provider_probe: validateIngressProviderProbe(state.ingress_provider_probe),
    network_ingress_after_activate: validateNetworkIngress(state.network_ingress_after_activate),
    runtime_state: state.runtime_state && typeof state.runtime_state === 'object' && !Array.isArray(state.runtime_state)
      ? state.runtime_state
      : {},
    prepared_at: state.prepared_at,
  }
}

export async function writeNetworkIngressLiveProofState({ artifactsRoot, sessionId, state }) {
  const normalized = validateNetworkIngressLiveProofState({
    ...state,
    session_id: state?.session_id ?? sessionId,
  })
  const filePath = getNetworkIngressLiveProofStatePath({ artifactsRoot, sessionId })
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  return filePath
}

export async function readNetworkIngressLiveProofState({ artifactsRoot, sessionId }) {
  const filePath = getNetworkIngressLiveProofStatePath({ artifactsRoot, sessionId })
  if (!existsSync(filePath)) {
    return null
  }
  const raw = JSON.parse(await readFile(filePath, 'utf8'))
  return validateNetworkIngressLiveProofState(raw)
}

export async function clearNetworkIngressLiveProofState({ artifactsRoot, sessionId }) {
  const filePath = getNetworkIngressLiveProofStatePath({ artifactsRoot, sessionId })
  await rm(filePath, { force: true })
}
