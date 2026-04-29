function isTemporaryOverlayName(value = '') {
  return typeof value === 'string' && value.startsWith('OPENREVERSE-')
}

function sortStrings(values = []) {
  return [...values].sort((left, right) => left.localeCompare(right))
}

function arraysEqual(left = [], right = []) {
  if (left.length !== right.length) {
    return false
  }
  return left.every((value, index) => value === right[index])
}

function stripTemporaryOverlayMembers(values = []) {
  return values.filter((value) => !isTemporaryOverlayName(value))
}

function tracksStableSelection(entry = {}) {
  return entry?.type === 'Selector'
}

export function diffProxyGraph(beforeSummary = {}, afterSummary = {}) {
  const beforeGroups = beforeSummary?.groups && typeof beforeSummary.groups === 'object'
    ? beforeSummary.groups
    : {}
  const afterGroups = afterSummary?.groups && typeof afterSummary.groups === 'object'
    ? afterSummary.groups
    : {}
  const beforeNames = Object.keys(beforeGroups).filter((name) => !isTemporaryOverlayName(name))
  const afterNames = Object.keys(afterGroups).filter((name) => !isTemporaryOverlayName(name))
  const beforeNameSet = new Set(beforeNames)
  const afterNameSet = new Set(afterNames)

  const addedGroups = sortStrings(afterNames.filter((name) => !beforeNameSet.has(name)))
  const removedGroups = sortStrings(beforeNames.filter((name) => !afterNameSet.has(name)))
  const changedGroupMemberships = []
  const changedGroupSelections = []

  for (const groupName of sortStrings(beforeNames.filter((name) => afterNameSet.has(name)))) {
    const beforeGroup = beforeGroups[groupName] ?? {}
    const afterGroup = afterGroups[groupName] ?? {}
    const comparableBeforeMembers = stripTemporaryOverlayMembers(beforeGroup.all ?? [])
    const comparableAfterMembers = stripTemporaryOverlayMembers(afterGroup.all ?? [])
    if (!arraysEqual(comparableBeforeMembers, comparableAfterMembers)) {
      changedGroupMemberships.push({
        group: groupName,
        before: beforeGroup.all ?? [],
        after: afterGroup.all ?? [],
      })
    }
    if (
      tracksStableSelection(beforeGroup)
      && tracksStableSelection(afterGroup)
      && (beforeGroup.now ?? null) !== (afterGroup.now ?? null)
    ) {
      changedGroupSelections.push({
        group: groupName,
        before: beforeGroup.now ?? null,
        after: afterGroup.now ?? null,
      })
    }
  }

  return {
    added_groups: addedGroups,
    removed_groups: removedGroups,
    changed_group_memberships: changedGroupMemberships,
    changed_group_selections: changedGroupSelections,
    unexpected_drift: (
      addedGroups.length > 0
      || removedGroups.length > 0
      || changedGroupMemberships.length > 0
      || changedGroupSelections.length > 0
    ),
  }
}

export function compareBoundedOverlayGraphSnapshots({
  beforeSnapshot = null,
  afterSnapshot = null,
} = {}) {
  const beforeSummary = beforeSnapshot?.proxy_graph_summary ?? {}
  const afterSummary = afterSnapshot?.proxy_graph_summary ?? {}
  const drift = diffProxyGraph(beforeSummary, afterSummary)

  return {
    strategy: 'compare_bounded_overlay_graph_snapshot',
    comparison_status: 'compared',
    before_probe_kind: beforeSnapshot?.probe_kind ?? null,
    after_probe_kind: afterSnapshot?.probe_kind ?? null,
    before_group_count: Number.isInteger(beforeSummary?.group_count) ? beforeSummary.group_count : 0,
    after_group_count: Number.isInteger(afterSummary?.group_count) ? afterSummary.group_count : 0,
    drift,
    outcome: drift.unexpected_drift ? 'unexpected_drift' : 'no_unexpected_drift',
  }
}
