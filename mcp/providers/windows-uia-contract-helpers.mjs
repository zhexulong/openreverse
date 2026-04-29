const SUPPORTED_UIA_ACTION_TYPES = [
  'focus_window',
  'uia_click',
  'uia_invoke',
  'uia_expand',
  'uia_select',
  'uia_activate_target',
  'uia_hotkey',
  'bounded_visual_click',
  'bounded_text_input',
  'uia_wait_window',
  'uia_set_value',
  'uia_get_value',
]

const BLOCKED_OPERATION_FAMILIES = new Set([
  'power_shell',
  'file_delete',
  'file_overwrite',
  'registry_edit',
  'process_kill',
  'file_move_external',
  'ambiguous_confirmation',
])

function normalizeString(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function normalizeComparableName(value) {
  if (typeof value !== 'string') return ''
  return value
    .trim()
    .replaceAll('&', '')
    .replace(/\s+/g, ' ')
    .replace(/\s*[\(（][^)）]{1,8}[\)）]\s*$/u, '')
    .replace(/\s*(\.{3}|…|:|：)\s*$/u, '')
    .trim()
    .toLowerCase()
}

function getNodeAutomationId(node = {}) {
  return node.automation_id
    ?? node.automationId
    ?? node.attrs?.automation_id
    ?? node.attrs?.AutomationId
    ?? null
}

function selectorHasStructuralFields(selector = {}) {
  return Boolean(
    selector.node_id
      || selector.automation_id
      || selector.name
      || selector.role
      || selector.bounds,
  )
}

function boundsMatch(left, right) {
  if (!left || !right) return false
  return left.x === right.x
    && left.y === right.y
    && left.width === right.width
    && left.height === right.height
}

function matchesSelector(node, selector = {}) {
  if (selector.node_id && normalizeString(node.node_id) !== normalizeString(selector.node_id)) {
    return false
  }
  if (selector.automation_id && normalizeString(getNodeAutomationId(node)) !== normalizeString(selector.automation_id)) {
    return false
  }
  if (selector.name && normalizeComparableName(node.name) !== normalizeComparableName(selector.name)) {
    return false
  }
  if (selector.role && normalizeString(node.role) !== normalizeString(selector.role)) {
    return false
  }
  if (selector.bounds && !boundsMatch(node.bounds, selector.bounds)) {
    return false
  }
  return true
}

function flattenNodes(nodes = []) {
  const flattened = []
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node !== 'object') continue
    flattened.push(node)
    if (Array.isArray(node.children) && node.children.some((child) => child && typeof child === 'object')) {
      flattened.push(...flattenNodes(node.children))
    }
  }
  return flattened
}

function computeConfidence(selector = {}) {
  let confidence = 0.55
  if (selector.node_id) confidence += 0.2
  if (selector.automation_id) confidence += 0.2
  if (selector.name) confidence += 0.05
  if (selector.role) confidence += 0.05
  if (selector.bounds) confidence += 0.05
  return Number(Math.min(confidence, 0.99).toFixed(2))
}

function describeSelector(selector = {}) {
  return selector.name
    ?? selector.automation_id
    ?? selector.node_id
    ?? selector.role
    ?? 'target control'
}

function buildSuccessfulReview(extra = {}) {
  return {
    second_pass_ok: true,
    allowlist_match: true,
    ...extra,
  }
}

function buildRefusal(reason, extraReview = {}) {
  return {
    success: false,
    refusal_reason: reason,
    review: {
      second_pass_ok: false,
      allowlist_match: false,
      ...extraReview,
    },
    logs: [],
  }
}

export function createResolveTargetResponse({
  enumerateResponse,
  selector = {},
  visualHint,
  targetWindow = {},
}) {
  if (!selectorHasStructuralFields(selector)) {
    return buildRefusal(
      visualHint
        ? 'UIA resolve_target requires structural selector fields; visual-only hints belong to the CUA lane.'
        : 'UIA resolve_target requires at least one structural selector field.',
    )
  }

  if (!enumerateResponse?.success) {
    return {
      success: false,
      refusal_reason: enumerateResponse?.refusal_reason ?? 'UIA enumerate_controls failed during resolve_target.',
      review: enumerateResponse?.review ?? buildRefusal('enumerate-controls-failed').review,
      logs: enumerateResponse?.logs ?? [],
    }
  }

  const nodes = flattenNodes(enumerateResponse?.result?.nodes ?? [])
  const matches = nodes.filter((node) => matchesSelector(node, selector))

  if (matches.length === 0) {
    return buildRefusal(`No UIA control matched selector "${describeSelector(selector)}".`)
  }

  if (matches.length > 1) {
    return buildRefusal(`UIA selector "${describeSelector(selector)}" is ambiguous across ${matches.length} controls.`)
  }

  const [match] = matches
  return {
    success: true,
    review: buildSuccessfulReview(),
    logs: [],
    result: {
      target: {
        process_name: selector.process_name ?? targetWindow.process_name ?? null,
        root: selector.root ?? null,
        node_id: match.node_id ?? selector.node_id ?? null,
        automation_id: getNodeAutomationId(match) ?? selector.automation_id ?? null,
        name: match.name ?? selector.name ?? null,
        role: match.role ?? selector.role ?? null,
        bounds: match.bounds ?? selector.bounds ?? null,
        timeout_ms: selector.timeout_ms ?? null,
      },
      provenance: 'uia',
      confidence: computeConfidence(selector),
    },
  }
}

