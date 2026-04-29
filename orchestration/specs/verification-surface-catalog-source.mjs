import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { validateVerificationSurfaceCatalog } from '../../evidence/ledgers/ledger-contracts.mjs'

function splitFirstColon(text, filePath) {
  const index = text.indexOf(':')
  if (index === -1) {
    throw new Error(`Invalid frontmatter line in ${filePath}: ${text}`)
  }

  return {
    key: text.slice(0, index).trim(),
    rest: text.slice(index + 1).trim(),
  }
}

function normalizeScalar(value) {
  if (typeof value !== 'string') {
    return value
  }

  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function tokenizeFrontmatter(frontmatterText) {
  return frontmatterText
    .split(/\r?\n/)
    .map((line) => line.replace(/\t/g, '  '))
    .filter((line) => line.trim().length > 0)
    .map((line) => ({
      indent: line.match(/^ */)?.[0].length ?? 0,
      text: line.trimEnd().trimStart(),
    }))
}

function parseNode(lines, index, indent, filePath) {
  if (index >= lines.length) {
    return [null, index]
  }
  if (lines[index].indent !== indent) {
    throw new Error(`Unexpected indentation in ${filePath} at "${lines[index].text}"`)
  }
  if (lines[index].text.startsWith('- ')) {
    return parseArray(lines, index, indent, filePath)
  }
  return parseObject(lines, index, indent, filePath)
}

function parseObject(lines, index, indent, filePath) {
  const value = {}
  let cursor = index

  while (cursor < lines.length) {
    const line = lines[cursor]
    if (line.indent < indent) break
    if (line.indent > indent) {
      throw new Error(`Unexpected indentation in ${filePath} at "${line.text}"`)
    }
    if (line.text.startsWith('- ')) break

    const { key, rest } = splitFirstColon(line.text, filePath)
    cursor += 1

    if (rest.length > 0) {
      value[key] = normalizeScalar(rest)
      continue
    }

    if (cursor >= lines.length || lines[cursor].indent <= indent) {
      value[key] = ''
      continue
    }

    const [nestedValue, nextCursor] = parseNode(lines, cursor, lines[cursor].indent, filePath)
    value[key] = nestedValue
    cursor = nextCursor
  }

  return [value, cursor]
}

function parseArray(lines, index, indent, filePath) {
  const value = []
  let cursor = index

  while (cursor < lines.length) {
    const line = lines[cursor]
    if (line.indent < indent) break
    if (line.indent > indent) {
      throw new Error(`Unexpected indentation in ${filePath} at "${line.text}"`)
    }
    if (!line.text.startsWith('- ')) break

    const content = line.text.slice(2).trim()
    cursor += 1

    if (content.length === 0) {
      if (cursor >= lines.length || lines[cursor].indent <= indent) {
        value.push('')
        continue
      }
      const [nestedValue, nextCursor] = parseNode(lines, cursor, lines[cursor].indent, filePath)
      value.push(nestedValue)
      cursor = nextCursor
      continue
    }

    if (!content.includes(':')) {
      value.push(normalizeScalar(content))
      continue
    }

    const item = {}
    const { key, rest } = splitFirstColon(content, filePath)
    if (rest.length > 0) {
      item[key] = normalizeScalar(rest)
    } else if (cursor >= lines.length || lines[cursor].indent <= indent) {
      item[key] = ''
    } else {
      const [nestedValue, nextCursor] = parseNode(lines, cursor, lines[cursor].indent, filePath)
      item[key] = nestedValue
      cursor = nextCursor
    }

    while (cursor < lines.length && lines[cursor].indent > indent) {
      const childLine = lines[cursor]
      const childIndent = indent + 2
      if (childLine.indent !== childIndent || childLine.text.startsWith('- ')) {
        throw new Error(`Invalid nested object shape in ${filePath} at "${childLine.text}"`)
      }

      const { key: childKey, rest: childRest } = splitFirstColon(childLine.text, filePath)
      cursor += 1

      if (childRest.length > 0) {
        item[childKey] = normalizeScalar(childRest)
        continue
      }

      if (cursor >= lines.length || lines[cursor].indent <= childIndent) {
        item[childKey] = ''
        continue
      }

      const [nestedValue, nextCursor] = parseNode(lines, cursor, lines[cursor].indent, filePath)
      item[childKey] = nestedValue
      cursor = nextCursor
    }

    value.push(item)
  }

  return [value, cursor]
}

export function parseSpecFrontmatter(content, filePath = '<inline>') {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!match) {
    throw new Error(`Missing frontmatter block in ${filePath}`)
  }

  const lines = tokenizeFrontmatter(match[1])
  if (lines.length === 0) {
    return {}
  }

  const [parsed, nextIndex] = parseObject(lines, 0, lines[0].indent, filePath)
  if (nextIndex !== lines.length) {
    throw new Error(`Unexpected trailing frontmatter tokens in ${filePath}`)
  }
  return parsed
}

