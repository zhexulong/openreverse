export function renderCuaRuntimeGoal(invocation = {}) {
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
    observationMode: invocation.observationMode ?? null,
  }

  return `${invocation.goalTemplate ?? 'Run one bounded visual computer-use action.'}\n\nStructured OpenReverse CUA invocation:\n${JSON.stringify(payload, null, 2)}`
}
