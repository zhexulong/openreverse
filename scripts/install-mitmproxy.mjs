import { execFile } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

import {
  MITMPROXY_DOWNLOADS_LIST_URL,
  createMitmproxyInstallPlan,
  buildMitmproxyStandaloneDownloadUrl,
  inspectMitmproxyRuntime,
  isWslEnvironment,
  resolveLatestMitmproxyReleaseVersion,
  renderMitmproxyInstallPlan,
} from '../mcp/providers/mitmproxy-runtime.mjs'
import { isDirectExecution } from './direct-execution.mjs'
import { inspectWindowsMitmdumpRuntime } from './run-network-runtime-verify.mjs'

const execFileAsync = promisify(execFile)
const MITMPROXY_LINUX_EXECUTABLES = ['mitmproxy', 'mitmdump', 'mitmweb']

async function fetchText(url) {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`fetch_failed:${response.status}:${url}`)
  }

  return response.text()
}

async function downloadFile({ url, destinationPath }) {
  const response = await fetch(url)
  if (!response.ok || !response.body) {
    throw new Error(`download_failed:${response.status}:${url}`)
  }

  await pipeline(
    Readable.fromWeb(response.body),
    createWriteStream(destinationPath),
  )

  return destinationPath
}

function renderInstallDirForUser({ homedir, installDir }) {
  if (homedir && installDir === path.join(homedir, '.local', 'bin')) {
    return '~/.local/bin'
  }

  return installDir
}

function buildLinuxManualCommands({ archiveUrl, archiveName, installDirDisplay }) {
  const archivePath = path.posix.join('/tmp', archiveName)

  return [
    `mkdir -p ${installDirDisplay}`,
    `curl -fL -o ${archivePath} ${archiveUrl}`,
    'tmpdir="$(mktemp -d)"',
    `tar -xzf ${archivePath} -C "$tmpdir"`,
    `install -m 0755 "$tmpdir/mitmproxy" "$tmpdir/mitmdump" "$tmpdir/mitmweb" ${installDirDisplay}/`,
  ]
}

async function collectExecutablePaths(rootDir, names, options = {}) {
  const readdirImpl = options.readdirImpl ?? readdir
  const wanted = new Set(names)
  const discovered = new Map()
  const queue = [rootDir]

  while (queue.length > 0 && discovered.size < wanted.size) {
    const currentDir = queue.shift()
    const entries = await readdirImpl(currentDir, { withFileTypes: true })

    for (const entry of entries) {
      const entryPath = path.join(currentDir, entry.name)

      if (entry.isDirectory()) {
        queue.push(entryPath)
        continue
      }

      if (entry.isFile() && wanted.has(entry.name) && !discovered.has(entry.name)) {
        discovered.set(entry.name, entryPath)
      }
    }
  }

  return discovered
}

function buildLinuxManualError({ message, manualCommands }) {
  const error = new Error(message)
  error.manualCommands = manualCommands
  return error
}

export async function installMitmproxyLinuxStandalone(options = {}) {
  const arch = options.arch ?? process.arch
  const homedir = options.homedir ?? os.homedir()
  const installDir = options.installDir ?? path.join(homedir, '.local', 'bin')
  const installDirDisplay = renderInstallDirForUser({ homedir, installDir })
  const tempRoot = options.tempRoot ?? os.tmpdir()
  const fetchTextImpl = options.fetchTextImpl ?? fetchText
  const downloadFileImpl = options.downloadFileImpl ?? downloadFile
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const mkdirImpl = options.mkdirImpl ?? mkdir
  const mkdtempImpl = options.mkdtempImpl ?? mkdtemp
  const copyFileImpl = options.copyFileImpl ?? copyFile
  const chmodImpl = options.chmodImpl ?? chmod

  const listingXml = await fetchTextImpl(MITMPROXY_DOWNLOADS_LIST_URL)
  const version = resolveLatestMitmproxyReleaseVersion(listingXml)
  if (!version) {
    throw buildLinuxManualError({
      message: 'Could not resolve the latest mitmproxy release from the official download listing.',
      manualCommands: [],
    })
  }

  const archiveUrl = buildMitmproxyStandaloneDownloadUrl({
    platform: 'linux',
    arch,
    version,
  })
  const archiveName = path.basename(new URL(archiveUrl).pathname)
  const manualCommands = buildLinuxManualCommands({
    archiveUrl,
    archiveName,
    installDirDisplay,
  })

  const workspaceDir = await mkdtempImpl(path.join(tempRoot, 'openreverse-mitmproxy-'))
  const archivePath = path.join(workspaceDir, archiveName)
  const extractDir = path.join(workspaceDir, 'extract')

  await mkdirImpl(installDir, { recursive: true })
  await mkdirImpl(extractDir, { recursive: true })

  try {
    await downloadFileImpl({
      url: archiveUrl,
      destinationPath: archivePath,
    })
    await execFileImpl('tar', ['-xzf', archivePath, '-C', extractDir], {
      maxBuffer: 20 * 1024 * 1024,
    })
  } catch (error) {
    throw buildLinuxManualError({
      message: `Automatic mitmproxy download/extract failed: ${error instanceof Error ? error.message : String(error)}`,
      manualCommands,
    })
  }

  const locatedExecutables = await collectExecutablePaths(extractDir, MITMPROXY_LINUX_EXECUTABLES, options)
  const missingExecutables = MITMPROXY_LINUX_EXECUTABLES.filter((name) => !locatedExecutables.has(name))
  if (missingExecutables.length > 0) {
    throw buildLinuxManualError({
      message: `Automatic mitmproxy install could not find the expected executables: ${missingExecutables.join(', ')}`,
      manualCommands,
    })
  }

  const installedPaths = []
  for (const executable of MITMPROXY_LINUX_EXECUTABLES) {
    const sourcePath = locatedExecutables.get(executable)
    const destinationPath = path.join(installDir, executable)
    await copyFileImpl(sourcePath, destinationPath)
    await chmodImpl(destinationPath, 0o755)
    installedPaths.push(destinationPath)
  }

  return {
    version,
    archiveUrl,
    archivePath,
    installDir,
    installedPaths,
    manualCommands,
    logs: [
      `Installed mitmproxy ${version} into ${installDirDisplay}.`,
      `Downloaded archive: ${archiveUrl}`,
    ],
  }
}

