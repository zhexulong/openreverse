import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function fileUrlToPlatformPath(importMetaUrl, platform = process.platform) {
  if (platform !== 'win32') {
    return fileURLToPath(importMetaUrl)
  }

  const url = importMetaUrl instanceof URL ? importMetaUrl : new URL(importMetaUrl)
  if (url.protocol !== 'file:') {
    throw new TypeError(`Expected a file URL, received ${url.protocol}`)
  }

  const pathname = decodeURIComponent(url.pathname).replace(/\//g, '\\')
  if (url.host && url.host !== 'localhost') {
    return `\\\\${url.host}${pathname}`
  }

  return pathname.replace(/^\\([A-Za-z]:\\)/, '$1')
}

function normalizeScriptPath(scriptPath, platform = process.platform) {
  const pathApi = platform === 'win32' ? path.win32 : path.posix
  const resolved = pathApi.resolve(scriptPath)
  return platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function isDirectExecution(importMetaUrl, argv1 = process.argv[1], platform = process.platform) {
  if (!importMetaUrl || !argv1) {
    return false
  }

  return normalizeScriptPath(fileUrlToPlatformPath(importMetaUrl, platform), platform)
    === normalizeScriptPath(argv1, platform)
}
