import { createToolRegistry } from './tool-registry-helpers.mjs'
import { createWindowsUiaProvider } from './providers/windows-uia-provider.mjs'
import { createUiaActivateTool } from './tools/uia-activate-tool.mjs'
import { createUiaCaptureWindowTool } from './tools/uia-capture-window-tool.mjs'
import { createUiaClickTool } from './tools/uia-click-tool.mjs'
import { createUiaEnumerateControlsTool } from './tools/uia-enumerate-controls-tool.mjs'
import { createUiaExplainActionPlanTool } from './tools/uia-explain-action-plan-tool.mjs'
import { createUiaExpandTool } from './tools/uia-expand-tool.mjs'
import { createUiaExecuteActionTool } from './tools/uia-execute-action-tool.mjs'
import { createUiaFillTool } from './tools/uia-fill-tool.mjs'
import { createUiaFocusWindowTool } from './tools/uia-focus-window-tool.mjs'
import { createUiaGetValueTool } from './tools/uia-get-value-tool.mjs'
import { createUiaPressKeyTool } from './tools/uia-press-key-tool.mjs'
import { createUiaScreenshotTool } from './tools/uia-screenshot-tool.mjs'
import { createUiaSelectTool } from './tools/uia-select-tool.mjs'
import { createUiaResolveTargetTool } from './tools/uia-resolve-target-tool.mjs'
import { createUiaSnapshotTool } from './tools/uia-snapshot-tool.mjs'
import { createUiaVerifyPostconditionTool } from './tools/uia-verify-postcondition-tool.mjs'
import { createUiaWaitForWindowTool } from './tools/uia-wait-for-window-tool.mjs'

export function createOpenReverseUiaToolRegistry(options = {}) {
  const provider = options.provider ?? createWindowsUiaProvider(options)
  const toolOptions = {
    ...options,
    provider,
  }

  return createToolRegistry([
    createUiaFocusWindowTool(toolOptions),
    createUiaScreenshotTool(toolOptions),
    createUiaSnapshotTool(toolOptions),
    createUiaClickTool(toolOptions),
    createUiaExpandTool(toolOptions),
    createUiaSelectTool(toolOptions),
    createUiaActivateTool(toolOptions),
    createUiaFillTool(toolOptions),
    createUiaPressKeyTool(toolOptions),
    createUiaWaitForWindowTool(toolOptions),
    createUiaGetValueTool(toolOptions),
    createUiaCaptureWindowTool(toolOptions),
    createUiaEnumerateControlsTool(toolOptions),
    createUiaResolveTargetTool(toolOptions),
    createUiaExplainActionPlanTool(toolOptions),
    createUiaExecuteActionTool(toolOptions),
    createUiaVerifyPostconditionTool(toolOptions),
  ])
}
