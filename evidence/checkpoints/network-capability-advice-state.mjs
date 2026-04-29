import path from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

import {
  buildNetworkCapabilityAdviceId,
  validateNetworkCapabilityAdvice,
} from '../../orchestration/runtime/network-capability-advice-contract.mjs'

function getAdviceDir(artifactsRoot) {
  return path.join(artifactsRoot, 'capabilities', 'network-advice')
}

function getAdvicePath(artifactsRoot, targetClass, endpointClass) {
  return path.join(getAdviceDir(artifactsRoot), `${buildNetworkCapabilityAdviceId(targetClass, endpointClass)}.json`)
}

export async function persistNetworkCapabilityAdvice({ artifactsRoot, advice }) {
  const normalized = validateNetworkCapabilityAdvice(advice)
  await mkdir(getAdviceDir(artifactsRoot), { recursive: true })
  const filePath = getAdvicePath(artifactsRoot, normalized.target_class, normalized.endpoint_class)
  await writeFile(filePath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  return { filePath, advice: normalized }
}

export async function readNetworkCapabilityAdvice({ artifactsRoot, targetClass, endpointClass }) {
  const filePath = getAdvicePath(artifactsRoot, targetClass, endpointClass)
  const parsed = JSON.parse(await readFile(filePath, 'utf8'))
  return validateNetworkCapabilityAdvice(parsed)
}
