import { spawn } from 'node:child_process'

function buildBootstrapError(message, { stdout = '', stderr = '', code, signal } = {}) {
  const error = new Error(message)
  error.stdout = stdout
  error.stderr = stderr
  error.code = code
  error.signal = signal
  return error
}

function maybeTerminateBootstrap(child, signal = 'SIGTERM') {
  if (!child || typeof child.kill !== 'function') {
    return
  }

  try {
    child.kill(signal)
  } catch {
  }
}

export async function runWindowsBootstrapProcess(options = {}) {
  const spawnImpl = options.spawnImpl ?? spawn
  const file = options.file ?? 'powershell.exe'
  const args = Array.isArray(options.args) ? options.args : []
  const label = options.label ?? 'Windows bootstrap'
  const timeoutMs = options.timeoutMs ?? 5000
  const maxBuffer = options.maxBuffer ?? 10 * 1024 * 1024
  const parseReadyMetadata = options.parseReadyMetadata

  if (typeof parseReadyMetadata !== 'function') {
    throw new Error('parseReadyMetadata is required.')
  }

  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawnImpl(file, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      reject(error)
      return
    }

    if (!child?.stdout || !child?.stderr || typeof child.on !== 'function') {
      reject(new Error(`${label} did not provide stdout/stderr pipes.`))
      return
    }

    let stdout = ''
    let stderr = ''
    let settled = false
    let timeoutId = null

    const cleanup = () => {
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
      child.stdout.removeListener('data', handleStdout)
      child.stderr.removeListener('data', handleStderr)
      child.removeListener('error', handleError)
      child.removeListener('exit', handleExit)
    }

    const settleResolve = (value) => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      resolve(value)
    }

    const settleReject = (error) => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      maybeTerminateBootstrap(child)
      reject(error)
    }

    const enforceBufferLimit = () => {
      if (Buffer.byteLength(stdout, 'utf8') + Buffer.byteLength(stderr, 'utf8') <= maxBuffer) {
        return false
      }
      settleReject(buildBootstrapError(`${label} exceeded the ${maxBuffer} byte output buffer.`, {
        stdout,
        stderr,
      }))
      return true
    }

    const maybeResolve = () => {
      const metadata = parseReadyMetadata({ stdout, stderr })
      if (!metadata) {
        return
      }

      maybeTerminateBootstrap(child)
      settleResolve({
        stdout,
        stderr,
        metadata,
      })
    }

    const handleStdout = (chunk) => {
      stdout += chunk.toString()
      if (enforceBufferLimit()) {
        return
      }
      maybeResolve()
    }

    const handleStderr = (chunk) => {
      stderr += chunk.toString()
      enforceBufferLimit()
    }

    const handleError = (error) => {
      settleReject(buildBootstrapError(
        `${label} failed: ${error instanceof Error ? error.message : String(error)}`,
        { stdout, stderr },
      ))
    }

    const handleExit = (code, signal) => {
      settleReject(buildBootstrapError(
        `${label} exited before metadata was captured.`,
        { stdout, stderr, code, signal },
      ))
    }

    child.stdout.on('data', handleStdout)
    child.stderr.on('data', handleStderr)
    child.on('error', handleError)
    child.on('exit', handleExit)

    if (timeoutMs > 0) {
      timeoutId = setTimeout(() => {
        settleReject(buildBootstrapError(
          `${label} timed out after ${timeoutMs}ms`,
          { stdout, stderr },
        ))
      }, timeoutMs)
    }
  })
}

export async function runWindowsProcessToCompletion(options = {}) {
  const spawnImpl = options.spawnImpl ?? spawn
  const file = options.file ?? 'powershell.exe'
  const args = Array.isArray(options.args) ? options.args : []
  const stdinText = typeof options.stdinText === 'string' ? options.stdinText : null
  const label = options.label ?? 'Windows process'
  const timeoutMs = options.timeoutMs ?? 5000
  const maxBuffer = options.maxBuffer ?? 10 * 1024 * 1024

  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawnImpl(file, args, {
        stdio: [stdinText == null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      reject(error)
      return
    }

    if (!child?.stdout || !child?.stderr || typeof child.on !== 'function') {
      reject(new Error(`${label} did not provide stdout/stderr pipes.`))
      return
    }

    let stdout = ''
    let stderr = ''
    let settled = false
    let timeoutId = null

    const cleanup = () => {
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
      child.stdout.removeListener('data', handleStdout)
      child.stderr.removeListener('data', handleStderr)
      child.removeListener('error', handleError)
      child.removeListener('exit', handleExit)
    }

    const settleResolve = (value) => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      resolve(value)
    }

    const settleReject = (error) => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      maybeTerminateBootstrap(child)
      reject(error)
    }

    const enforceBufferLimit = () => {
      if (Buffer.byteLength(stdout, 'utf8') + Buffer.byteLength(stderr, 'utf8') <= maxBuffer) {
        return false
      }
      settleReject(buildBootstrapError(`${label} exceeded the ${maxBuffer} byte output buffer.`, {
        stdout,
        stderr,
      }))
      return true
    }

    const handleStdout = (chunk) => {
      stdout += chunk.toString()
      enforceBufferLimit()
    }

    const handleStderr = (chunk) => {
      stderr += chunk.toString()
      enforceBufferLimit()
    }

    const handleError = (error) => {
      settleReject(buildBootstrapError(
        `${label} failed: ${error instanceof Error ? error.message : String(error)}`,
        { stdout, stderr },
      ))
    }

    const handleExit = (code, signal) => {
      if (code === 0) {
        settleResolve({ stdout, stderr, code, signal })
        return
      }

      settleReject(buildBootstrapError(
        `${label} exited with code ${code ?? 'unknown'}.`,
        { stdout, stderr, code, signal },
      ))
    }

    child.stdout.on('data', handleStdout)
    child.stderr.on('data', handleStderr)
    child.on('error', handleError)
    child.on('exit', handleExit)

    if (stdinText != null && child.stdin) {
      child.stdin.on('error', () => {})
      child.stdin.end(stdinText)
    }

    if (timeoutMs > 0) {
      timeoutId = setTimeout(() => {
        settleReject(buildBootstrapError(
          `${label} timed out after ${timeoutMs}ms`,
          { stdout, stderr },
        ))
      }, timeoutMs)
    }
  })
}
