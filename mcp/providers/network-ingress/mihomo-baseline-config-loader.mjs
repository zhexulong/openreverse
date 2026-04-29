import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile } from 'node:fs/promises'

import { isWslEnvironment } from '../mitmproxy-runtime.mjs'
import { runWindowsProcessToCompletion } from '../windows-bootstrap-process.mjs'

const execFileAsync = promisify(execFile)

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') {
      return value
    }
  }
  return null
}

function looksLikeWindowsAbsolutePath(value = '') {
  return /^[a-zA-Z]:\\/u.test(String(value))
}

function encodePowerShellCommand(command = '') {
  return Buffer.from(String(command), 'utf16le').toString('base64')
}

function parseJsonOutput(stdout = '', fallback = null) {
  const normalized = String(stdout ?? '').trim()
  if (!normalized) {
    return fallback
  }
  return JSON.parse(normalized)
}

function normalizeWindowsTextResult(value, fallback = '') {
  if (typeof value === 'string') {
    return value
  }
  if (value && typeof value === 'object') {
    if (typeof value.value === 'string') {
      return value.value
    }
    if (typeof value.text === 'string') {
      return value.text
    }
    if (typeof value.content === 'string') {
      return value.content
    }
  }
  return fallback
}

function buildReadWindowsTextFileCommand(filePath = '') {
  const escapedPath = String(filePath).replaceAll("'", "''")
  return [
    `$path = '${escapedPath}'`,
    'if (-not (Test-Path -LiteralPath $path)) { throw "mihomo_restore_path_missing" }',
    '$content = Get-Content -LiteralPath $path -Raw',
    '$content | ConvertTo-Json -Compress',
  ].join('; ')
}

async function execWindowsPowerShell(command, options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const runWindowsProcessToCompletionImpl = options.runWindowsProcessToCompletionImpl ?? runWindowsProcessToCompletion
  const powershellPath = options.powershellPath ?? 'powershell.exe'
  const spawnImpl = options.spawnImpl
  const maxBuffer = options.maxBuffer ?? (8 * 1024 * 1024)
  const timeoutMs = options.timeoutMs ?? 5000
  const isWslEnvironmentImpl = options.isWslEnvironmentImpl ?? isWslEnvironment
  const useShellWrapperForWindowsInterop = options.useShellWrapperForWindowsInterop === true
    || isWslEnvironmentImpl(options)
  const encodedCommand = encodePowerShellCommand(command)

  try {
    const { stdout = '' } = await execFileImpl(powershellPath, [
      '-NoLogo',
      '-NoProfile',
      '-EncodedCommand',
      encodedCommand,
    ], {
      maxBuffer,
    })
    return stdout
  } catch (error) {
    if (!useShellWrapperForWindowsInterop) {
      throw error
    }

    const wrappedResult = await runWindowsProcessToCompletionImpl({
      spawnImpl,
      file: powershellPath,
      args: [
        '-NoLogo',
        '-NoProfile',
        '-EncodedCommand',
        encodedCommand,
      ],
      label: 'Read Windows Mihomo baseline config',
      timeoutMs,
      maxBuffer,
    })
    return wrappedResult?.stdout ?? ''
  }
}

export async function loadMihomoBaselineConfigText(options = {}) {
  const explicitBaseConfigText = options.baseConfigText ?? options.baseConfig
  if (typeof explicitBaseConfigText === 'string' && explicitBaseConfigText.length > 0) {
    return explicitBaseConfigText
  }

  const restorePath = firstDefined(options.restorePath, options.restoreConfigPath, null)
  if (!restorePath) {
    throw new Error('restore_path_missing')
  }

  const normalizedRestorePath = String(restorePath)
  const readFileImpl = options.readFileImpl ?? readFile
  const isWslEnvironmentImpl = options.isWslEnvironmentImpl ?? isWslEnvironment

  if (looksLikeWindowsAbsolutePath(normalizedRestorePath) && isWslEnvironmentImpl(options)) {
    return normalizeWindowsTextResult(
      parseJsonOutput(
        await execWindowsPowerShell(buildReadWindowsTextFileCommand(normalizedRestorePath), options),
        '',
      ),
      '',
    ) ?? ''
  }

  try {
    return await readFileImpl(normalizedRestorePath, 'utf8')
  } catch (error) {
    if (!looksLikeWindowsAbsolutePath(normalizedRestorePath)) {
      throw error
    }
    return normalizeWindowsTextResult(
      parseJsonOutput(
        await execWindowsPowerShell(buildReadWindowsTextFileCommand(normalizedRestorePath), options),
        '',
      ),
      '',
    ) ?? ''
  }
}
