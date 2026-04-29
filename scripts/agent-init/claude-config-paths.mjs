import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function resolveClaudeConfigPath(options = {}) {
  const targetDir = path.resolve(options.targetDir ?? process.cwd())
  const explicitPath = options.explicitPath
  const homedir = options.homedir ?? os.homedir()
  const platform = options.platform ?? process.platform
  const candidates = []

  if (explicitPath) {
    candidates.push(path.resolve(explicitPath))
  }

  candidates.push(path.join(targetDir, 'mcp.json'))

  if (platform === 'darwin') {
    candidates.push(path.join(homedir, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'))
  } else if (platform === 'win32') {
    candidates.push(path.join(homedir, 'AppData', 'Roaming', 'Claude', 'claude_desktop_config.json'))
  } else {
    candidates.push(path.join(homedir, '.config', 'Claude', 'claude_desktop_config.json'))
  }

  const selectedPath = explicitPath
    ? path.resolve(explicitPath)
    : candidates.find((candidate) => existsSync(candidate)) ?? path.join(targetDir, 'mcp.json')

  return {
    selectedPath,
    candidates,
  }
}
