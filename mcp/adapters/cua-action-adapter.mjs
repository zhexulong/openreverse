function summarizeVisualTarget(target) {
  if (!target) return null
  return target.text ?? target.description ?? target.nearText ?? null
}

function createContractError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

function parseSnapshotRefSession(snapshotRef) {
  const match = /^openreverse:\/\/session\/([^/]+)\//.exec(snapshotRef ?? '')
  return match?.[1] ?? null
}

function normalizeTargetWindow(input = {}) {
  if (input.targetWindow) {
    if (input.processName && input.targetWindow.process_name && input.processName !== input.targetWindow.process_name) {
      throw createContractError('target_window_conflict')
    }
    if (input.windowTitle && input.targetWindow.title && input.windowTitle !== input.targetWindow.title) {
      throw createContractError('target_window_conflict')
    }
    return { ...input.targetWindow }
  }

  return {
    process_name: input.processName,
    title: input.windowTitle,
  }
}

function buildGoalTemplate(toolName, input) {
  const targetSummary = summarizeVisualTarget(input.target ?? input.sourceTarget ?? input.destinationTarget)
  switch (toolName) {
    case 'cua_snapshot':
      return `Capture a bounded observation for ${input.processName ?? input.targetWindow?.process_name ?? 'the target window'}.`
    case 'cua_run_task':
      return input.goal ?? 'Run one bounded fallback visual task when the atomic CUA tool surface is insufficient.'
    case 'cua_click':
      return `Click ${targetSummary ?? 'the requested visual target'}.`
    case 'cua_double_click':
      return `Double-click ${targetSummary ?? 'the requested visual target'}.`
    case 'cua_type':
      return `Type the requested text into ${targetSummary ?? 'the current focused target'}.`
    case 'cua_press_key':
      return `Press ${(input.keys ?? []).join('+') || 'the requested keys'}.`
    case 'cua_scroll':
      return 'Scroll the requested bounded visual region.'
    case 'cua_move':
      return `Move to ${targetSummary ?? 'the requested visual target'}.`
    case 'cua_drag':
      return `Drag from ${summarizeVisualTarget(input.sourceTarget) ?? 'the requested source'} to ${summarizeVisualTarget(input.destinationTarget) ?? 'the requested destination'}.`
    case 'cua_wait_for':
      return `Wait for ${input.condition?.type ?? 'the requested visual condition'}.`
    default:
      return 'Run one bounded visual computer-use action.'
  }
}

function createObservationPolicy(toolName, input = {}) {
  if (toolName === 'cua_snapshot') {
    return { observation_mode: 'snapshot', requiresSnapshotRef: false, createsFreshObservation: true }
  }

  if (toolName === 'cua_click' || toolName === 'cua_double_click') {
    if (input.target) {
      return { observation_mode: 'direct_visual_target', requiresSnapshotRef: false, createsFreshObservation: false }
    }
    return { observation_mode: 'bound', requiresSnapshotRef: true, createsFreshObservation: false }
  }

  if (toolName === 'cua_move' || toolName === 'cua_drag') {
    return { observation_mode: 'bound', requiresSnapshotRef: true, createsFreshObservation: false }
  }

  if (toolName === 'cua_type') {
    if (input.target) {
      return { observation_mode: 'bound', requiresSnapshotRef: true, createsFreshObservation: false }
    }
    return { observation_mode: 'focus_path', requiresSnapshotRef: false, createsFreshObservation: true }
  }

  if (toolName === 'cua_scroll') {
    if (input.regionHint) {
      return { observation_mode: input.snapshotRef ? 'bound' : 'one_shot_fresh', requiresSnapshotRef: false, createsFreshObservation: !input.snapshotRef }
    }
    return { observation_mode: 'bound_window_scroll', requiresSnapshotRef: true, createsFreshObservation: false }
  }

  if (toolName === 'cua_wait_for') {
    const type = input.condition?.type
    if (type === 'visual_target_appears' || type === 'visual_target_disappears' || type === 'region_stable') {
      return { observation_mode: 'bound', requiresSnapshotRef: true, createsFreshObservation: false }
    }
    return { observation_mode: input.snapshotRef ? 'bound' : 'one_shot_fresh', requiresSnapshotRef: false, createsFreshObservation: !input.snapshotRef }
  }

  if (toolName === 'cua_press_key') {
    return { observation_mode: input.snapshotRef ? 'bound' : 'no_observation', requiresSnapshotRef: false, createsFreshObservation: false }
  }

  if (toolName === 'cua_run_task') {
    return { observation_mode: 'task', requiresSnapshotRef: false, createsFreshObservation: false }
  }

  return { observation_mode: 'unknown', requiresSnapshotRef: false, createsFreshObservation: false }
}

