import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'

const proxyGroupSummarySchema = z.object({
  type: z.string(),
  now: z.string().nullable(),
  all: z.array(z.string()),
}).strict()

const boundedOverlayGraphSnapshotSchema = z.object({
  status: z.literal('captured'),
  probe_kind: z.literal('bounded_overlay_graph_snapshot'),
  source: z.literal('provider_read_path'),
  proxy_graph_summary: z.object({
    groups: z.record(z.string(), proxyGroupSummarySchema),
    group_count: z.number().int().nonnegative(),
  }).strict(),
}).strict()

export const boundedOverlayGraphSnapshotArtifactPath = 'checkpoints/bounded-overlay-graph-snapshot.json'

function getBoundedOverlayGraphSnapshotPath({ artifactsRoot, sessionId }) {
  return path.join(artifactsRoot, sessionId, boundedOverlayGraphSnapshotArtifactPath)
}

export function validateBoundedOverlayGraphSnapshotState(value) {
  return boundedOverlayGraphSnapshotSchema.parse(value)
}

export async function writeBoundedOverlayGraphSnapshotState({ artifactsRoot, sessionId, state }) {
  const normalized = validateBoundedOverlayGraphSnapshotState(state)
  const filePath = getBoundedOverlayGraphSnapshotPath({ artifactsRoot, sessionId })
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  return filePath
}

export async function readBoundedOverlayGraphSnapshotState({ artifactsRoot, sessionId }) {
  const filePath = getBoundedOverlayGraphSnapshotPath({ artifactsRoot, sessionId })
  if (!existsSync(filePath)) {
    return null
  }
  const raw = JSON.parse(await readFile(filePath, 'utf8'))
  return validateBoundedOverlayGraphSnapshotState(raw)
}
