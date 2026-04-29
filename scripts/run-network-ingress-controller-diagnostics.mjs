import { diagnoseWindowsMihomoControllers } from '../mcp/providers/network-ingress/windows-mihomo-controller-diagnostics.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import { buildSuggestedVerifyCommand } from './network-ingress-controller-handle.mjs'
import { resolveMihomoControllerIntake } from './network-ingress-controller-intake.mjs'

function parseInteger(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

function parseValueArg(argv, index, token) {
  const next = argv[index + 1]
  if (next == null || next.startsWith('--')) {
    throw new Error(`${token} requires a value.`)
  }
  return next
}

export function parseNetworkIngressControllerDiagnosticsArgs(argv = process.argv.slice(2)) {
  const parsed = {
    provider: null,
    ingressFamily: null,
    scopeTarget: null,
    providerInstanceIdentity: null,
    controllerTransport: null,
    controllerEndpoint: null,
    controllerSocketPath: null,
    controllerSecret: null,
    limit: 5,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    switch (token) {
      case '--provider':
        parsed.provider = parseValueArg(argv, index, token)
        index += 1
        break
      case '--ingress-family':
        parsed.ingressFamily = parseValueArg(argv, index, token)
        index += 1
        break
      case '--scope-target':
        parsed.scopeTarget = parseValueArg(argv, index, token)
        index += 1
        break
      case '--provider-instance-identity':
        parsed.providerInstanceIdentity = parseValueArg(argv, index, token)
        index += 1
        break
      case '--controller-transport':
        parsed.controllerTransport = parseValueArg(argv, index, token)
        index += 1
        break
      case '--controller-endpoint':
        parsed.controllerEndpoint = parseValueArg(argv, index, token)
        index += 1
        break
      case '--controller-socket-path':
        parsed.controllerSocketPath = parseValueArg(argv, index, token)
        index += 1
        break
      case '--controller-secret':
        parsed.controllerSecret = parseValueArg(argv, index, token)
        index += 1
        break
      case '--limit':
        parsed.limit = parseInteger(parseValueArg(argv, index, token), parsed.limit)
        index += 1
        break
      default:
        throw new Error(`Unknown argument: ${token}`)
    }
  }

  if (parsed.provider !== 'mihomo') {
    throw new Error('--provider must currently be "mihomo".')
  }
  if (parsed.ingressFamily !== 'external_managed_ingress') {
    throw new Error('--ingress-family must currently be "external_managed_ingress".')
  }

  const hasAnyExplicitHints = [
    parsed.providerInstanceIdentity,
    parsed.controllerTransport,
    parsed.controllerEndpoint,
    parsed.controllerSocketPath,
    parsed.controllerSecret,
  ].some(Boolean)

  if (hasAnyExplicitHints && !parsed.controllerTransport) {
    throw new Error('--controller-transport is required when explicit controller hints are provided.')
  }
  if (parsed.controllerTransport === 'http_controller' && !parsed.controllerEndpoint) {
    throw new Error('--controller-endpoint is required when --controller-transport is "http_controller".')
  }
  if (
    ['windows_named_pipe_controller', 'unix_socket_controller'].includes(parsed.controllerTransport)
    && !parsed.controllerSocketPath
  ) {
    throw new Error('--controller-socket-path is required for socket/named-pipe controller transports.')
  }

  return parsed
}

export async function runNetworkIngressControllerDiagnostics(options = {}) {
  const diagnoseImpl = options.diagnoseWindowsMihomoControllersImpl ?? diagnoseWindowsMihomoControllers
  let result
  try {
    const intake = await resolveMihomoControllerIntake(options)
    result = await diagnoseImpl({
      ...options,
      controllerCandidates: intake.controller_candidates,
    })
  } catch (error) {
    result = {
      provider: options.provider ?? 'mihomo',
      ingress_family: options.ingressFamily ?? 'external_managed_ingress',
      provider_profile: 'windows_mihomo',
      diagnosis_outcome: 'diagnosis_failed',
      recommended_candidate: null,
      candidates: [],
      reason_code: 'controller_diagnostics_failed',
      error_message: error instanceof Error ? error.message : String(error),
    }
  }

  return {
    ...result,
    suggested_verify_command: buildSuggestedVerifyCommand(result.recommended_candidate?.verify_args),
  }
}

async function main() {
  const parsed = parseNetworkIngressControllerDiagnosticsArgs()
  const result = await runNetworkIngressControllerDiagnostics(parsed)
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.diagnosis_outcome === 'candidates_diagnosed' ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
