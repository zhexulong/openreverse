function sleep(ms) {
  if (ms <= 0) {
    return Promise.resolve()
  }
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function checkBrokerHealth(handle, input, options) {
  if (typeof options.healthCheck === 'function') {
    return options.healthCheck(handle, input)
  }
  if (typeof handle?.healthCheck === 'function') {
    return handle.healthCheck(input)
  }
  return true
}

export function createBrokerManager(options = {}) {
  const startBroker = options.startBroker ?? (async (input = {}) => ({ endpoint: input.endpoint }))
  const maxAttempts = options.maxAttempts ?? 20
  const pollIntervalMs = options.pollIntervalMs ?? 50
  let state = 'stopped'
  let handle
  let startPromise

  return {
    status() {
      return state
    },
    current() {
      return handle
    },
    async start(input = {}) {
      if (state === 'running') {
        return handle
      }
      if (startPromise) {
        return startPromise
      }

      state = 'starting'
      startPromise = (async () => {
        try {
          handle = await startBroker(input)
          let healthy = false
          let lastError
          for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
            try {
              if (await checkBrokerHealth(handle, input, options)) {
                healthy = true
                break
              }
            } catch (error) {
              lastError = error
            }
            await sleep(pollIntervalMs)
          }
          if (!healthy) {
            if (typeof options.stopBroker === 'function') {
              await options.stopBroker(handle)
            } else if (typeof handle?.stop === 'function') {
              await handle.stop()
            }
            handle = undefined
            state = 'failed'
            const detail = lastError instanceof Error ? ` Last error: ${lastError.message}` : ''
            throw new Error(`Broker health check did not pass before timeout.${detail}`)
          }
          state = 'running'
          return handle
        } catch (error) {
          state = 'failed'
          throw error
        } finally {
          startPromise = undefined
        }
      })()

      return startPromise
    },
    async stop() {
      if (state === 'stopped') {
        return
      }

      state = 'stopping'
      try {
        if (typeof options.stopBroker === 'function') {
          await options.stopBroker(handle)
        } else if (typeof handle?.stop === 'function') {
          await handle.stop()
        }
      } finally {
        handle = undefined
        state = 'stopped'
      }
    },
  }
}
