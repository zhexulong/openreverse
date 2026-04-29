import {
  runCodexThreadWatcher,
} from './codex-thread-watch-lib.mjs'

function parseArgs(argv) {
  const options = {
    ws: 'ws://127.0.0.1:4242',
    cwd: process.cwd(),
    intervalMs: 5000,
    limit: 10,
    threadId: null,
    once: false,
    json: false,
    failOnNoMatch: false,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    const next = argv[index + 1]
    if (token === '--ws') {
      options.ws = next
      index += 1
    } else if (token === '--cwd') {
      options.cwd = next
      index += 1
    } else if (token === '--thread-id') {
      options.threadId = next
      index += 1
    } else if (token === '--interval-ms') {
      options.intervalMs = Number.parseInt(next, 10)
      index += 1
    } else if (token === '--limit') {
      options.limit = Number.parseInt(next, 10)
      index += 1
    } else if (token === '--once') {
      options.once = true
    } else if (token === '--json') {
      options.json = true
    } else if (token === '--fail-on-no-match') {
      options.failOnNoMatch = true
    } else if (token === '--help' || token === '-h') {
      options.help = true
    }
  }

  return options
}

function printHelp() {
  process.stdout.write(`Usage: node scripts/watch-codex-thread.mjs [options]

Options:
  --ws <url>           Codex app-server websocket endpoint (default: ws://127.0.0.1:4242)
  --cwd <path>         Workspace cwd used to select the active thread (default: current directory)
  --thread-id <id>     Watch a specific Codex thread id instead of auto-selecting by cwd
  --interval-ms <n>    Poll interval in milliseconds (default: 5000)
  --limit <n>          thread/list page size when searching for a candidate thread (default: 10)
  --json               Emit machine-readable JSON snapshots alongside watcher output
  --fail-on-no-match   Exit with code 2 when no matching thread is available
  --once               Emit one snapshot and exit
  --help               Show this help
`)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }
  const result = await runCodexThreadWatcher(options)
  process.exitCode = result.exitCode
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exitCode = 1
})
