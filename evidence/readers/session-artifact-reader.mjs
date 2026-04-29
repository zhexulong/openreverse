import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import {
  validateBoundedOverlayGraphSnapshotState,
} from '../checkpoints/bounded-overlay-graph-snapshot-state.mjs'
import {
  normalizeFlowDetail,
  normalizeFlowSummaryEntry,
  normalizeFlowSummaryView,
} from '../../mcp/providers/network-flow-normalization.mjs'
import {
  validateIngressProviderProbe,
  validateNetworkIngress,
} from '../../orchestration/runtime/network-ingress-contract.mjs'
import { validateProxyIngressStatus } from '../../orchestration/runtime/proxy-ingress-prerequisite-contract.mjs'
import {
  validateCampaignDesignHypotheses,
  validateCampaignSynthesisOutput,
  validateCampaignStateModel,
  validateCampaignWorkflowModel,
  validateCurrentCoverageView,
  validateCurrentDiscoveryFindingsView,
  validateCurrentGraphDeltaView,
  validateCurrentVerificationView,
  validateReverseEngineeringSummary,
  validateTargetDesignHypotheses,
  validateTargetWorkflowModel,
} from '../ledgers/ledger-contracts.mjs'
import { readTargetKnowledgeArtifacts, readTargetKnowledgeSummary } from './target-knowledge-reader.mjs'
import {
  readCurrentPacketPair,
  readCurrentSessionPacket,
} from './current-packet-pair-reader.mjs'
import {
  validateCurrentSessionPacket,
  validateCurrentTurnPacket,
} from '../../orchestration/runtime/packet-contracts.mjs'
import {
  validateCurrentPhase,
  validateCurrentRuntimeObservation,
  validateCurrentTurnContext,
  validateTurnExecution,
  validateTurnFindings,
  validateTurnIndex,
  validateTurnManifest,
  validateTurnObservation,
  validateTurnOutcome,
  validateTurnPreHook,
  validateTurnProposal,
  validateTurnRefusal,
  validateTurnTransition,
  validateTurnVerification,
} from '../../orchestration/runtime/turn-artifact-contracts.mjs'
import {
  validateDiscoveryFrontierView,
  validateSessionDiscoveryModel,
  validateContradictionSet,
  validateDiscoverySessionSummary,
  validateDiscoveryStateRegistryView,
  validateDiscoveryTransitionsView,
  validateHypothesisSet,
  validateOpenQuestionSet,
  validateProtocolClusters,
  validateReadBeforeActSnapshot,
  validateStateFamilies,
  validateTransitionMotifs,
  validateWorkflowSkeleton,
} from '../../orchestration/runtime/target-agnostic-discovery-contracts.mjs'

