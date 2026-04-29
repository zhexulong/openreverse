const ACTIONABLE_PATTERNS = new Set([
  'Invoke',
  'Value',
  'ExpandCollapse',
  'Selection',
  'Scroll',
  'Toggle',
  'RangeValue',
])

const ACTIONABLE_CONTROL_TYPES = new Set([
  'Button',
  'CheckBox',
  'ComboBox',
  'DataItem',
  'Edit',
  'Hyperlink',
  'ListItem',
  'MenuItem',
  'RadioButton',
  'Slider',
  'Spinner',
  'SplitButton',
  'TabItem',
  'TreeItem',
])

const ACTIONABLE_ACTIONS = new Set([
  'click',
  'invoke',
  'type',
  'set-value',
  'set_value',
  'expand',
  'select',
  'scroll',
  'toggle',
  'range-value',
  'range_value',
])

const ACTIONABLE_ROLES = new Set([
  'button',
  'checkbox',
  'combobox',
  'dataitem',
  'document',
  'edit',
  'hyperlink',
  'listitem',
  'menuitem',
  'radiobutton',
  'slider',
  'spinner',
  'splitbutton',
  'tabitem',
  'treeitem',
])

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function normalizeInput(input) {
  if (Array.isArray(input)) {
    return {
      nodes: input,
      probe_outcome: null,
      reason_code: null,
      refusal_reason: null,
      tree_confidence: null,
      raw_artifact_id: null,
    }
  }

  if (input && typeof input === 'object') {
    return {
      nodes: asArray(input.nodes),
      probe_outcome: typeof input.probe_outcome === 'string' ? input.probe_outcome : null,
      reason_code: typeof input.reason_code === 'string' ? input.reason_code : null,
      refusal_reason: typeof input.refusal_reason === 'string' ? input.refusal_reason : null,
      tree_confidence: typeof input.tree_confidence === 'number' ? input.tree_confidence : null,
      raw_artifact_id: typeof input.raw_artifact_id === 'string' ? input.raw_artifact_id : null,
    }
  }

  return normalizeInput([])
}

function normalizeControlType(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeRole(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function hasActionablePattern(node) {
  return asArray(node?.patterns).some((pattern) => ACTIONABLE_PATTERNS.has(pattern))
}

function hasActionableAction(node) {
  return asArray(node?.actions).some((action) => ACTIONABLE_ACTIONS.has(String(action).trim().toLowerCase()))
}

function isActionableControl(node) {
  return ACTIONABLE_CONTROL_TYPES.has(normalizeControlType(node?.control_type))
    || ACTIONABLE_ROLES.has(normalizeRole(node?.role))
    || hasActionablePattern(node)
    || hasActionableAction(node)
}

export function assessUiaAvailability(input = [], options = {}) {
  const normalizedInput = normalizeInput(input)
  const normalizedNodes = normalizedInput.nodes
  const actionableNodeCount = normalizedNodes.filter((node) => isActionableControl(node)).length
  const reasonCodes = []
  const minNodeCount = options.minNodeCount ?? 3

  if (normalizedInput.probe_outcome === 'host_refused' || normalizedInput.reason_code === 'host_refused') {
    return {
      has_uia: false,
      availability_mode: 'host-refused',
      reason_codes: ['host_refused'],
      node_count: normalizedNodes.length,
      actionable_node_count: 0,
      probe_outcome: 'host_refused',
      refusal_reason: normalizedInput.refusal_reason,
      tree_confidence: normalizedInput.tree_confidence,
      raw_artifact_id: normalizedInput.raw_artifact_id,
    }
  }

  if (normalizedInput.probe_outcome === 'transport_error' || normalizedInput.reason_code === 'transport_error') {
    return {
      has_uia: false,
      availability_mode: 'transport-error',
      reason_codes: ['transport_error'],
      node_count: normalizedNodes.length,
      actionable_node_count: 0,
      probe_outcome: 'transport_error',
      refusal_reason: normalizedInput.refusal_reason,
      tree_confidence: normalizedInput.tree_confidence,
      raw_artifact_id: normalizedInput.raw_artifact_id,
    }
  }

  if (normalizedNodes.length === 0) {
    reasonCodes.push('EMPTY_TREE')
    return {
      has_uia: false,
      availability_mode: 'no-uia',
      reason_codes: reasonCodes,
      node_count: 0,
      actionable_node_count: 0,
      probe_outcome: 'empty_tree',
      refusal_reason: normalizedInput.refusal_reason,
      tree_confidence: normalizedInput.tree_confidence,
      raw_artifact_id: normalizedInput.raw_artifact_id,
    }
  }

  if (normalizedNodes.length < minNodeCount) {
    reasonCodes.push('TOO_SHALLOW')
  }

  if (actionableNodeCount === 0) {
    reasonCodes.push('NO_ACTIONABLE_CONTROLS')
  }

  return {
    has_uia: actionableNodeCount > 0,
    availability_mode: actionableNodeCount > 0 ? 'actionable-uia' : 'weak-uia',
    reason_codes: actionableNodeCount > 0 ? [] : reasonCodes,
    node_count: normalizedNodes.length,
    actionable_node_count: actionableNodeCount,
    probe_outcome: actionableNodeCount > 0 ? 'success' : 'weak_uia',
    refusal_reason: normalizedInput.refusal_reason,
    tree_confidence: normalizedInput.tree_confidence,
    raw_artifact_id: normalizedInput.raw_artifact_id,
  }
}