async function listMarkdownFiles(directoryPath) {
  let entries
  try {
    entries = await readdir(directoryPath, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return []
    }
    throw error
  }
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => path.join(directoryPath, entry.name))
    .sort()
}

async function loadFrontmatterFile(filePath) {
  const content = await readFile(filePath, 'utf8')
  return {
    filePath,
    frontmatter: parseSpecFrontmatter(content, filePath),
    content,
  }
}

function expectString(value, fieldName, filePath) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Expected ${fieldName} to be a non-empty string in ${filePath}`)
  }
  return value.trim()
}

function expectStringArray(value, fieldName, filePath) {
  if (!Array.isArray(value) || value.length === 0 || value.some((entry) => typeof entry !== 'string' || entry.trim().length === 0)) {
    throw new Error(`Expected ${fieldName} to be a non-empty string array in ${filePath}`)
  }
  return value.map((entry) => entry.trim())
}

function expectObjectArray(value, fieldName, filePath) {
  if (!Array.isArray(value) || value.length === 0 || value.some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry))) {
    throw new Error(`Expected ${fieldName} to be a non-empty object array in ${filePath}`)
  }
  return value
}

function assertUnique(map, id, filePath, label) {
  if (map.has(id)) {
    throw new Error(`Duplicate ${label} "${id}" in ${filePath}`)
  }
}

export async function loadVerificationClaimSpecs({ specsRoot }) {
  const files = await listMarkdownFiles(path.join(specsRoot, 'claims'))
  const claims = new Map()

  for (const filePath of files) {
    const { frontmatter } = await loadFrontmatterFile(filePath)
    const claim = {
      claim_id: expectString(frontmatter.claim_id, 'claim_id', filePath),
      capability_id: expectString(frontmatter.capability_id, 'capability_id', filePath),
      verification_level: expectString(frontmatter.verification_level, 'verification_level', filePath),
      risk_level: expectString(frontmatter.risk_level, 'risk_level', filePath),
      version: expectString(frontmatter.version, 'version', filePath),
      file_path: filePath,
    }
    assertUnique(claims, claim.claim_id, filePath, 'claim_id')
    claims.set(claim.claim_id, claim)
  }

  return claims
}

export async function loadVerificationProbeSpecs({ specsRoot }) {
  const files = await listMarkdownFiles(path.join(specsRoot, 'probes'))
  const probes = new Map()

  for (const filePath of files) {
    const { frontmatter } = await loadFrontmatterFile(filePath)
    const probe = {
      probe_id: expectString(frontmatter.probe_id, 'probe_id', filePath),
      supported_lanes: expectStringArray(frontmatter.supported_lanes, 'supported_lanes', filePath),
      produced_evidence_shapes: expectStringArray(frontmatter.produced_evidence_shapes, 'produced_evidence_shapes', filePath),
      default_artifact_kinds: expectStringArray(frontmatter.default_artifact_kinds, 'default_artifact_kinds', filePath),
      version: expectString(frontmatter.version, 'version', filePath),
      file_path: filePath,
    }
    assertUnique(probes, probe.probe_id, filePath, 'probe_id')
    probes.set(probe.probe_id, probe)
  }

  return probes
}

export async function loadVerificationPackSpecs({ specsRoot }) {
  const files = await listMarkdownFiles(path.join(specsRoot, 'packs'))
  const packs = new Map()

  for (const filePath of files) {
    const { frontmatter } = await loadFrontmatterFile(filePath)
    const claimBindings = expectObjectArray(frontmatter.claim_bindings, 'claim_bindings', filePath).map((entry) => ({
      claim_id: expectString(entry.claim_id, 'claim_bindings[].claim_id', filePath),
      required_evidence_shape: expectString(entry.required_evidence_shape, 'claim_bindings[].required_evidence_shape', filePath),
      required_lanes: expectStringArray(entry.required_lanes, 'claim_bindings[].required_lanes', filePath),
      default_applicability: expectString(entry.default_applicability, 'claim_bindings[].default_applicability', filePath),
      required_probe_ids: expectStringArray(entry.required_probe_ids, 'claim_bindings[].required_probe_ids', filePath),
    }))

    const pack = {
      pack_id: expectString(frontmatter.pack_id, 'pack_id', filePath),
      target_class: expectString(frontmatter.target_class, 'target_class', filePath),
      target_process_names: expectStringArray(frontmatter.target_process_names, 'target_process_names', filePath),
      default_sandbox_root: typeof frontmatter.default_sandbox_root === 'string' && frontmatter.default_sandbox_root.trim().length > 0
        ? frontmatter.default_sandbox_root.trim()
        : null,
      workflow_family: expectString(frontmatter.workflow_family, 'workflow_family', filePath),
      probe_ids: expectStringArray(frontmatter.probe_ids, 'probe_ids', filePath),
      claim_bindings: claimBindings,
      version: expectString(frontmatter.version, 'version', filePath),
      file_path: filePath,
    }
    assertUnique(packs, pack.pack_id, filePath, 'pack_id')
    packs.set(pack.pack_id, pack)
  }

  return packs
}

export async function loadVerificationSurfaceSource({ specsRoot }) {
  const [claims, probes, packs] = await Promise.all([
    loadVerificationClaimSpecs({ specsRoot }),
    loadVerificationProbeSpecs({ specsRoot }),
    loadVerificationPackSpecs({ specsRoot }),
  ])

  return { claims, probes, packs }
}

function validateBinding({
  binding,
  pack,
  claims,
  probes,
}) {
  const claim = claims.get(binding.claim_id)
  if (!claim) {
    throw new Error(`Pack "${pack.pack_id}" references missing claim spec "${binding.claim_id}"`)
  }

  const resolvedProbes = binding.required_probe_ids.map((probeId) => {
    if (!pack.probe_ids.includes(probeId)) {
      throw new Error(`Pack "${pack.pack_id}" binding "${binding.claim_id}" references probe "${probeId}" outside pack.probe_ids`)
    }
    const probe = probes.get(probeId)
    if (!probe) {
      throw new Error(`Pack "${pack.pack_id}" binding "${binding.claim_id}" references missing probe spec "${probeId}"`)
    }
    return probe
  })

  if (binding.required_probe_ids.length === 0) {
    throw new Error(`Pack "${pack.pack_id}" binding "${binding.claim_id}" must declare at least one required_probe_id`)
  }

  const supportedLanes = new Set(resolvedProbes.flatMap((probe) => probe.supported_lanes))
  for (const lane of binding.required_lanes) {
    if (!supportedLanes.has(lane)) {
      throw new Error(`Pack "${pack.pack_id}" binding "${binding.claim_id}" declares unsupported lane "${lane}"`)
    }
  }

  const producedEvidenceShapes = new Set(resolvedProbes.flatMap((probe) => probe.produced_evidence_shapes))
  if (!producedEvidenceShapes.has(binding.required_evidence_shape)) {
    throw new Error(
      `Pack "${pack.pack_id}" binding "${binding.claim_id}" declares required_evidence_shape "${binding.required_evidence_shape}" that is absent from referenced probes`,
    )
  }

  return claim
}

export async function compileVerificationSurfaceCatalog({ specsRoot, packId }) {
  const { claims, probes, packs } = await loadVerificationSurfaceSource({ specsRoot })
  const pack = packs.get(packId)
  if (!pack) {
    throw new Error(`Unknown verification surface pack: ${packId}`)
  }

  const entries = pack.claim_bindings.map((binding) => {
    const claim = validateBinding({ binding, pack, claims, probes })
    return {
      claim_id: binding.claim_id,
      capability_id: claim.capability_id,
      required_evidence_shape: binding.required_evidence_shape,
      required_lanes: [...binding.required_lanes],
      verification_level: claim.verification_level,
      risk_level: claim.risk_level,
      default_applicability: binding.default_applicability,
    }
  })

  return validateVerificationSurfaceCatalog({
    catalog_id: `pack:${pack.pack_id}@${pack.version}`,
    target_class: pack.target_class,
    entries,
  })
}

export async function compileAllVerificationSurfaceCatalogs({ specsRoot }) {
  const { packs } = await loadVerificationSurfaceSource({ specsRoot })
  const packIds = [...packs.keys()].sort()
  return Promise.all(packIds.map((packId) => compileVerificationSurfaceCatalog({ specsRoot, packId })))
}

export async function writeVerificationSurfaceCatalog({ specsRoot, packId, outputPath }) {
  const catalog = await compileVerificationSurfaceCatalog({ specsRoot, packId })
  await mkdir(path.dirname(outputPath), { recursive: true })
  await writeFile(outputPath, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8')
  return catalog
}
