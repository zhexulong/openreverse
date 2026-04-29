import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createOpenReverseCuaHost } from './openreverse-cua-host.mjs'
import { createWindowsCuaEngineAdapter } from './windows-cua-engine-adapter.mjs'

function readFlagValue(argv, index, flag) {
  const value = argv[index + 1]
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`missing_value_for_flag:${flag}`)
  }
  return value
}

export function parseOpenReverseCuaHostCliArgs(argv = []) {
  const parsed = {
    host: '127.0.0.1',
    port: 49820,
    token: undefined,
    hostHandleId: undefined,
    runtimeRepoPath: undefined,
    brokerEndpoint: undefined,
    engineKind: 'windows-cua-lab',
  }

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    switch (flag) {
      case '--host':
        parsed.host = readFlagValue(argv, index, flag)
        index += 1
        break
      case '--port': {
        const port = Number.parseInt(readFlagValue(argv, index, flag), 10)
        if (!Number.isInteger(port) || port <= 0) {
          throw new Error('invalid_port')
        }
        parsed.port = port
        index += 1
        break
      }
      case '--token':
        parsed.token = readFlagValue(argv, index, flag)
        index += 1
        break
      case '--host-handle-id':
        parsed.hostHandleId = readFlagValue(argv, index, flag)
        index += 1
        break
      case '--runtime-repo-path':
        parsed.runtimeRepoPath = readFlagValue(argv, index, flag)
        index += 1
        break
      case '--broker-endpoint':
        parsed.brokerEndpoint = readFlagValue(argv, index, flag)
        index += 1
        break
      case '--engine-kind':
        parsed.engineKind = readFlagValue(argv, index, flag)
        index += 1
        break
      default:
        throw new Error(`unknown_flag:${flag}`)
    }
  }

  return parsed
}

export async function main(options = {}) {
  const parsed = parseOpenReverseCuaHostCliArgs(options.argv ?? process.argv.slice(2))
  const env = options.env ?? process.env
  const adapter = (options.createAdapter ?? createWindowsCuaEngineAdapter)({
    runtimeRepoPath: parsed.runtimeRepoPath,
    brokerEndpoint: parsed.brokerEndpoint,
    engineKind: parsed.engineKind,
    aiBaseUrl: env.OPENREVERSE_CUA_AI_BASE_URL ?? env.URL,
    aiApiKey: env.OPENREVERSE_CUA_AI_API_KEY ?? env.KEY,
  })
  const host = (options.createHost ?? createOpenReverseCuaHost)({
    token: parsed.token,
    hostHandleId: parsed.hostHandleId,
    engineKind: parsed.engineKind,
    brokerEndpoint: parsed.brokerEndpoint,
    adapter,
  })
  const stdout = options.stdout ?? process.stdout
  const stderr = options.stderr ?? process.stderr

  let closed = false
  async function shutdown(code = 0) {
    if (closed) {
      return
    }
    closed = true
    try {
      await host.close()
    } finally {
      process.exitCode = code
    }
  }

  if (options.installSignalHandlers !== false) {
    process.on('SIGINT', () => {
      void shutdown(0)
    })
    process.on('SIGTERM', () => {
      void shutdown(0)
    })
  }

  try {
    const handle = await host.listen({
      host: parsed.host,
      port: parsed.port,
    })
    stdout.write(`${JSON.stringify({
      status: 'listening',
      endpoint: handle.endpoint,
      hostHandleId: handle.hostHandleId,
      processId: handle.processId,
    })}\n`)
  } catch (error) {
    stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}

const isDirectExecution = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectExecution) {
  await main()
}
