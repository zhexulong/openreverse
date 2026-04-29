import crypto from 'node:crypto'

const VOLATILE_KEYS = new Set([
  'runtime_id',
  'bounds',
  'bounding_rect',
  'x',
  'y',
  'left',
  'top',
  'right',
  'bottom',
  'timestamp',
  'observed_at',
  'last_seen_at',
  'first_seen_at',
])

function hashValue(value) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function normalizeScalar(value) {
  if (typeof value === 'string') {
    return value.trim()
  }
  return value
}

function canonicalizeNode(node) {
  if (Array.isArray(node)) {
    return node.map((entry) => canonicalizeNode(entry))
  }
  if (!node || typeof node !== 'object') {
    return normalizeScalar(node)
  }

  const result = {}
  for (const key of Object.keys(node).sort()) {
    if (VOLATILE_KEYS.has(key)) {
      continue
    }
    result[key] = canonicalizeNode(node[key])
  }
  return result
}

function computeStructuralHash(snapshot) {
  if (!snapshot.has_uia) {
    return null
  }

  const canonical = canonicalizeNode(snapshot.uia_snapshot.nodes)
  return hashValue(JSON.stringify(canonical))
}

function computeVisualHash(snapshot) {
  const viewport = snapshot.visual_summary.viewport ?? {}
  const payload = {
    fingerprint: snapshot.visual_summary.fingerprint ?? snapshot.visual_summary.screenshot_ref ?? 'unknown-frame',
    viewport_signature: `${viewport.width ?? 0}x${viewport.height ?? 0}`,
  }
  return hashValue(JSON.stringify(payload))
}

export function computeStateHashes(snapshot) {
  const structuralHash = computeStructuralHash(snapshot)
  const visualHash = computeVisualHash(snapshot)
  const modality = snapshot.has_uia ? 'uia' : 'visual'

  return {
    modality,
    state_hash: structuralHash ?? visualHash,
    structural_hash: structuralHash,
    visual_hash: visualHash,
    viewport_signature: snapshot.visual_summary.viewport
      ? `${snapshot.visual_summary.viewport.width ?? 0}x${snapshot.visual_summary.viewport.height ?? 0}`
      : '0x0',
    change_confidence: snapshot.visual_summary.change_confidence ?? (snapshot.has_uia ? 1 : 0.5),
  }
}
