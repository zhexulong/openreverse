export function mergeMcpConfig(existingConfig = {}, serverName, serverEntry) {
  return {
    ...existingConfig,
    mcpServers: {
      ...(existingConfig.mcpServers ?? {}),
      [serverName]: serverEntry,
    },
  }
}

export function mergeMcpServers(existingConfig = {}, serverEntries = {}) {
  return {
    ...existingConfig,
    mcpServers: {
      ...(existingConfig.mcpServers ?? {}),
      ...serverEntries,
    },
  }
}

export function mergeContextServers(existingConfig = {}, serverEntries = {}) {
  return {
    ...existingConfig,
    context_servers: {
      ...(existingConfig.context_servers ?? {}),
      ...serverEntries,
    },
  }
}

const managedCodexServerHeaders = new Set([
  'mcp_servers.openreverse',
  'mcp_servers.openreverse_uia',
  'mcp_servers.openreverse_cua',
  'mcp_servers.openreverse_network',
  'mcp_servers.openreverse.env',
  'mcp_servers.openreverse_cua.env',
])

const managedCodexServerPrefixes = [
  'mcp_servers.openreverse',
  'mcp_servers.openreverse_uia',
  'mcp_servers.openreverse_cua',
  'mcp_servers.openreverse_network',
]

function splitTomlIntoBlocks(existingToml = '') {
  const lines = String(existingToml).split('\n')
  const preambleLines = []
  const blocks = []
  let currentHeader = null
  let currentLines = []

  const flushCurrent = () => {
    if (currentHeader === null) {
      preambleLines.push(...currentLines)
    } else {
      blocks.push({
        header: currentHeader,
        text: currentLines.join('\n'),
      })
    }
    currentLines = []
  }

  for (const line of lines) {
    const match = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(line)
    if (match) {
      flushCurrent()
      currentHeader = match[1].trim()
    }

    currentLines.push(line)
  }

  flushCurrent()

  return {
    preamble: preambleLines.join('\n'),
    blocks,
  }
}

function joinTomlSegments(segments = []) {
  return segments
    .map((segment) => String(segment ?? '').trim())
    .filter(Boolean)
    .join('\n\n')
    .replace(/\s+$/, '') + '\n'
}

function isManagedCodexNamespace(header = '') {
  return managedCodexServerPrefixes.some((prefix) => header === prefix || header.startsWith(`${prefix}.`))
}

export function mergeCodexConfigToml(existingToml = '', managedServerToml = '', options = {}) {
  const { preamble, blocks } = splitTomlIntoBlocks(existingToml)
  const filteredBlocks = blocks.filter((block) => !managedCodexServerHeaders.has(block.header))
  const hasSkillsBlock = filteredBlocks.some((block) => block.header === 'skills')
  const firstManagedNestedIndex = filteredBlocks.findIndex((block) => (
    isManagedCodexNamespace(block.header) && !managedCodexServerHeaders.has(block.header)
  ))
  const skillsIndex = filteredBlocks.findIndex((block) => block.header === 'skills')
  const projectIndex = filteredBlocks.findIndex((block) => block.header === 'project')

  const generatedBlocks = []
  if (!hasSkillsBlock) {
    generatedBlocks.push(`[skills]\npath = "${String(options.skillsPath ?? '.agents/skills').replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`)
  }
  generatedBlocks.push(String(managedServerToml).trim())

  const insertionIndex = firstManagedNestedIndex >= 0
    ? firstManagedNestedIndex
    : skillsIndex >= 0
      ? skillsIndex + 1
      : projectIndex >= 0
        ? projectIndex + 1
        : 0

  const before = filteredBlocks.slice(0, insertionIndex).map((block) => block.text)
  const after = filteredBlocks.slice(insertionIndex).map((block) => block.text)

  return joinTomlSegments([
    preamble,
    ...before,
    ...generatedBlocks,
    ...after,
  ])
}
