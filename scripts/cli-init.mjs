import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createPlatformAdapters } from './agent-init/platform-adapters.mjs'
import { resolveClaudeConfigPath } from './agent-init/claude-config-paths.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import { normalizeRequestedPlatforms } from './agent-init/platform-targets.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export { createPlatformAdapters, normalizeRequestedPlatforms, resolveClaudeConfigPath }

function buildInitEnv(options = {}) {
  const mergedEnv = {
    ...(options.env ?? process.env),
  }

  if (options.cuaEnvFile) {
    mergedEnv.OPENREVERSE_CUA_ENV_FILE = options.cuaEnvFile
  }

  return mergedEnv
}

export async function generateCodexConfig(targetDir, options = {}) {
  const sourceRoot = options.sourceRoot ?? repoRoot
  const adapters = options.platformAdapters ?? createPlatformAdapters()
  return adapters.codex({ targetDir, sourceRoot, platform: 'codex', env: buildInitEnv(options) })
}

export async function generateClaudeConfig(targetDir, options = {}) {
  const sourceRoot = options.sourceRoot ?? repoRoot
  const adapters = options.platformAdapters ?? createPlatformAdapters()
  return adapters.claude({
    targetDir,
    sourceRoot,
    platform: 'claude',
    claudeConfigPath: options.claudeConfigPath,
    env: buildInitEnv(options),
  })
}

export async function generateOpenCodeConfig(targetDir, options = {}) {
  const sourceRoot = options.sourceRoot ?? repoRoot
  const adapters = options.platformAdapters ?? createPlatformAdapters()
  return adapters.opencode({ targetDir, sourceRoot, platform: 'opencode', env: buildInitEnv(options) })
}

export async function scaffoldAgentConfigs(targetDir, options = {}) {
  const platforms = normalizeRequestedPlatforms(options)
  const platformAdapters = options.platformAdapters ?? createPlatformAdapters()
  const reports = []

  if (platforms.includes('codex')) {
    reports.push(await generateCodexConfig(targetDir, { ...options, platformAdapters }))
  }
  if (platforms.includes('claude')) {
    reports.push(await generateClaudeConfig(targetDir, { ...options, platformAdapters }))
  }
  if (platforms.includes('opencode')) {
    reports.push(await generateOpenCodeConfig(targetDir, { ...options, platformAdapters }))
  }

  return {
    targetDir: path.resolve(targetDir),
    platforms,
    reports,
  }
}

async function main() {
  const args = process.argv.slice(2)
  const targetDir = args[0] ? path.resolve(args[0]) : process.cwd()
  const target = args.find((entry) => entry.startsWith('--target='))?.replace('--target=', '')
  const platformArg = args.find((entry) => entry.startsWith('--platforms='))
  const platforms = platformArg
    ? platformArg.replace('--platforms=', '').split(',').map((entry) => entry.trim()).filter(Boolean)
    : undefined
  const claudeConfigPath = args.find((entry) => entry.startsWith('--claude-config='))?.replace('--claude-config=', '')
  const cuaEnvFile = args.find((entry) => entry.startsWith('--cua-env-file='))?.replace('--cua-env-file=', '')

  const result = await scaffoldAgentConfigs(targetDir, { target, platforms, claudeConfigPath, cuaEnvFile })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
