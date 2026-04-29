import { createWindowsBrokerTransport } from '../mcp/providers/windows-broker-transport.mjs'
import { createWindowsBrokerClient } from '../mcp/providers/windows-broker-client.mjs'

const endpoint = process.env.BROKER_ENDPOINT ?? 'http://127.0.0.1:59123'
const sessionId = process.env.OPENREVERSE_SESSION_ID ?? 'debug-focus-client'
const processName = process.env.OPENREVERSE_TARGET_PROCESS ?? 'notepad.exe'

const transport = createWindowsBrokerTransport({ endpoint })
const client = createWindowsBrokerClient({
  transport,
  sessionId,
  targetWindow: {
    process_name: processName,
  },
})

const response = await client.focusTargetWindow()
process.stdout.write(`${JSON.stringify(response, null, 2)}\n`)
