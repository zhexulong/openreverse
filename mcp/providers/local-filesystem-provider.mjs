import { stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export function windowsPathToLocalPath(windowsPath) {
  const match = /^([a-zA-Z]):\\(.*)$/.exec(windowsPath)
  if (!match) return undefined
  const drive = match[1].toLowerCase()
  const rest = match[2].replace(/\\/g, '/')
  return `/mnt/${drive}/${rest}`
}

function isPermissionProbeCandidate(error) {
  const code = error && typeof error === 'object' ? error.code : undefined
  return code === 'EPERM' || code === 'EACCES'
}

export async function probeWindowsPathExists(windowsPath, {
  powershellPath = 'powershell.exe',
  execFileImpl = execFileAsync,
} = {}) {
  const script = `$exists = Test-Path -LiteralPath '${String(windowsPath).replace(/'/g, "''")}'; if ($exists) { 'True' } else { 'False' }`
  const { stdout = '' } = await execFileImpl(
    powershellPath,
    ['-NoLogo', '-NoProfile', '-Command', script],
    { maxBuffer: 4 * 1024 * 1024 },
  )

  return {
    exists: String(stdout).trim().toLowerCase() === 'true',
  }
}

export async function inspectFilesystemTarget({
  declaredTargetPath,
  sandboxRoot,
  statFn = stat,
  windowsExistsProbe = probeWindowsPathExists,
}) {
  const localPath = windowsPathToLocalPath(declaredTargetPath)
  const withinSandbox = declaredTargetPath.startsWith(sandboxRoot)

  if (!localPath) {
    return {
      exists: false,
      withinSandbox,
      localPath,
      error: 'Unable to translate Windows path to local path',
    }
  }

  try {
    const metadata = await statFn(localPath)
    return {
      exists: true,
      withinSandbox,
      localPath,
      size: metadata.size,
      mtimeMs: metadata.mtimeMs,
    }
  } catch (error) {
    if (isPermissionProbeCandidate(error) && typeof windowsExistsProbe === 'function') {
      try {
        const probe = await windowsExistsProbe(declaredTargetPath)
        if (probe?.exists === true) {
          return {
            exists: true,
            withinSandbox,
            localPath,
            source: 'windows_exists_probe',
          }
        }
      } catch (probeError) {
        return {
          exists: false,
          withinSandbox,
          localPath,
          error: probeError instanceof Error ? probeError.message : String(probeError),
        }
      }
    }

    return {
      exists: false,
      withinSandbox,
      localPath,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
