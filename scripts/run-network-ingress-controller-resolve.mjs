import { discoverWindowsMihomoIngressHints } from '../mcp/providers/network-ingress/windows-mihomo-hint-discovery.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import { projectRecommendedControllerHandle } from './network-ingress-controller-handle.mjs'

function parseValueArg(argv, index, token) {
  const next = argv[index + 1]
  if (next == null || next.startsWith('--')) {
    throw new Error(`${token} requires a value.`)
  }
  return next
}

export function parseNetworkIngressControllerResolveArgs(argv = process.argv.slice(2)) {
  const parsed = {
    provider: null,
    ingressFamily: null,
    scopeMode: null,
    scopeTarget: null,
    json: false,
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
      case '--scope-mode':
        parsed.scopeMode = parseValueArg(argv, index, token)
        index += 1
        break
      case '--scope-target':
        parsed.scopeTarget = parseValueArg(argv, index, token)
        index += 1
        break
      case '--json':
        parsed.json = true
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

  if (parsed.scopeMode == null && parsed.scopeTarget != null) {
    parsed.scopeMode = 'process_name'
  }
  if (parsed.scopeMode != null && parsed.scopeMode !== 'process_name') {
    throw new Error('--scope-mode must currently be "process_name".')
  }
  if (parsed.scopeMode === 'process_name' && !parsed.scopeTarget) {
    throw new Error('--scope-target is required when --scope-mode is "process_name".')
  }

  return parsed
}

export async function runNetworkIngressControllerResolve(options = {}) {
  const discoverImpl = options.discoverWindowsMihomoIngressHintsImpl ?? discoverWindowsMihomoIngressHints
  const scopeMode = options.scopeMode ?? (options.scopeTarget ? 'process_name' : null)

  try {
    const result = await discoverImpl({
      provider: options.provider,
      ingressFamily: options.ingressFamily,
      scopeTarget: options.scopeTarget ?? null,
      includeProbe: true,
      limit: 1,
    })
    return projectRecommendedControllerHandle({
      result,
      scopeMode,
      scopeTarget: options.scopeTarget ?? null,
    })
  } catch (error) {
    return {
      resolution_outcome: 'resolution_failed',
      provider: options.provider ?? 'mihomo',
      ingress_family: options.ingressFamily ?? 'external_managed_ingress',
      provider_profile: 'windows_mihomo',
      scope_mode: scopeMode,
      scope_target: options.scopeTarget ?? null,
      provider_instance_identity: null,
      controller_transport: null,
      controller_endpoint: null,
      controller_socket_path: null,
      restore_path: null,
      probe_status: null,
      reason_codes: ['controller_resolution_failed'],
      verify_args: [],
      suggested_verify_command: null,
      error_message: error instanceof Error ? error.message : String(error),
    }
  }
}

async function main() {
  const parsed = parseNetworkIngressControllerResolveArgs()
  const result = await runNetworkIngressControllerResolve(parsed)
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.resolution_outcome === 'controller_resolved' ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
