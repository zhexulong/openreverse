import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { validateProxyIngressStatus } from '../../orchestration/runtime/proxy-ingress-prerequisite-contract.mjs'

export const proxyIngressStatusArtifactPath = 'checkpoints/proxy-ingress-status.json'

function getProxyIngressStatusPath({ artifactsRoot, sessionId }) {
  return path.join(artifactsRoot, sessionId, proxyIngressStatusArtifactPath)
}

export async function writeProxyIngressStatusState({ artifactsRoot, sessionId, state }) {
  const normalized = validateProxyIngressStatus(state)
  const filePath = getProxyIngressStatusPath({ artifactsRoot, sessionId })
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  return filePath
}

export async function readProxyIngressStatusState({ artifactsRoot, sessionId }) {
  const filePath = getProxyIngressStatusPath({ artifactsRoot, sessionId })
  if (!existsSync(filePath)) {
    return null
  }
  const raw = JSON.parse(await readFile(filePath, 'utf8'))
  return validateProxyIngressStatus(raw)
}
