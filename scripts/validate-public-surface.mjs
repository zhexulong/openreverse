import { access, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const packageJsonPath = path.join(repoRoot, 'package.json')
const workflowPath = path.join(repoRoot, '.github', 'workflows', 'openreverse-ci.yml')

const FORBIDDEN_SCRIPT_PATTERNS = Object.freeze([
  /(?:^|\/)tests\//,
  /(?:^|\/)live-proofs\//,
  /scripts\/validate-openreverse\.mjs/,
  /scripts\/run-notepad-save-pilot\.mjs/,
  /scripts\/run-notepad-uia-handwritten-pipeline\.mjs/,
  /scripts\/run-termius-session-entry\.mjs/,
  /scripts\/run-termius-network-correlated-session-entry\.mjs/,
])

const FORBIDDEN_WORKFLOW_PATTERNS = Object.freeze([
  /working-directory:\s*OpenReverse\b/,
  /-\s*'OpenReverse\/\*\*'/,
  /run:\s*npm test\b/,
  /run:\s*node\s+\.\/scripts\/validate-openreverse\.mjs\b/,
])

function assert(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}

async function fileExists(targetPath) {
  try {
    await access(targetPath)
    return true
  } catch {
    return false
  }
}

function extractNodeEntrypoint(command) {
  const match = command.match(/^\s*node\s+(\.\/\S+)/)
  return match ? match[1] : null
}

async function validatePublicPackageScripts() {
  const pkg = JSON.parse(await readFile(packageJsonPath, 'utf8'))
  const scripts = pkg.scripts ?? {}

  const publicScriptEntries = Object.entries(scripts).filter(([name]) => !name.endsWith(':internal'))
  assert(publicScriptEntries.length > 0, 'package.json has no public scripts')

  for (const [name, command] of publicScriptEntries) {
    for (const pattern of FORBIDDEN_SCRIPT_PATTERNS) {
      assert(!pattern.test(command), `public script ${name} references a private-only path: ${command}`)
    }

    const entrypoint = extractNodeEntrypoint(command)
    if (!entrypoint) {
      continue
    }

    const resolvedEntrypoint = path.resolve(repoRoot, entrypoint)
    assert(await fileExists(resolvedEntrypoint), `public script ${name} points to a missing file: ${entrypoint}`)

    const source = await readFile(resolvedEntrypoint, 'utf8')
    for (const pattern of FORBIDDEN_SCRIPT_PATTERNS) {
      assert(!pattern.test(source), `public script ${name} imports or references a private-only path: ${entrypoint}`)
    }
  }
}

async function validatePublicWorkflow() {
  assert(await fileExists(workflowPath), '.github/workflows/openreverse-ci.yml is missing')
  const workflow = await readFile(workflowPath, 'utf8')

  for (const pattern of FORBIDDEN_WORKFLOW_PATTERNS) {
    assert(!pattern.test(workflow), `public workflow still contains a source-repo-only assumption: ${pattern}`)
  }
}

export async function validatePublicSurface() {
  await validatePublicPackageScripts()
  await validatePublicWorkflow()
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await validatePublicSurface()
  process.stdout.write('public surface validation passed\n')
}
