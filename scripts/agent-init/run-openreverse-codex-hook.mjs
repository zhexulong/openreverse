import path from 'node:path'

import { createRuntimeOwnedPathError, getRuntimeOwnedPathPolicy } from '../../evidence/policies/runtime-owned-path-policy.mjs'

const GUARDED_TOOL_NAMES = new Set([
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'Read',
  'Glob',
  'Grep',
  'LS',
  'Bash',
  'apply_patch',
])

const PATH_FIELD_NAMES = new Set([
  'path',
  'paths',
  'file_path',
  'filePath',
  'target_file',
  'targetFile',
])

function createDefaultIo() {
  return {
    cwd: process.cwd(),
    readStdin: async () => {
      const chunks = []
      for await (const chunk of process.stdin) {
        chunks.push(Buffer.from(chunk))
      }
      return Buffer.concat(chunks).toString('utf8')
    },
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  }
}

function normalizeCandidatePath(candidate, cwd) {
  if (typeof candidate !== 'string' || candidate.trim().length === 0) {
    return null
  }

  const cleaned = candidate
    .trim()
    .replace(/^['"`]+|['"`]+$/g, '')
    .replace(/[>,;]+$/g, '')

  if (!cleaned || /^(https?:)?\/\//.test(cleaned)) {
    return null
  }

  const resolved = path.isAbsolute(cleaned)
    ? cleaned
    : path.resolve(cwd, cleaned)
  const relative = path.relative(cwd, resolved)

  if (!relative || relative.startsWith('..')) {
    return cleaned.replace(/\\/g, '/')
  }

  return relative.replace(/\\/g, '/')
}

function extractPathsFromCommand(command, cwd) {
  if (typeof command !== 'string') {
    return []
  }

  const matches = command.match(/"[^"]+"|'[^']+'|\S+/g) ?? []
  const results = []
  for (const token of matches) {
    if (!/[/.\\]/.test(token) && !token.includes('index.json')) {
      continue
    }

    const normalized = normalizeCandidatePath(token, cwd)
    if (normalized) {
      results.push(normalized)
    }
  }

  return results
}

function collectCandidatePaths(value, cwd, results = [], fieldName = null) {
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectCandidatePaths(entry, cwd, results, fieldName)
    }
    return results
  }

  if (typeof value === 'string') {
    if (fieldName === 'command') {
      results.push(...extractPathsFromCommand(value, cwd))
      return results
    }

    const normalized = normalizeCandidatePath(value, cwd)
    if (normalized) {
      results.push(normalized)
    }
    return results
  }

  if (!value || typeof value !== 'object') {
    return results
  }

  for (const [key, nested] of Object.entries(value)) {
    if (key === 'command') {
      collectCandidatePaths(nested, cwd, results, 'command')
      continue
    }

    if (PATH_FIELD_NAMES.has(key)) {
      collectCandidatePaths(nested, cwd, results, key)
      continue
    }

    if (nested && typeof nested === 'object') {
      collectCandidatePaths(nested, cwd, results, key)
    }
  }

  return results
}

function formatDeniedMessage(blockedPath) {
  const error = createRuntimeOwnedPathError(blockedPath)
  return error.message
}

export function handlePreToolUse(input = {}) {
  if (!GUARDED_TOOL_NAMES.has(input.tool_name)) {
    return null
  }

  const cwd = input.cwd ?? process.cwd()
  const candidates = collectCandidatePaths(input.tool_input ?? {}, cwd)
  for (const candidate of candidates) {
    const policy = getRuntimeOwnedPathPolicy(candidate)
    if (!policy.blocked) {
      continue
    }

    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: formatDeniedMessage(candidate),
      },
    }
  }

  return null
}

export async function runCli(args = [], io = {}) {
  const runtime = {
    ...createDefaultIo(),
    ...io,
  }
  const [command] = args

  if (command !== 'pre-tool-use') {
    runtime.stderr('Usage: codex-runtime-owned-path-hook pre-tool-use')
    return 1
  }

  const inputText = (await runtime.readStdin()).trim()
  if (!inputText) {
    return 0
  }

  let parsedInput
  try {
    parsedInput = JSON.parse(inputText)
  } catch {
    return 0
  }

  const payload = handlePreToolUse(parsedInput)
  if (payload) {
    runtime.stdout(JSON.stringify(payload))
  }

  return 0
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const exitCode = await runCli(process.argv.slice(2))
  process.exit(exitCode)
}