export async function installMitmproxy(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileAsync
  const inspectMitmproxyRuntimeImpl = options.inspectMitmproxyRuntimeImpl ?? inspectMitmproxyRuntime
  const inspectWindowsMitmdumpRuntimeImpl = options.inspectWindowsMitmdumpRuntimeImpl ?? inspectWindowsMitmdumpRuntime
  const installMitmproxyLinuxStandaloneImpl = options.installMitmproxyLinuxStandaloneImpl ?? installMitmproxyLinuxStandalone
  const homedir = options.homedir ?? os.homedir()
  const installDir = options.installDir ?? path.join(homedir, '.local', 'bin')
  const targetPlatform = isWslEnvironment(options)
    ? 'win32'
    : (options.platform ?? process.platform)
  const runtimeOptions = {
    ...options,
    platform: targetPlatform,
  }
  const inspectRuntime = targetPlatform === 'win32'
    ? inspectWindowsMitmdumpRuntimeImpl
    : inspectMitmproxyRuntimeImpl
  const runtime = await inspectRuntime(runtimeOptions)
  if (runtime.ok) {
    return {
      status: 'already_installed',
      logs: runtime.logs,
    }
  }

  const plan = {
    ...createMitmproxyInstallPlan(runtimeOptions),
    ...(runtime.installPlan ?? {}),
  }
  if (plan.mode === 'auto' && plan.command) {
    await execFileImpl(plan.command, plan.args, {
      maxBuffer: 20 * 1024 * 1024,
    })

    const postInstall = await inspectRuntime(runtimeOptions)
    return {
      status: postInstall.ok ? 'installed' : 'manual_required',
      logs: postInstall.ok
        ? [
          ...postInstall.logs,
          'mitmproxy installation completed through the OpenReverse helper.',
        ]
        : [
          ...runtime.logs,
          'The automatic install command ran, but mitmdump is still not available.',
        ],
    }
  }

  if (targetPlatform === 'linux' && plan.mode === 'auto') {
    try {
      const installReport = await installMitmproxyLinuxStandaloneImpl({
        ...options,
        installDir,
      })
      const postInstall = await inspectMitmproxyRuntimeImpl({
        ...options,
        executable: path.join(installDir, 'mitmdump'),
      })
      const logs = [
        ...(installReport.logs ?? []),
        ...(postInstall.logs ?? []),
      ]

      const pathEntries = String(process.env.PATH ?? '').split(path.delimiter)
      if (!pathEntries.includes(installDir)) {
        logs.push(`${renderInstallDirForUser({ homedir, installDir })} is not on PATH in this shell. Add it before invoking mitmdump by name.`)
      }
      if (isWslEnvironment(options)) {
        logs.push('WSL detected: mitmproxy local capture mode is not supported on WSL 1/2. OpenReverse can install the runtime here, but the current local-capture path is still expected to refuse or fail on this host.')
      }

      return {
        status: postInstall.ok ? 'installed' : 'manual_required',
        logs,
      }
    } catch (error) {
      return {
        status: 'manual_required',
        logs: [
          `Automatic Linux install failed: ${error instanceof Error ? error.message : String(error)}`,
          ...((error?.manualCommands ?? []).length > 0
            ? [
              'Manual install commands:',
              ...error.manualCommands.map((command) => command),
            ]
            : [renderMitmproxyInstallPlan(plan)]),
        ],
      }
    }
  }

  return {
    status: 'manual_required',
    logs: [
      renderMitmproxyInstallPlan(plan),
    ],
  }
}

async function main() {
  const result = await installMitmproxy()
  for (const line of result.logs) {
    process.stdout.write(`${line}\n`)
  }

  process.exitCode = result.status === 'manual_required' ? 1 : 0
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
