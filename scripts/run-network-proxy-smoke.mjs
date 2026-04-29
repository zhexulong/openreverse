import { isDirectExecution } from './direct-execution.mjs'
import { runNetworkRuntimeSmoke } from './run-network-runtime-smoke.mjs'

async function main() {
  const result = await runNetworkRuntimeSmoke({
    captureLane: 'proxy',
  })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.outcome === 'observed' ? 0 : 1
}

if (isDirectExecution(import.meta.url)) {
  await main()
}
