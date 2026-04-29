import { readFile } from 'node:fs/promises'
import path from 'node:path'

import {
  currentSessionPacketArtifactPath,
  currentTurnPacketArtifactPath,
  validateCurrentSessionPacket,
  validateCurrentTurnPacket,
} from '../../orchestration/runtime/packet-contracts.mjs'

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'))
}

export async function readCurrentSessionPacket({ artifactsRoot, sessionId }) {
  const root = path.resolve(artifactsRoot, sessionId)
  const sessionPacketFilePath = path.join(root, currentSessionPacketArtifactPath)
  return {
    sessionPacket: validateCurrentSessionPacket(await readJson(sessionPacketFilePath)),
    sessionPacketFilePath,
  }
}

export async function readCurrentTurnPacket({ artifactsRoot, sessionId }) {
  const root = path.resolve(artifactsRoot, sessionId)
  const turnPacketFilePath = path.join(root, currentTurnPacketArtifactPath)
  return {
    turnPacket: validateCurrentTurnPacket(await readJson(turnPacketFilePath)),
    turnPacketFilePath,
  }
}

function createPacketEpochMismatchError({
  sessionId,
  sessionPacketRef,
  turnPacketRef,
  sessionPacketEpoch,
  turnPacketEpoch,
}) {
  const error = new Error(
    `Packet pair epoch mismatch for session ${sessionId}: ${sessionPacketEpoch} !== ${turnPacketEpoch}`,
  )
  error.code = 'packet_epoch_mismatch'
  error.sessionId = sessionId
  error.sessionPacketRef = sessionPacketRef
  error.turnPacketRef = turnPacketRef
  error.sessionPacketEpoch = sessionPacketEpoch
  error.turnPacketEpoch = turnPacketEpoch
  return error
}

export async function readCurrentPacketPair({ artifactsRoot, sessionId }) {
  const {
    sessionPacket,
    sessionPacketFilePath,
  } = await readCurrentSessionPacket({ artifactsRoot, sessionId })
  const {
    turnPacket,
    turnPacketFilePath,
  } = await readCurrentTurnPacket({ artifactsRoot, sessionId })

  if (sessionPacket.packet_epoch !== turnPacket.packet_epoch) {
    throw createPacketEpochMismatchError({
      sessionId,
      sessionPacketRef: currentSessionPacketArtifactPath,
      turnPacketRef: currentTurnPacketArtifactPath,
      sessionPacketEpoch: sessionPacket.packet_epoch,
      turnPacketEpoch: turnPacket.packet_epoch,
    })
  }

  return {
    sessionPacket,
    turnPacket,
    sessionPacketFilePath,
    turnPacketFilePath,
  }
}
