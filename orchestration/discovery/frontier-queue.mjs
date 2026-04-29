function priorityOf(item) {
  return item.priority ?? 0
}

function frontierKey(item) {
  return `${item.state_hash}:${item.target_ref}:${item.action_kind}`
}

function resolveActionKind(node) {
  const actions = Array.isArray(node.actions) ? node.actions.map((action) => String(action).trim().toLowerCase()) : []
  if (actions.includes('click') || actions.includes('invoke')) return 'invoke'
  if (actions.includes('type') || actions.includes('set-value') || actions.includes('set_value')) return 'set-value'
  if (actions.includes('expand')) return 'expand-collapse'
  if (actions.includes('select')) return 'select'
  if (actions.includes('scroll')) return 'scroll'

  const patterns = Array.isArray(node.patterns) ? node.patterns : []
  if (patterns.includes('Invoke')) return 'invoke'
  if (patterns.includes('Value')) return 'set-value'
  if (patterns.includes('ExpandCollapse')) return 'expand-collapse'
  if (patterns.includes('Selection')) return 'select'
  if (patterns.includes('Scroll')) return 'scroll'
  return null
}

export function extractFrontierFromSnapshot(snapshot) {
  const visualHints = snapshot.visual_summary?.hints ?? []
  if (snapshot.has_uia) {
    return (snapshot.uia_snapshot?.nodes ?? [])
      .map((node, index) => {
        const actionKind = resolveActionKind(node)
        if (!actionKind) {
          return null
        }
        return {
          frontier_id: `${snapshot.state_hash}:uia:${node.automation_id ?? node.name ?? index}`,
          state_hash: snapshot.state_hash,
          origin: 'uia',
          action_kind: actionKind,
          target_ref: node.automation_id ?? node.name ?? `uia-node-${index}`,
          capability_id: node.capability_id ?? null,
          claim_id: node.claim_id ?? null,
          priority: 10,
          visual_hints: visualHints,
          metadata: {
            capability_id: node.capability_id ?? null,
            claim_id: node.claim_id ?? null,
            control_type: node.control_type ?? node.role ?? null,
            name: node.name ?? null,
            patterns: node.patterns ?? [],
            actions: node.actions ?? [],
          },
        }
      })
      .filter(Boolean)
  }

  return (snapshot.visual_summary?.candidates ?? []).map((candidate, index) => ({
    frontier_id: `${snapshot.state_hash}:visual:${candidate.ref ?? index}`,
    state_hash: snapshot.state_hash,
    origin: 'visual',
    action_kind: candidate.action_kind ?? 'click',
    target_ref: candidate.ref ?? `visual-${index}`,
    capability_id: candidate.capability_id ?? null,
    claim_id: candidate.claim_id ?? null,
    priority: candidate.priority ?? 5,
    visual_hints: [],
    metadata: candidate,
  }))
}

export function createFrontierQueue() {
  const entries = new Map()

  return {
    enqueue(item) {
      const key = frontierKey(item)
      const existing = entries.get(key)
      if (!existing || priorityOf(item) > priorityOf(existing)) {
        entries.set(key, { ...item, consumed: Boolean(item.consumed) })
      }
      return entries.get(key)
    },
    pop() {
      const sorted = [...entries.values()]
        .filter((item) => !item.consumed)
        .sort((left, right) => priorityOf(right) - priorityOf(left))
      const next = sorted[0]
      if (!next) {
        return undefined
      }
      entries.delete(frontierKey(next))
      return next
    },
    markConsumed(frontierId) {
      for (const [key, item] of entries.entries()) {
        if (item.frontier_id === frontierId) {
          entries.set(key, { ...item, consumed: true })
          return entries.get(key)
        }
      }
      return undefined
    },
    size() {
      return [...entries.values()].filter((item) => !item.consumed).length
    },
    list() {
      return [...entries.values()]
        .filter((item) => !item.consumed)
        .sort((left, right) => priorityOf(right) - priorityOf(left))
        .map((item) => ({ ...item }))
    },
  }
}
