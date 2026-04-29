function normalizeSessionToken(sessionId = '') {
  return String(sessionId)
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'session'
}

function asArray(value) {
  return Array.isArray(value) ? [...value] : []
}

function detectLineEnding(text = '') {
  return String(text).includes('\r\n') ? '\r\n' : '\n'
}

function trimTrailingBlankLines(lines = []) {
  const normalized = [...lines]
  while (normalized.length > 0 && normalized[normalized.length - 1].trim().length === 0) {
    normalized.pop()
  }
  return normalized
}

function findTopLevelSectionIndex(lines = [], sectionName = '') {
  return lines.findIndex((line) => line.trim() === `${sectionName}:`)
}

function findTopLevelSectionEnd(lines = [], startIndex = -1) {
  if (startIndex < 0) {
    return lines.length
  }
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (/^\S/.test(line) && !line.startsWith('#')) {
      return index
    }
  }
  return lines.length
}

function insertYamlListSection(lines = [], sectionName = '', itemLines = []) {
  const normalizedItems = itemLines.filter((line) => typeof line === 'string' && line.length > 0)
  if (normalizedItems.length === 0) {
    return [...lines]
  }

  const sectionIndex = findTopLevelSectionIndex(lines, sectionName)
  const nextLines = [...lines]

  if (sectionIndex < 0) {
    const trimmed = trimTrailingBlankLines(nextLines)
    if (trimmed.length > 0) {
      trimmed.push('')
    }
    trimmed.push(`${sectionName}:`, ...normalizedItems)
    return trimmed
  }

  const sectionEnd = findTopLevelSectionEnd(nextLines, sectionIndex)
  const before = nextLines.slice(0, sectionIndex + 1)
  const existing = nextLines.slice(sectionIndex + 1, sectionEnd)
  const after = nextLines.slice(sectionEnd)
  return [...before, ...normalizedItems, ...existing, ...after]
}

function uniqueStrings(values = []) {
  return [...new Set(
    values
      .filter((value) => typeof value === 'string')
      .map((value) => value.trim())
      .filter(Boolean),
  )]
}

function normalizeLiveProxyMap(liveProxyState = null) {
  if (liveProxyState?.proxies && typeof liveProxyState.proxies === 'object') {
    return liveProxyState.proxies
  }
  if (liveProxyState && typeof liveProxyState === 'object') {
    return liveProxyState
  }
  return {}
}

function isOpenReverseOverlayName(value = '') {
  return typeof value === 'string' && value.startsWith('OPENREVERSE-')
}

function normalizeLiveGroupMembers(entry = {}) {
  return uniqueStrings(asArray(entry?.all))
    .filter((value) => !isOpenReverseOverlayName(value))
}

function collectPreservedSelectorSelections(liveProxyMap = {}) {
  return Object.entries(liveProxyMap)
    .filter(([groupName, entry]) => {
      const selectedProxy = typeof entry?.now === 'string' ? entry.now.trim() : ''
      return (
        typeof groupName === 'string'
        && groupName.length > 0
        && !isOpenReverseOverlayName(groupName)
        && entry?.type === 'Selector'
        && selectedProxy.length > 0
        && !isOpenReverseOverlayName(selectedProxy)
      )
    })
    .map(([groupName, entry]) => ({
      group: groupName,
      proxy: entry.now.trim(),
    }))
}

function replaceYamlGroupProxyMembers(blockLines = [], nextMembers = []) {
  const proxiesIndex = blockLines.findIndex((line) => line.trim() === 'proxies:')
  if (proxiesIndex < 0 || nextMembers.length === 0) {
    return [...blockLines]
  }

  let membersEnd = proxiesIndex + 1
  while (membersEnd < blockLines.length && /^ {6}- /.test(blockLines[membersEnd])) {
    membersEnd += 1
  }

  return [
    ...blockLines.slice(0, proxiesIndex + 1),
    ...nextMembers.map((member) => `      - ${member}`),
    ...blockLines.slice(membersEnd),
  ]
}

