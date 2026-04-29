import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { validateNetworkIngress } from '../../orchestration/runtime/network-ingress-contract.mjs'

export const networkIngressStateArtifactPath = 'checkpoints/network-ingress-state.json'

function getNetworkIngressStatePath({ artifactsRoot, sessionId }) {
  return path.join(artifactsRoot, sessionId, networkIngressStateArtifactPath)
}

export async function writeNetworkIngressState({ artifactsRoot, sessionId, state }) {
  const normalized = validateNetworkIngress(state)
  const filePath = getNetworkIngressStatePath({ artifactsRoot, sessionId })
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  return filePath
}

export async function readNetworkIngressState({ artifactsRoot, sessionId }) {
  const filePath = getNetworkIngressStatePath({ artifactsRoot, sessionId })
  if (!existsSync(filePath)) {
    return null
  }
  const raw = JSON.parse(await readFile(filePath, 'utf8'))
  return validateNetworkIngress(raw)
}
