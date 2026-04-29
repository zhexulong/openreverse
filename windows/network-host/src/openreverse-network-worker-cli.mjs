import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createOpenReverseNetworkWorker } from './openreverse-network-worker.mjs'

function readFlagValue(argv, index, flag) {
  const value = argv[index + 1]
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`missing_value_for_flag:${flag}`)
  }
  return value
}

export function parseNetworkWorkerCliArgs(argv = []) {
  const parsed = {
    host: '127.0.0.1',
    port: 49820,
    workerId: undefined,
    token: undefined,
    artifactsRoot: undefined,
    mitmdumpExecutable: undefined,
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
      case '--worker-id':
        parsed.workerId = readFlagValue(argv, index, flag)
        index += 1
        break
      case '--token':
        parsed.token = readFlagValue(argv, index, flag)
        index += 1
        break
      case '--artifacts-root':
        parsed.artifactsRoot = readFlagValue(argv, index, flag)
        index += 1
        break
      case '--mitmdump-executable':
        parsed.mitmdumpExecutable = readFlagValue(argv, index, flag)
        index += 1
        break
      default:
        throw new Error(`unknown_flag:${flag}`)
    }
  }

  return parsed
}

export async function main(options = {}) {
  const parsed = parseNetworkWorkerCliArgs(options.argv ?? process.argv.slice(2))
  const worker = (options.createWorker ?? createOpenReverseNetworkWorker)({
    workerId: parsed.workerId,
    token: parsed.token,
    artifactsRoot: parsed.artifactsRoot,
    mitmdumpExecutable: parsed.mitmdumpExecutable,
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
      await worker.close()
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
    const handle = await worker.listen({
      host: parsed.host,
      port: parsed.port,
    })
    stdout.write(`${JSON.stringify({
      status: 'listening',
      endpoint: handle.endpoint,
      workerId: handle.workerId,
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
