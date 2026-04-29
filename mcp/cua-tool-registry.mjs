import { createToolRegistry } from './tool-registry-helpers.mjs'
import { createCuaClickTool } from './tools/cua-click-tool.mjs'
import { createCuaDoubleClickTool } from './tools/cua-double-click-tool.mjs'
import { createCuaDragTool } from './tools/cua-drag-tool.mjs'
import { createCuaGetLastReportTool } from './tools/cua-get-last-report-tool.mjs'
import { createCuaMoveTool } from './tools/cua-move-tool.mjs'
import { createCuaPreflightTool } from './tools/cua-preflight-tool.mjs'
import { createCuaPressKeyTool } from './tools/cua-press-key-tool.mjs'
import { createCuaRunTaskTool } from './tools/cua-run-task-tool.mjs'
import { createCuaScrollTool } from './tools/cua-scroll-tool.mjs'
import { createCuaSnapshotTool } from './tools/cua-snapshot-tool.mjs'
import { createCuaTypeTool } from './tools/cua-type-tool.mjs'
import { createCuaWaitForTool } from './tools/cua-wait-for-tool.mjs'

export function createOpenReverseCuaToolRegistry(options = {}) {
  const cuaOptions = {
    ...(options.cua ?? {}),
    artifactsRoot: options.artifactsRoot,
    provider: options.cua?.provider ?? options.cuaProvider,
  }

  return createToolRegistry([
    createCuaClickTool(cuaOptions),
    createCuaDoubleClickTool(cuaOptions),
    createCuaDragTool(cuaOptions),
    createCuaGetLastReportTool(cuaOptions),
    createCuaMoveTool(cuaOptions),
    createCuaPreflightTool(cuaOptions),
    createCuaPressKeyTool(cuaOptions),
    createCuaRunTaskTool(cuaOptions),
    createCuaScrollTool(cuaOptions),
    createCuaSnapshotTool(cuaOptions),
    createCuaTypeTool(cuaOptions),
    createCuaWaitForTool(cuaOptions),
  ])
}
