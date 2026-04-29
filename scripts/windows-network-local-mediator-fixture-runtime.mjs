import { createWindowsNetworkSmokeRequesterRuntime } from './windows-network-smoke-requester-runtime.mjs'

export const WINDOWS_NETWORK_LOCAL_MEDIATOR_FIXTURE_ENTRYPOINT = 'windows-network-local-mediator-fixture-runtime'

export function createWindowsNetworkLocalMediatorFixtureRuntime(options = {}) {
  const requesterRuntimeFactory = options.createWindowsSmokeRequesterRuntime
    ?? ((runtimeOptions = {}) => createWindowsNetworkSmokeRequesterRuntime(runtimeOptions))
  const requesterRuntime = typeof requesterRuntimeFactory === 'function'
    ? requesterRuntimeFactory({
      execFileImpl: options.execFileImpl,
      fetchImpl: options.fetchImpl,
      mkdirImpl: options.mkdirImpl,
      writeFileImpl: options.writeFileImpl,
      nodeExecutable: options.nodeExecutable,
      windowsTempPath: options.windowsTempPath,
      pollIntervalMs: options.pollIntervalMs,
      maxAttempts: options.maxAttempts,
      startupCommandTimeoutMs: options.startupCommandTimeoutMs,
      powershellPath: options.powershellPath,
      spawnImpl: options.spawnImpl,
      useShellWrapperForWindowsInterop: options.useShellWrapperForWindowsInterop,
    })
    : requesterRuntimeFactory
  const fixtureId = 'mediator_diagnostics'
  const defaultDispatchMode = options.defaultDispatchMode ?? 'in_process_http'

  return {
    async start(input = {}) {
      const handle = await requesterRuntime.start(input)
      return {
        ...handle,
        processName: handle.processName ?? handle.health?.processName,
        fixtureId,
        fixtureEntrypoint: WINDOWS_NETWORK_LOCAL_MEDIATOR_FIXTURE_ENTRYPOINT,
        defaultDispatchMode,
      }
    },

    async dispatch(handle = {}, input = {}) {
      return requesterRuntime.dispatch(handle, {
        ...input,
        dispatchMode: input.dispatchMode ?? handle.defaultDispatchMode ?? defaultDispatchMode,
      })
    },

    async healthCheck(handle = {}) {
      const health = await requesterRuntime.healthCheck(handle)
      return {
        ...health,
        processName: health.processName ?? handle.processName,
        fixtureId,
        fixtureEntrypoint: WINDOWS_NETWORK_LOCAL_MEDIATOR_FIXTURE_ENTRYPOINT,
      }
    },

    async stop(handle = {}) {
      return requesterRuntime.stop(handle)
    },
  }
}