async function readMaybeJson(filePath) {
  const raw = await readFile(filePath, 'utf8')
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

async function readValidatedJson(filePath, validate) {
  return validate(await readMaybeJson(filePath))
}

const campaignArtifactDefinitions = {
  output: {
    relativePath: ['campaign-synthesis-output.json'],
    validate: validateCampaignSynthesisOutput,
  },
  summary: {
    relativePath: ['reverse-engineering-summary.json'],
    validate: validateReverseEngineeringSummary,
  },
  'workflow-model': {
    relativePath: ['campaign-workflow-model.json'],
    validate: validateCampaignWorkflowModel,
  },
  'state-model': {
    relativePath: ['campaign-state-model.json'],
    validate: validateCampaignStateModel,
  },
  'design-hypotheses': {
    relativePath: ['campaign-design-hypotheses.json'],
    validate: validateCampaignDesignHypotheses,
  },
}

function resolveArtifactPath(input) {
  const root = path.resolve(input.artifactsRoot, input.sessionId)
  const kind = input.kind

  if (kind === 'bundle') return path.join(root, 'final', 'bundle.json')
  if (kind === 'session-manifest') return path.join(root, 'final', 'session-manifest.json')
  if (kind === 'disposition') return path.join(root, 'final', 'disposition.json')
  if (kind === 'summary') return path.join(root, 'final', 'summary.md')
  if (kind === 'checkpoint-route-gaps') return path.join(root, 'checkpoints', 'route-gaps.json')
  if (kind === 'checkpoint-route-diagnostics') {
    const compatibilityPath = path.join(root, 'checkpoints', 'diagnostics.json')
    const legacyPath = path.join(root, 'checkpoints', 'route-diagnostics.json')
    return existsSync(compatibilityPath) ? compatibilityPath : legacyPath
  }
  if (kind === 'session-state') return path.join(root, 'runtime', 'session-state.json')
  if (kind === 'run-contract') return path.join(root, 'checkpoints', 'run-contract.json')
  if (kind === 'pack-contract-snapshot') return path.join(root, 'checkpoints', 'pack-contract.snapshot.json')
  if (kind === 'verification-surface-catalog-snapshot') return path.join(root, 'checkpoints', 'verification-surface-catalog.snapshot.json')
  if (kind === 'workflow-family-contract-snapshot') return path.join(root, 'checkpoints', 'workflow-family-contract.snapshot.json')
  if (kind === 'knowledge-snapshot') return path.join(root, 'checkpoints', 'knowledge-snapshot.json')
  if (kind === 'preflight') return path.join(root, 'checkpoints', 'preflight.json')
  if (kind === 'prehook-decisions') return path.join(root, 'checkpoints', 'prehook-decisions.json')
  if (kind === 'secret-ingress') return path.join(root, 'checkpoints', 'secret-ingress.json')
  if (kind === 'state-registry') return path.join(root, 'checkpoints', 'state-registry.json')
  if (kind === 'transition-ledger') return path.join(root, 'checkpoints', 'transition-ledger.json')
  if (kind === 'verification-ledger') return path.join(root, 'checkpoints', 'verification-ledger.json')
  if (kind === 'discovery-finding-ledger') return path.join(root, 'checkpoints', 'discovery-finding-ledger.json')
  if (kind === 'capability-coverage') return path.join(root, 'checkpoints', 'capability-coverage.json')
  if (kind === 'session-discovery-model') return path.join(root, 'checkpoints', 'session-discovery-model.json')
  if (kind === 'current-runtime-observation') return path.join(root, 'checkpoints', 'current-runtime-observation.json')
  if (kind === 'current-phase') return path.join(root, 'checkpoints', 'current-phase.json')
  if (kind === 'current-turn-context') return path.join(root, 'checkpoints', 'current-turn-context.json')
  if (kind === 'current-turn-packet') return path.join(root, 'checkpoints', 'current-turn-packet.json')
  if (kind === 'current-session-packet') return path.join(root, 'checkpoints', 'current-session-packet.json')
  if (kind === 'current-graph-delta-view') return path.join(root, 'checkpoints', 'current-graph-delta-view.json')
  if (kind === 'read-before-act-snapshot') return path.join(root, 'checkpoints', 'read-before-act-snapshot.json')
  if (kind === 'proxy-ingress-status') return path.join(root, 'checkpoints', 'proxy-ingress-status.json')
  if (kind === 'network-ingress-state') return path.join(root, 'checkpoints', 'network-ingress-state.json')
  if (kind === 'ingress-provider-probe') return path.join(root, 'checkpoints', 'ingress-provider-probe.json')
  if (kind === 'bounded-overlay-graph-snapshot') return path.join(root, 'checkpoints', 'bounded-overlay-graph-snapshot.json')
  if (kind === 'current-verification-view') return path.join(root, 'checkpoints', 'current-verification-view.json')
  if (kind === 'current-discovery-findings-view') return path.join(root, 'checkpoints', 'current-discovery-findings-view.json')
  if (kind === 'current-coverage-view') return path.join(root, 'checkpoints', 'current-coverage-view.json')
  if (kind === 'hypothesis-set') return path.join(root, 'checkpoints', 'hypothesis-set.json')
  if (kind === 'contradiction-set') return path.join(root, 'checkpoints', 'contradiction-set.json')
  if (kind === 'open-question-set') return path.join(root, 'checkpoints', 'open-question-set.json')
  if (kind === 'state-families') return path.join(root, 'checkpoints', 'state-families.json')
  if (kind === 'transition-motifs') return path.join(root, 'checkpoints', 'transition-motifs.json')
  if (kind === 'workflow-skeleton') return path.join(root, 'checkpoints', 'workflow-skeleton.json')
  if (kind === 'protocol-clusters') return path.join(root, 'checkpoints', 'protocol-clusters.json')
  if (kind === 'checkpoint-discovery-summary') return path.join(root, 'checkpoints', 'discovery-summary.json')
  if (kind === 'checkpoint-discovery-registry') return path.join(root, 'checkpoints', 'discovery-state-registry.json')
  if (kind === 'checkpoint-discovery-frontier') return path.join(root, 'checkpoints', 'discovery-frontier.json')
  if (kind === 'checkpoint-discovery-transitions') return path.join(root, 'checkpoints', 'discovery-transitions.json')
  if (kind === 'turn-index') return path.join(root, 'turns', 'index.json')
  if (kind === 'turn-manifest') return path.join(root, 'turns', input.turnId, 'manifest.json')
  if (kind === 'turn-observation') return path.join(root, 'turns', input.turnId, 'observation.json')
  if (kind === 'turn-proposal') return path.join(root, 'turns', input.turnId, 'proposal.json')
  if (kind === 'turn-prehook') return path.join(root, 'turns', input.turnId, 'prehook.json')
  if (kind === 'turn-execution') return path.join(root, 'turns', input.turnId, 'execution.json')
  if (kind === 'turn-refusal') return path.join(root, 'turns', input.turnId, 'refusal.json')
  if (kind === 'turn-verification') return path.join(root, 'turns', input.turnId, 'verification.json')
  if (kind === 'turn-findings') return path.join(root, 'turns', input.turnId, 'findings.json')
  if (kind === 'turn-transition') return path.join(root, 'turns', input.turnId, 'transition.json')
  if (kind === 'turn-outcome') return path.join(root, 'turns', input.turnId, 'outcome.json')
  if (kind === 'reconciliation-summary') return path.join(root, 'final', 'reconciliation-summary.json')
  if (kind === 'reconciliation-status') return path.join(root, 'checkpoints', 'reconciliation-status.json')
  if (kind === 'cua-report') return path.join(root, 'evidence', 'cua', 'reports', `${input.runId}.json`)
  if (kind === 'cua-snapshot') return path.join(root, 'evidence', 'cua', 'snapshots', `${input.snapshotId}.json`)
  if (kind === 'cua-replay') return path.join(root, 'evidence', 'cua', 'replay', `${input.runId}.json`)
  if (kind === 'cua-verifier') return path.join(root, 'evidence', 'cua', 'verifier', `${input.runId}.json`)
  if (kind === 'network-report') return path.join(root, 'evidence', 'network', input.captureId, 'report.json')
  if (kind === 'network-summary') return path.join(root, 'evidence', 'network', input.captureId, 'summary.json')
  if (kind === 'network-requests') return path.join(root, 'evidence', 'network', input.captureId, 'requests.index.json')
  if (kind === 'network-request') return path.join(root, 'evidence', 'network', input.captureId, `request-${input.requestId}.json`)
  if (kind === 'network-har') return path.join(root, 'evidence', 'network', input.captureId, 'capture.har')
  if (kind === 'network-flow-report') return path.join(root, 'evidence', 'network', input.captureId, 'flow-report.json')
  if (kind === 'network-flow-summary') return path.join(root, 'evidence', 'network', input.captureId, 'flow-summary.json')
  if (kind === 'network-flows') return path.join(root, 'evidence', 'network', input.captureId, 'flows.index.json')
  if (kind === 'network-flow') return path.join(root, 'evidence', 'network', input.captureId, `flow-${input.flowId}.json`)

  throw new Error(`Unknown session artifact kind: ${kind}`)
}

function normalizeArtifactContents(kind, contents) {
  if (kind === 'turn-index') return validateTurnIndex(contents)
  if (kind === 'turn-manifest') return validateTurnManifest(contents)
  if (kind === 'turn-observation') return validateTurnObservation(contents)
  if (kind === 'turn-proposal') return validateTurnProposal(contents)
  if (kind === 'turn-prehook') return validateTurnPreHook(contents)
  if (kind === 'turn-execution') return validateTurnExecution(contents)
  if (kind === 'turn-refusal') return validateTurnRefusal(contents)
  if (kind === 'turn-verification') return validateTurnVerification(contents)
  if (kind === 'turn-findings') return validateTurnFindings(contents)
  if (kind === 'turn-transition') return validateTurnTransition(contents)
  if (kind === 'turn-outcome') return validateTurnOutcome(contents)
  if (kind === 'current-runtime-observation') return validateCurrentRuntimeObservation(contents)
  if (kind === 'current-phase') return validateCurrentPhase(contents)
  if (kind === 'current-turn-context') return validateCurrentTurnContext(contents)
  if (kind === 'current-turn-packet') return validateCurrentTurnPacket(contents)
  if (kind === 'current-session-packet') return validateCurrentSessionPacket(contents)
  if (kind === 'current-verification-view') return validateCurrentVerificationView(contents)
  if (kind === 'current-discovery-findings-view') return validateCurrentDiscoveryFindingsView(contents)
  if (kind === 'current-coverage-view') return validateCurrentCoverageView(contents)
  if (kind === 'current-graph-delta-view') return validateCurrentGraphDeltaView(contents)
  if (kind === 'session-discovery-model') return validateSessionDiscoveryModel(contents)
  if (kind === 'checkpoint-discovery-summary') return validateDiscoverySessionSummary(contents)
  if (kind === 'checkpoint-discovery-registry') return validateDiscoveryStateRegistryView(contents)
  if (kind === 'checkpoint-discovery-frontier') return validateDiscoveryFrontierView(contents)
  if (kind === 'checkpoint-discovery-transitions') return validateDiscoveryTransitionsView(contents)
  if (kind === 'read-before-act-snapshot') return validateReadBeforeActSnapshot(contents)
  if (kind === 'proxy-ingress-status') return validateProxyIngressStatus(contents)
  if (kind === 'network-ingress-state') return validateNetworkIngress(contents)
  if (kind === 'ingress-provider-probe') return validateIngressProviderProbe(contents)
  if (kind === 'bounded-overlay-graph-snapshot') return validateBoundedOverlayGraphSnapshotState(contents)
  if (kind === 'hypothesis-set') return validateHypothesisSet(contents)
  if (kind === 'contradiction-set') return validateContradictionSet(contents)
  if (kind === 'open-question-set') return validateOpenQuestionSet(contents)
  if (kind === 'state-families') return validateStateFamilies(contents)
  if (kind === 'transition-motifs') return validateTransitionMotifs(contents)
  if (kind === 'workflow-skeleton') return validateWorkflowSkeleton(contents)
  if (kind === 'protocol-clusters') return validateProtocolClusters(contents)

  // Persisted evidence may still carry legacy flow fields.
  // Resource reads should prefer the canonical flow projection so MCP
  // consumers do not need to understand artifact-version-specific shapes.
  if (kind === 'network-flow-summary' || kind === 'network-flow-report') {
    const normalized = normalizeFlowSummaryView(
      kind === 'network-flow-report'
        ? contents?.flow_summary ?? {}
        : contents ?? {},
    )
    if (kind === 'network-flow-report') {
      return {
        ...contents,
        flow_summary: normalized,
      }
    }
    return normalized
  }

  if (kind === 'network-flows' && Array.isArray(contents)) {
    return contents.map((entry) => normalizeFlowSummaryEntry(entry))
  }

  if (kind === 'network-flow' && contents && typeof contents === 'object' && !Array.isArray(contents)) {
    return normalizeFlowDetail(contents)
  }

  return contents
}

export async function readSessionArtifact(input) {
  if (input.kind === 'current-session-packet') {
    const sessionPacket = await readCurrentSessionPacket({
      artifactsRoot: input.artifactsRoot,
      sessionId: input.sessionId,
    })
    return {
      contents: sessionPacket.sessionPacket,
      filePath: sessionPacket.sessionPacketFilePath,
    }
  }

  if (input.kind === 'current-turn-packet') {
    const packetPair = await readCurrentPacketPair({
      artifactsRoot: input.artifactsRoot,
      sessionId: input.sessionId,
    })
    return {
      contents: packetPair.turnPacket,
      filePath: packetPair.turnPacketFilePath,
    }
  }

  const filePath = resolveArtifactPath(input)
  const contents = await readMaybeJson(filePath)
  return {
    contents: normalizeArtifactContents(input.kind, contents),
    filePath,
  }
}

export async function readCampaignArtifact({
  artifactsRoot,
  targetClass,
  targetIdentity,
  targetVersion,
  kind,
}) {
  const definition = campaignArtifactDefinitions[kind]
  if (!definition) {
    throw new Error(`Unknown campaign artifact kind: ${kind}`)
  }

  const filePath = path.join(
    path.resolve(artifactsRoot),
    'knowledge',
    targetClass,
    targetIdentity,
    targetVersion,
    ...definition.relativePath,
  )
  const contents = await readMaybeJson(filePath)
  return {
    contents: definition.validate(contents),
    filePath,
  }
}

export async function readKnowledgePlaneArtifact({
  artifactsRoot,
  targetClass,
  targetIdentity,
  targetVersion,
  kind,
}) {
  if (kind === 'target-summary') {
    const { contents, filePath } = await readTargetKnowledgeSummary({
      artifactsRoot,
      targetClass,
      targetIdentity,
      targetVersion,
    })
    return { contents, filePath }
  }

  if (kind === 'target-workflow-model') {
    const { workflowModel, workflowFilePath } = await readTargetKnowledgeArtifacts({
      artifactsRoot,
      targetClass,
      targetIdentity,
      targetVersion,
      requireIndex: false,
      includeWorkflow: true,
      includeDesignHypotheses: false,
    })
    return {
      contents: workflowModel ?? await readValidatedJson(workflowFilePath, validateTargetWorkflowModel),
      filePath: workflowFilePath,
    }
  }

  if (kind === 'target-design-hypotheses') {
    const { designHypotheses, designFilePath } = await readTargetKnowledgeArtifacts({
      artifactsRoot,
      targetClass,
      targetIdentity,
      targetVersion,
      requireIndex: false,
      includeWorkflow: false,
      includeDesignHypotheses: true,
    })
    return {
      contents: designHypotheses ?? await readValidatedJson(designFilePath, validateTargetDesignHypotheses),
      filePath: designFilePath,
    }
  }

  if (kind === 'campaign-summary') {
    return readCampaignArtifact({
      artifactsRoot,
      targetClass,
      targetIdentity,
      targetVersion,
      kind: 'summary',
    })
  }

  if (kind === 'campaign-output') {
    return readCampaignArtifact({
      artifactsRoot,
      targetClass,
      targetIdentity,
      targetVersion,
      kind: 'output',
    })
  }

  if (kind === 'campaign-workflow-model') {
    return readCampaignArtifact({
      artifactsRoot,
      targetClass,
      targetIdentity,
      targetVersion,
      kind: 'workflow-model',
    })
  }

  if (kind === 'campaign-state-model') {
    return readCampaignArtifact({
      artifactsRoot,
      targetClass,
      targetIdentity,
      targetVersion,
      kind: 'state-model',
    })
  }

  if (kind === 'campaign-design-hypotheses') {
    return readCampaignArtifact({
      artifactsRoot,
      targetClass,
      targetIdentity,
      targetVersion,
      kind: 'design-hypotheses',
    })
  }

  throw new Error(`Unknown knowledge-plane artifact kind: ${kind}`)
}
