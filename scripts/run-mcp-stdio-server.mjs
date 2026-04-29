export async function runMcpStdioServer(server) {
  const transport = await server.start()
  const keepAlive = setInterval(() => {}, 1 << 30)
  process.stdin.resume()

  try {
    await new Promise((resolve, reject) => {
      let settled = false

      const complete = async (error) => {
        if (settled) {
          return
        }
        settled = true
        process.off('SIGINT', handleSignal)
        process.off('SIGTERM', handleSignal)

        try {
          // Ordinary stdio shutdown stops MCP serving only. Destructive runtime teardown,
          // such as ending an active network capture, must go through an explicit teardown path.
          await server.stop?.()
        } catch (stopError) {
          reject(stopError)
          return
        }

        try {
          await transport.close?.()
        } catch (closeError) {
          reject(closeError)
          return
        }

        process.stdin.pause()

        if (error) {
          reject(error)
          return
        }
        resolve()
      }

      const handleSignal = () => {
        void complete()
      }

      transport.onclose = () => {
        void complete()
      }
      transport.onerror = (error) => {
        void complete(error)
      }

      process.once('SIGINT', handleSignal)
      process.once('SIGTERM', handleSignal)
    })
  } finally {
    clearInterval(keepAlive)
  }
}