export function validateCuaOperationInput(toolName, input = {}, targetWindow = normalizeTargetWindow(input)) {
  const targetIdentity = targetWindow?.hwnd ?? targetWindow?.pid ?? targetWindow?.process_name
  if (!targetIdentity) {
    throw createContractError('target_window_missing')
  }

  if (input.snapshotRef) {
    const snapshotSession = parseSnapshotRefSession(input.snapshotRef)
    if (snapshotSession && snapshotSession !== input.sessionId) {
      throw createContractError('snapshot_ref_mismatch')
    }
  }

  const observationPolicy = createObservationPolicy(toolName, input)
  if (observationPolicy.requiresSnapshotRef && !input.snapshotRef) {
    throw createContractError('snapshot_ref_missing')
  }

  if (toolName === 'cua_scroll' && !input.regionHint && !input.snapshotRef) {
    throw createContractError('snapshot_ref_missing')
  }

  if (toolName === 'cua_move' && !input.target && !input.regionHint) {
    throw createContractError('visual_grounding_missing')
  }

  if (toolName === 'cua_drag') {
    const hasSourceGrounding = Boolean(input.sourceTarget || input.sourceRegionHint)
    const hasDestinationGrounding = Boolean(input.destinationTarget || input.destinationRegionHint)
    if (!hasSourceGrounding || !hasDestinationGrounding) {
      throw createContractError('visual_grounding_missing')
    }
  }

  return observationPolicy
}

export function renderCuaRuntimeGoal(invocation) {
  const payload = {
    toolName: invocation.toolName,
    actionKind: invocation.actionKind,
    targetWindow: invocation.targetWindow,
    snapshotRef: invocation.snapshotRef ?? null,
    target: invocation.target ?? null,
    sourceTarget: invocation.sourceTarget ?? null,
    destinationTarget: invocation.destinationTarget ?? null,
    text: invocation.text ?? null,
    clearFirst: invocation.clearFirst ?? false,
    keys: invocation.keys ?? null,
    button: invocation.button ?? null,
    deltaX: invocation.deltaX ?? null,
    deltaY: invocation.deltaY ?? null,
    regionHint: invocation.regionHint ?? null,
    sourceRegionHint: invocation.sourceRegionHint ?? null,
    destinationRegionHint: invocation.destinationRegionHint ?? null,
    condition: invocation.condition ?? null,
    timeoutMs: invocation.timeoutMs ?? null,
    pollIntervalMs: invocation.pollIntervalMs ?? null,
    expectedPostcondition: invocation.expectedPostcondition ?? null,
    visualHint: invocation.visualHint ?? null,
    observationMode: invocation.observationMode,
  }

  return `${invocation.goalTemplate}\n\nStructured OpenReverse CUA invocation:\n${JSON.stringify(payload, null, 2)}`
}

export function createCuaOperationInvocation(toolName, input = {}) {
  const targetWindow = normalizeTargetWindow(input)
  const observationPolicy = validateCuaOperationInput(toolName, input, targetWindow)

  return {
    toolName,
    actionKind: toolName.replace(/^cua_/, ''),
    targetWindow,
    goalTemplate: buildGoalTemplate(toolName, input),
    snapshotRef: input.snapshotRef,
    target: input.target,
    sourceTarget: input.sourceTarget,
    destinationTarget: input.destinationTarget,
    text: input.text,
    clearFirst: input.clearFirst,
    keys: input.keys,
    button: input.button,
    deltaX: input.deltaX,
    deltaY: input.deltaY,
    regionHint: input.regionHint,
    sourceRegionHint: input.sourceRegionHint,
    destinationRegionHint: input.destinationRegionHint,
    condition: input.condition,
    timeoutMs: input.timeoutMs,
    pollIntervalMs: input.pollIntervalMs,
    expectedPostcondition: input.expectedPostcondition,
    visualHint: input.visualHint,
    observationMode: observationPolicy.observation_mode,
    createsFreshObservation: observationPolicy.createsFreshObservation,
    stepBudget: input.stepBudget ?? 1,
    targetSummary: summarizeVisualTarget(input.target ?? input.sourceTarget ?? input.destinationTarget),
  }
}