function createPlanSummary(actionType, selector, targetWindow = {}) {
  const label = describeSelector(selector)

  switch (actionType) {
    case 'focus_window':
      return `Would focus the target window for ${targetWindow.process_name ?? 'the requested application'}.`
    case 'uia_invoke':
    case 'uia_click':
      return `Would invoke grounded UIA control "${label}".`
    case 'uia_expand':
      return `Would expand grounded UIA control "${label}".`
    case 'uia_select':
      return `Would select grounded UIA item "${label}".`
    case 'uia_activate_target':
      return `Would activate grounded UIA target "${label}".`
    case 'uia_hotkey':
      return `Would send a bounded hotkey chord to ${targetWindow.process_name ?? 'the target window'}.`
    case 'bounded_visual_click':
      return `Would perform a bounded visual click for "${label}".`
    case 'bounded_text_input':
      return `Would send bounded text input for "${label}".`
    case 'uia_wait_window':
      return `Would wait for grounded UIA window "${label}".`
    case 'uia_set_value':
      return `Would set the grounded UIA value for "${label}".`
    case 'uia_get_value':
      return `Would read the grounded UIA value for "${label}".`
    default:
      return `Would execute ${actionType}.`
  }
}

function createPlannedSteps(actionType, selector = {}, expectedPostcondition) {
  const groundedSelector = selectorHasStructuralFields(selector)
  const groundedPrefix = groundedSelector ? ['Ground target through UIA selector'] : []

  let steps
  switch (actionType) {
    case 'focus_window':
      steps = ['Resolve target window', 'Bring target window to foreground']
      break
    case 'uia_invoke':
    case 'uia_click':
      steps = [...groundedPrefix, 'Invoke grounded UIA control']
      break
    case 'uia_expand':
      steps = [...groundedPrefix, 'Expand grounded UIA control']
      break
    case 'uia_select':
      steps = [...groundedPrefix, 'Select grounded UIA item']
      break
    case 'uia_activate_target':
      steps = [...groundedPrefix, 'Activate grounded UIA target']
      break
    case 'uia_hotkey':
      steps = ['Focus target window if needed', 'Send bounded hotkey chord']
      break
    case 'bounded_visual_click':
      steps = [...groundedPrefix, 'Perform bounded visual click']
      break
    case 'bounded_text_input':
      steps = groundedPrefix.length > 0
        ? [...groundedPrefix, 'Set bounded text input on grounded control']
        : ['Focus target window if needed', 'Send bounded text input']
      break
    case 'uia_wait_window':
      steps = [...groundedPrefix, 'Wait for grounded UIA window context']
      break
    case 'uia_set_value':
      steps = [...groundedPrefix, 'Set grounded control value']
      break
    case 'uia_get_value':
      steps = [...groundedPrefix, 'Read grounded control value']
      break
    default:
      steps = [`Describe unsupported action ${actionType}`]
      break
  }

  if (expectedPostcondition) {
    steps.push('Verify expected postcondition')
  }

  return steps
}

export function createExplainActionPlanResponse({
  actionType,
  selector = {},
  operationFamily,
  expectedPostcondition,
  targetWindow = {},
}) {
  if (!actionType || !SUPPORTED_UIA_ACTION_TYPES.includes(actionType)) {
    return buildRefusal(`Unsupported UIA action type for explain_action_plan: ${actionType ?? 'unknown'}.`, {
      dry_run_used: true,
    })
  }

  if (operationFamily && BLOCKED_OPERATION_FAMILIES.has(operationFamily)) {
    return buildRefusal(`Destructive helper requests are blocked by default: ${operationFamily}.`, {
      dry_run_used: true,
    })
  }

  return {
    success: true,
    review: buildSuccessfulReview({ dry_run_used: true }),
    logs: [],
    result: {
      dry_run: true,
      summary: createPlanSummary(actionType, selector, targetWindow),
      planned_steps: createPlannedSteps(actionType, selector, expectedPostcondition),
    },
  }
}

export { SUPPORTED_UIA_ACTION_TYPES }