function preserveYamlProxyGroupMembership(lines = [], liveProxyMap = {}) {
  const sectionIndex = findTopLevelSectionIndex(lines, 'proxy-groups')
  if (sectionIndex < 0) {
    return [...lines]
  }

  const sectionEnd = findTopLevelSectionEnd(lines, sectionIndex)
  const sectionLines = lines.slice(sectionIndex + 1, sectionEnd)
  const rewrittenSectionLines = []

  for (let index = 0; index < sectionLines.length;) {
    const line = sectionLines[index]
    const match = /^  - name:\s*(.+?)\s*$/.exec(line)
    if (!match) {
      rewrittenSectionLines.push(line)
      index += 1
      continue
    }

    let blockEnd = index + 1
    while (blockEnd < sectionLines.length && !/^  - name:\s+/.test(sectionLines[blockEnd])) {
      blockEnd += 1
    }

    const groupName = match[1].trim()
    const liveMembers = normalizeLiveGroupMembers(liveProxyMap[groupName])
    const blockLines = sectionLines.slice(index, blockEnd)
    rewrittenSectionLines.push(...replaceYamlGroupProxyMembers(blockLines, liveMembers))
    index = blockEnd
  }

  return [
    ...lines.slice(0, sectionIndex + 1),
    ...rewrittenSectionLines,
    ...lines.slice(sectionEnd),
  ]
}

function buildScopedRules({
  scopeMode,
  scopeTarget = null,
  targetHints = {},
  domainTargets = [],
  selectGroupName,
}) {
  const rules = []
  const processName = typeof targetHints.process_name === 'string' && targetHints.process_name.length > 0
    ? targetHints.process_name
    : scopeTarget

  if (scopeMode === 'process_name' && typeof processName === 'string' && processName.length > 0) {
    rules.push(`PROCESS-NAME,${processName},${selectGroupName}`)
  }

  for (const domain of uniqueStrings([
    ...domainTargets,
    targetHints.domain,
    ...(Array.isArray(targetHints.domains) ? targetHints.domains : []),
  ])) {
    rules.push(`DOMAIN,${domain},${selectGroupName}`)
  }

  if (rules.length === 0) {
    throw new Error(`Unsupported Mihomo overlay scope: ${scopeMode ?? 'unknown'}`)
  }

  return rules
}

export function buildMihomoBoundedOverlayPayload({
  sessionId,
  baseConfigText,
  proxyEndpoint,
  scopeMode,
  scopeTarget = null,
  targetHints = {},
  domainTargets = [],
  restorePath = null,
  liveProxyState = null,
} = {}) {
  if (typeof baseConfigText !== 'string' || baseConfigText.length === 0) {
    throw new Error('mihomo_base_config_text_missing')
  }
  if (typeof proxyEndpoint?.host !== 'string' || !Number.isInteger(proxyEndpoint?.port)) {
    throw new Error('mihomo_proxy_endpoint_invalid')
  }

  const sessionToken = normalizeSessionToken(sessionId)
  const proxyName = `OPENREVERSE-MITM-${sessionToken}`
  const selectGroupName = `OPENREVERSE-SELECT-${sessionToken}`
  const liveProxyMap = normalizeLiveProxyMap(liveProxyState)
  const preservedSelectorSelections = collectPreservedSelectorSelections(liveProxyMap)
  const scopedRules = buildScopedRules({
    scopeMode,
    scopeTarget,
    targetHints,
    domainTargets,
    selectGroupName,
  })

  const lineEnding = detectLineEnding(baseConfigText)
  const baseLines = preserveYamlProxyGroupMembership(
    String(baseConfigText).replaceAll('\r\n', '\n').split('\n'),
    liveProxyMap,
  )
  const withProxy = insertYamlListSection(baseLines, 'proxies', [
    `  - name: ${proxyName}`,
    '    type: http',
    `    server: ${proxyEndpoint.host}`,
    `    port: ${proxyEndpoint.port}`,
  ])
  const withProxyGroup = insertYamlListSection(withProxy, 'proxy-groups', [
    `  - name: ${selectGroupName}`,
    '    type: select',
    '    proxies:',
    `      - ${proxyName}`,
  ])
  const withRules = insertYamlListSection(
    withProxyGroup,
    'rules',
    scopedRules.map((rule) => `  - ${rule}`),
  )
  const payload = `${trimTrailingBlankLines(withRules).join(lineEnding)}${lineEnding}`

  return {
    payload,
    proxyName,
    selectGroupName,
    scopedRules,
    preservedSelectorSelections,
    restoreContext: {
      restore_path: restorePath,
      activation_reload_kind: 'payload',
      restore_reload_kind: 'path',
      select_group_name: selectGroupName,
      proxy_name: proxyName,
      scope_rules: scopedRules,
    },
  }
}
