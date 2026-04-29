function uniqueStrings(values = []) {
  return [...new Set(
    values
      .filter((value) => typeof value === 'string')
      .map((value) => value.trim())
      .filter(Boolean),
  )]
}

function normalizeGroupEntry(entry = {}) {
  const all = uniqueStrings(Array.isArray(entry?.all) ? entry.all : [])
  if (all.length === 0) {
    return null
  }

  return {
    type: typeof entry?.type === 'string' && entry.type.length > 0
      ? entry.type
      : 'unknown',
    now: typeof entry?.now === 'string' && entry.now.length > 0
      ? entry.now
      : null,
    all,
  }
}

export function summarizeProxyGraph(rawProxyState = {}) {
  const proxyMap = rawProxyState?.proxies && typeof rawProxyState.proxies === 'object'
    ? rawProxyState.proxies
    : {}
  const groups = {}

  for (const [groupName, entry] of Object.entries(proxyMap)) {
    const normalized = normalizeGroupEntry(entry)
    if (!normalized) {
      continue
    }
    groups[groupName] = normalized
  }

  return {
    groups,
    group_count: Object.keys(groups).length,
  }
}
