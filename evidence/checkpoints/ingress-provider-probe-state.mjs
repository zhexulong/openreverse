import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { validateIngressProviderProbe } from '../../orchestration/runtime/network-ingress-contract.mjs'

export const ingressProviderProbeArtifactPath = 'checkpoints/ingress-provider-probe.json'

function getIngressProviderProbePath({ artifactsRoot, sessionId }) {
  return path.join(artifactsRoot, sessionId, ingressProviderProbeArtifactPath)
}

export async function writeIngressProviderProbeState({ artifactsRoot, sessionId, state }) {
  const normalized = validateIngressProviderProbe(state)
  const filePath = getIngressProviderProbePath({ artifactsRoot, sessionId })
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  return filePath
}

export async function readIngressProviderProbeState({ artifactsRoot, sessionId }) {
  const filePath = getIngressProviderProbePath({ artifactsRoot, sessionId })
  if (!existsSync(filePath)) {
    return null
  }
  const raw = JSON.parse(await readFile(filePath, 'utf8'))
  return validateIngressProviderProbe(raw)
}
