import { existsSync } from 'node:fs'
import { lstat, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { listRuntimeOwnedCanonicalPathPatterns } from '../../evidence/policies/runtime-owned-path-policy.mjs'
import { resolveClaudeConfigPath } from './claude-config-paths.mjs'
import { mergeCodexConfigToml, mergeContextServers, mergeMcpServers } from './config-merge.mjs'

function escapeTomlString(value) {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
}

function firstDefinedString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return null
}

function buildCuaEnvBindings(sourceRoot, env = {}) {
  const envFilePath = firstDefinedString(
    env.OPENREVERSE_CUA_ENV_FILE,
    path.join(sourceRoot, '.env.local'),
  )

  return {
    ...(envFilePath ? { OPENREVERSE_CUA_ENV_FILE: envFilePath } : {}),
  }
}

function buildCodexEnvInlineTable(sourceRoot, env = {}) {
  const entries = Object.entries(buildCuaEnvBindings(sourceRoot, env))

  if (entries.length === 0) {
    return ''
  }

  return `env = { ${entries.map(([key, value]) => `${key} = "${escapeTomlString(value)}"`).join(', ')} }\n`
}

async function writeJson(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

async function readJsonObject(filePath) {
  if (!existsSync(filePath)) {
    return {}
  }

  return JSON.parse(await readFile(filePath, 'utf8'))
}

async function ensureSymlink(targetPath, linkPath) {
  await mkdir(path.dirname(linkPath), { recursive: true })

  if (existsSync(linkPath)) {
    const current = await lstat(linkPath)
    if (current.isSymbolicLink()) {
      return linkPath
    }
    await rm(linkPath, { recursive: true, force: true })
  }

  const relativeTarget = path.relative(path.dirname(linkPath), targetPath) || '.'
  await symlink(relativeTarget, linkPath, 'dir')
  return linkPath
}

async function ensureSkillLinks(sourceRoot, targetRoot) {
  await mkdir(path.dirname(targetRoot), { recursive: true })

  if (!existsSync(targetRoot)) {
    const relativeTarget = path.relative(path.dirname(targetRoot), sourceRoot) || '.'
    await symlink(relativeTarget, targetRoot, 'dir')
    return targetRoot
  }

  const current = await lstat(targetRoot)
  if (current.isSymbolicLink()) {
    return targetRoot
  }
  if (!current.isDirectory()) {
    throw new Error(`Cannot wire OpenReverse skills because ${targetRoot} already exists and is not a directory.`)
  }

  const sourceEntries = await readdir(sourceRoot, { withFileTypes: true })
  for (const entry of sourceEntries) {
    if (!entry.isDirectory()) {
      continue
    }

    const targetEntryPath = path.join(targetRoot, entry.name)
    if (existsSync(targetEntryPath)) {
      continue
    }

    const relativeTarget = path.relative(path.dirname(targetEntryPath), path.join(sourceRoot, entry.name)) || '.'
    await symlink(relativeTarget, targetEntryPath, 'dir')
  }

  return targetRoot
}

function buildNodeServerEntry(scriptPath, envBindings) {
  return {
    command: 'node',
    args: [scriptPath],
    ...(Object.keys(envBindings).length > 0 ? { env: envBindings } : {}),
  }
}

function buildMcpServerEntries(sourceRoot, env = {}) {
  const cuaEnvBindings = buildCuaEnvBindings(sourceRoot, env)
  return {
    'openreverse-mcp': buildNodeServerEntry(
      path.join(sourceRoot, 'scripts', 'run-openreverse-mcp-server.mjs'),
      cuaEnvBindings,
    ),
    'openreverse-uia': {
      command: 'node',
      args: [path.join(sourceRoot, 'scripts', 'run-openreverse-uia-mcp-server.mjs')],
    },
    'openreverse-cua': buildNodeServerEntry(
      path.join(sourceRoot, 'scripts', 'run-openreverse-cua-mcp-server.mjs'),
      cuaEnvBindings,
    ),
    'openreverse-network': {
      command: 'node',
      args: [path.join(sourceRoot, 'scripts', 'run-openreverse-network-mcp-server.mjs')],
    },
  }
}

function buildOpenCodeMcpEntries(sourceRoot, env = {}) {
  const cuaEnvBindings = buildCuaEnvBindings(sourceRoot, env)

  return {
    openreverse_mcp: {
      type: 'local',
      command: ['node', path.join(sourceRoot, 'scripts', 'run-openreverse-mcp-server.mjs')],
      ...(Object.keys(cuaEnvBindings).length > 0 ? { environment: cuaEnvBindings } : {}),
    },
    openreverse_uia: {
      type: 'local',
      command: ['node', path.join(sourceRoot, 'scripts', 'run-openreverse-uia-mcp-server.mjs')],
    },
    openreverse_cua: {
      type: 'local',
      command: ['node', path.join(sourceRoot, 'scripts', 'run-openreverse-cua-mcp-server.mjs')],
      ...(Object.keys(cuaEnvBindings).length > 0 ? { environment: cuaEnvBindings } : {}),
    },
    openreverse_network: {
      type: 'local',
      command: ['node', path.join(sourceRoot, 'scripts', 'run-openreverse-network-mcp-server.mjs')],
    },
  }
}

function uniqueStrings(values = []) {
  return [...new Set(values.filter((value) => typeof value === 'string' && value.trim().length > 0))]
}

function buildCanonicalPathGlobs() {
  return listRuntimeOwnedCanonicalPathPatterns()
}

function buildClaudePermissionRules() {
  return buildCanonicalPathGlobs().flatMap((pattern) => [
    `Read(${pattern})`,
    `Edit(${pattern})`,
  ])
}

function buildClaudeHookCommand() {
  return 'node "$CLAUDE_PROJECT_DIR/scripts/agent-init/run-openreverse-codex-hook.mjs" pre-tool-use'
}

function mergeClaudeSettings(existingSettings = {}) {
  const deny = uniqueStrings([
    ...(existingSettings.permissions?.deny ?? []),
    ...buildClaudePermissionRules(),
  ])
  const existingPreToolUse = Array.isArray(existingSettings.hooks?.PreToolUse)
    ? existingSettings.hooks.PreToolUse
    : []
  const hookCommand = buildClaudeHookCommand()
  const hasManagedHook = existingPreToolUse.some((entry) => (
    entry?.hooks?.some((hook) => hook?.command === hookCommand)
  ))
  const preToolUse = hasManagedHook
    ? existingPreToolUse
    : [
      ...existingPreToolUse,
      {
        matcher: '*',
        hooks: [
          {
            type: 'command',
            command: hookCommand,
          },
        ],
      },
    ]

  return {
    ...existingSettings,
    permissions: {
      ...(existingSettings.permissions ?? {}),
      deny,
    },
    hooks: {
      ...(existingSettings.hooks ?? {}),
      PreToolUse: preToolUse,
    },
    disableBypassPermissionsMode: 'disable',
  }
}

function buildOpenCodePermissionBlock() {
  const blockedPatterns = Object.fromEntries(buildCanonicalPathGlobs().map((pattern) => [pattern, 'deny']))
  return {
    read: blockedPatterns,
    edit: blockedPatterns,
    glob: blockedPatterns,
    grep: blockedPatterns,
    list: blockedPatterns,
  }
}

function buildOpenCodePluginContent(sourceRoot) {
  const escapedSourceRoot = JSON.stringify(sourceRoot)
  const escapedSkillsRoot = JSON.stringify(path.join(sourceRoot, 'skills'))
  const escapedHookModule = JSON.stringify(path.join(sourceRoot, 'scripts', 'agent-init', 'run-openreverse-codex-hook.mjs'))
  return `import path from 'node:path'
import { pathToFileURL } from 'node:url'

const sourceRoot = ${escapedSourceRoot}
const skillsRoot = ${escapedSkillsRoot}
const hookModulePath = ${escapedHookModule}
const { handlePreToolUse } = await import(pathToFileURL(hookModulePath).href)

function buildBootstrapText() {
  return [
    'OpenReverse runtime-boundary policy is active.',
    'Do not read or write runtime-owned canonical truth under runtime/, checkpoints/, claims/, reviews/, knowledge/, final/, or index.json directly.',
    'Use openreverse_* mutation tools for canonical updates. For agent-authored notes, reports, and JSON drafts under analysis/*, use openreverse_write_analysis_text or openreverse_write_analysis_json.',
    'For generic discovery, prefer the proposal-driven path: start_discovery_session / submit_discovery_proposal / finalize_discovery_session. Use run_discovery_session only for compatibility or batch-only cases.',
    'Use packet-first operating rules: read SessionPacket first, read TurnPacket only when SessionPacket.active_turn_id exists, and only deep-read resources when packet fields explicitly require it.',
    'Rely on current packets, observations, and runtime-owned resources over chat memory or prior target familiarity.',
    'Treat pilot specs, reports, and target-specific notes as evaluation context, not as a fixed step script.',
  ].join('\\n')
}

function normalizeToolName(tool) {
  switch (String(tool || '').toLowerCase()) {
    case 'write':
      return 'Write'
    case 'read':
      return 'Read'
    case 'edit':
      return 'Edit'
    case 'multiedit':
      return 'MultiEdit'
    case 'notebookedit':
      return 'NotebookEdit'
    case 'bash':
      return 'Bash'
    case 'glob':
      return 'Glob'
    case 'grep':
      return 'Grep'
    case 'ls':
    case 'list':
      return 'LS'
    case 'apply_patch':
    case 'applypatch':
      return 'apply_patch'
    default:
      return tool
  }
}

export const OpenReversePlugin = async () => {
  return {
    config: async (config) => {
      config.skills = config.skills || {}
      config.skills.paths = config.skills.paths || []
      if (!config.skills.paths.includes(skillsRoot)) {
        config.skills.paths.push(skillsRoot)
      }
    },
    'experimental.chat.messages.transform': async (_input, output) => {
      const firstUser = output.messages?.find((message) => message.info?.role === 'user')
      if (!firstUser || !Array.isArray(firstUser.parts) || firstUser.parts.length === 0) {
        return
      }
      if (firstUser.parts.some((part) => part.type === 'text' && part.text.includes('OpenReverse runtime-boundary policy is active.'))) {
        return
      }
      const reference = firstUser.parts[0]
      firstUser.parts.unshift({ ...reference, type: 'text', text: buildBootstrapText() })
    },
    'tool.execute.before': async (input, output) => {
      const payload = handlePreToolUse({
        cwd: output.args?.cwd || output.cwd || process.cwd(),
        hook_event_name: 'PreToolUse',
        tool_name: normalizeToolName(input.tool),
        tool_input: output.args || {},
      })
      if (payload) {
        throw new Error(payload.hookSpecificOutput.permissionDecisionReason)
      }
    },
  }
}
`
}

function buildCodexMcpToml(sourceRoot, env = {}) {
  return `[project]
name = "openreverse-target"

[skills]
path = ".agents/skills"

${buildCodexManagedServerToml(sourceRoot, env)}
`
}

function buildCodexManagedServerToml(sourceRoot, env = {}) {
  const sharedCuaEnv = buildCodexEnvInlineTable(sourceRoot, env)
  return `[mcp_servers.openreverse]
command = "node"
args = ["${escapeTomlString(path.join(sourceRoot, 'scripts', 'run-openreverse-mcp-server.mjs'))}"]
${sharedCuaEnv}

[mcp_servers.openreverse_uia]
command = "node"
args = ["${escapeTomlString(path.join(sourceRoot, 'scripts', 'run-openreverse-uia-mcp-server.mjs'))}"]

[mcp_servers.openreverse_cua]
command = "node"
args = ["${escapeTomlString(path.join(sourceRoot, 'scripts', 'run-openreverse-cua-mcp-server.mjs'))}"]
${sharedCuaEnv}

[mcp_servers.openreverse_network]
command = "node"
args = ["${escapeTomlString(path.join(sourceRoot, 'scripts', 'run-openreverse-network-mcp-server.mjs'))}"]
`
}

function buildCodexHookCommand(sourceRoot) {
  const hookScriptPath = path.join(sourceRoot, 'scripts', 'agent-init', 'run-openreverse-codex-hook.mjs')
  return `node "${hookScriptPath.replaceAll('"', '\\"')}" pre-tool-use`
}

function buildManagedCodexPreToolUseEntry(sourceRoot) {
  return {
    matcher: '*',
    hooks: [
      {
        type: 'command',
        command: buildCodexHookCommand(sourceRoot),
        statusMessage: 'OpenReverse: checking runtime-owned path policy',
      },
    ],
  }
}

function normalizeLegacyHookEntry(entry = {}) {
  if (entry && Array.isArray(entry.hooks)) {
    return entry
  }

  if (entry && entry.event && entry.command) {
    return {
      matcher: entry.matcher ?? '*',
      hooks: [
        {
          type: 'command',
          command: [entry.command, ...(entry.args ?? [])].join(' ').trim(),
        },
      ],
    }
  }

  return entry
}

function normalizeCodexHooksConfig(existingConfig = {}) {
  if (existingConfig && existingConfig.hooks && !Array.isArray(existingConfig.hooks)) {
    const hooks = {}
    for (const [eventName, entries] of Object.entries(existingConfig.hooks)) {
      hooks[eventName] = Array.isArray(entries)
        ? entries.map((entry) => normalizeLegacyHookEntry(entry))
        : []
    }
    return {
      hooks,
    }
  }

  if (Array.isArray(existingConfig?.hooks)) {
    const grouped = {}
    for (const entry of existingConfig.hooks) {
      const eventName = entry.event ?? 'PreToolUse'
      grouped[eventName] = grouped[eventName] ?? []
      grouped[eventName].push(normalizeLegacyHookEntry(entry))
    }
    return {
      hooks: grouped,
    }
  }

  return {
    hooks: {},
  }
}

function hasManagedCodexPreToolUse(entries = [], sourceRoot) {
  const expectedCommand = buildCodexHookCommand(sourceRoot)
  return entries.some((entry) => (
    entry?.hooks?.some((hook) => hook?.command === expectedCommand)
  ))
}

function mergeCodexHooks(existingConfig = {}, sourceRoot) {
  const normalized = normalizeCodexHooksConfig(existingConfig)
  const preToolUseEntries = normalized.hooks.PreToolUse ?? []

  if (!hasManagedCodexPreToolUse(preToolUseEntries, sourceRoot)) {
    preToolUseEntries.push(buildManagedCodexPreToolUseEntry(sourceRoot))
  }

  return {
    hooks: {
      ...normalized.hooks,
      PreToolUse: preToolUseEntries,
    },
  }
}

function buildCapabilityContract(fields) {
  return {
    tool_call_intercept: false,
    patch_intercept: false,
    file_write_intercept: false,
    analysis_write_surface: false,
    system_prompt_injection: false,
    skill_or_prompt_bootstrap: false,
    canonical_write_surface_exposed: true,
    policy_connection_mode: 'surface-withholding',
    surface_withholding_mechanism: 'none',
    ...fields,
  }
}

function minimumContractSatisfied(contract) {
  const hasIntercept = contract.tool_call_intercept || contract.patch_intercept || contract.file_write_intercept
  const hasWithholding = contract.canonical_write_surface_exposed === false
    && contract.surface_withholding_mechanism !== 'none'
  const hasBootstrap = contract.system_prompt_injection || contract.skill_or_prompt_bootstrap
  return Boolean((hasIntercept || hasWithholding) && hasBootstrap)
}

export function createPlatformAdapters(overrides = {}) {
  return {
    codex: overrides.codex ?? (async ({ targetDir, sourceRoot, env }) => {
      const codexDir = path.join(targetDir, '.codex')
      const skillsTarget = path.join(sourceRoot, 'skills')
      const configPath = path.join(codexDir, 'config.toml')
      const hooksPath = path.join(codexDir, 'hooks.json')

      await mkdir(codexDir, { recursive: true })
      await ensureSkillLinks(skillsTarget, path.join(targetDir, '.agents', 'skills'))

      const existingToml = existsSync(configPath)
        ? await readFile(configPath, 'utf8')
        : ''
      const tomlContent = existingToml
        ? mergeCodexConfigToml(existingToml, buildCodexManagedServerToml(sourceRoot, env), {
          skillsPath: '.agents/skills',
        })
        : buildCodexMcpToml(sourceRoot, env)
      const existingHooks = await readJsonObject(hooksPath)
      const hooksContent = mergeCodexHooks(existingHooks, sourceRoot)
      const capabilityContract = buildCapabilityContract({
        tool_call_intercept: true,
        analysis_write_surface: true,
        skill_or_prompt_bootstrap: true,
        canonical_write_surface_exposed: false,
        policy_connection_mode: 'tool-intercept',
        surface_withholding_mechanism: 'not-needed',
      })

      await writeFile(configPath, tomlContent, 'utf8')
      await writeJson(hooksPath, hooksContent)

      return {
        platform: 'codex',
        status: 'written',
        mergeMode: 'merge-openreverse-mcp-servers-preserve-other-codex-config',
        writes: ['.codex/config.toml', '.codex/hooks.json'],
        links: ['.agents/skills'],
        preservedKeys: [],
        capabilityContract,
        minimumContractSatisfied: minimumContractSatisfied(capabilityContract),
        resolvedPaths: {
          configPath,
          hooksPath,
          hookScriptPath: path.join(sourceRoot, 'scripts', 'agent-init', 'run-openreverse-codex-hook.mjs'),
        },
      }
    }),
    claude: overrides.claude ?? (async ({ targetDir, sourceRoot, claudeConfigPath, env }) => {
      const resolution = resolveClaudeConfigPath({
        targetDir,
        explicitPath: claudeConfigPath,
      })
      const claudeDir = path.join(targetDir, '.claude')
      const settingsPath = path.join(claudeDir, 'settings.json')
      const existing = await readJsonObject(resolution.selectedPath)
      const merged = mergeMcpServers(existing, buildMcpServerEntries(sourceRoot, env))
      const existingSettings = await readJsonObject(settingsPath)
      const mergedSettings = mergeClaudeSettings(existingSettings)
      const capabilityContract = buildCapabilityContract({
        tool_call_intercept: true,
        analysis_write_surface: true,
        skill_or_prompt_bootstrap: true,
        canonical_write_surface_exposed: false,
        policy_connection_mode: 'tool-intercept',
        surface_withholding_mechanism: 'path-scoped-tool-restrictions',
      })

      await ensureSkillLinks(path.join(sourceRoot, 'skills'), path.join(targetDir, '.claude', 'skills'))
      await writeJson(resolution.selectedPath, merged)
      await writeJson(settingsPath, mergedSettings)

      return {
        platform: 'claude',
        status: 'written',
        mergeMode: 'deep-merge-mcpServers',
        writes: [
          path.relative(targetDir, resolution.selectedPath) || path.basename(resolution.selectedPath),
          '.claude/settings.json',
        ],
        links: ['.claude/skills'],
        preservedKeys: Object.keys(existing).filter((key) => key !== 'mcpServers'),
        capabilityContract,
        minimumContractSatisfied: minimumContractSatisfied(capabilityContract),
        resolvedPaths: {
          configPath: resolution.selectedPath,
          candidatePaths: resolution.candidates,
          settingsPath,
        },
      }
    }),
    opencode: overrides.opencode ?? (async ({ targetDir, sourceRoot, env }) => {
      const opencodeDir = path.join(targetDir, '.opencode')
      const pluginPath = path.join(opencodeDir, 'plugins', 'openreverse.js')
      const configPath = path.join(targetDir, 'opencode.json')
      const existingConfig = await readJsonObject(configPath)
      const mergedConfig = {
        ...existingConfig,
        mcp: {
          ...(existingConfig.mcp ?? {}),
          ...buildOpenCodeMcpEntries(sourceRoot, env),
        },
        permission: {
          ...(existingConfig.permission ?? {}),
          ...buildOpenCodePermissionBlock(),
        },
      }
      const capabilityContract = buildCapabilityContract({
        tool_call_intercept: true,
        analysis_write_surface: true,
        system_prompt_injection: true,
        skill_or_prompt_bootstrap: true,
        canonical_write_surface_exposed: false,
        policy_connection_mode: 'tool-intercept',
        surface_withholding_mechanism: 'path-scoped-tool-restrictions',
      })

      await ensureSkillLinks(path.join(sourceRoot, 'skills'), path.join(targetDir, '.opencode', 'skills'))
      await mkdir(path.dirname(pluginPath), { recursive: true })
      await writeJson(configPath, mergedConfig)
      await writeFile(pluginPath, buildOpenCodePluginContent(sourceRoot), 'utf8')

      return {
        platform: 'opencode',
        status: 'written',
        mergeMode: 'merge-opencode-mcp-permissions-plus-plugin',
        writes: ['opencode.json', '.opencode/plugins/openreverse.js'],
        links: ['.opencode/skills'],
        preservedKeys: Object.keys(existingConfig).filter((key) => !['mcp', 'permission'].includes(key)),
        capabilityContract,
        minimumContractSatisfied: minimumContractSatisfied(capabilityContract),
        resolvedPaths: {
          configPath,
          pluginPath,
        },
      }
    }),
  }
}
