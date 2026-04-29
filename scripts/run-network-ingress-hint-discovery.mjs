import { discoverWindowsMihomoIngressHints } from '../mcp/providers/network-ingress/windows-mihomo-hint-discovery.mjs'
import { isDirectExecution } from './direct-execution.mjs'

function parseBoolean(value, fallback = true) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false
  }
  return fallback
}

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

function shellQuote(value) {
  const stringValue = String(value)
  return /[\s"\\]/.test(stringValue)
    ? JSON.stringify(stringValue)
    : stringValue
}

export function parseNetworkIngressHintDiscoveryArgs(argv = process.argv.slice(2)) {
  const parsed = {
    provider: null,
    ingressFamily: null,
    scopeTarget: null,
    limit: 5,
    includeProbe: true,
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
      case '--limit':
        parsed.limit = parseInteger(parseValueArg(argv, index, token), parsed.limit)
        index += 1
        break
      case '--include-probe':
        parsed.includeProbe = parseBoolean(parseValueArg(argv, index, token), true)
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

  return parsed
}

function buildSuggestedVerifyCommand(candidate = null) {
  if (!candidate || !Array.isArray(candidate.verify_args) || candidate.verify_args.length === 0) {
    return null
  }
  return `npm run verify:network-ingress -- ${candidate.verify_args.map(shellQuote).join(' ')}`
}

export async function runNetworkIngressHintDiscovery(options = {}) {
  const discoverImpl = options.discoverWindowsMihomoIngressHintsImpl ?? discoverWindowsMihomoIngressHints
  let result
  try {
    result = await discoverImpl(options)
  } catch (error) {
    result = {
      provider: options.provider ?? 'mihomo',
      ingress_family: options.ingressFamily ?? 'external_managed_ingress',
      provider_profile: 'windows_mihomo',
      discovery_outcome: 'discovery_failed',
      recommended_candidate: null,
      candidates: [],
      reason_code: 'hint_discovery_failed',
      error_message: error instanceof Error ? error.message : String(error),
    }
  }
  return {
    ...result,
    suggested_verify_command: buildSuggestedVerifyCommand(result.recommended_candidate),
  }
}

async function main() {
  const parsed = parseNetworkIngressHintDiscoveryArgs()
  const result = await runNetworkIngressHintDiscovery(parsed)
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.discovery_outcome === 'candidates_found' ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
