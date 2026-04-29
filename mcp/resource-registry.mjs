import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { readArtifactResource } from './resources/artifact-resource.mjs'
import { readCampaignArtifact, readKnowledgePlaneArtifact } from '../evidence/readers/session-artifact-reader.mjs'
import { readCurrentSurfaceCatalogCandidates, readSurfaceCatalogCandidateQueue } from '../evidence/readers/surface-catalog-candidate-queue-reader.mjs'
import { readSurfaceCatalogCandidateReviewHistory } from '../evidence/readers/surface-catalog-candidate-review-history-reader.mjs'
import { readVerificationSurfaceCatalog } from '../evidence/readers/verification-surface-catalog-reader.mjs'
import { readWorkflowFamilyContract } from '../evidence/readers/workflow-family-contract-reader.mjs'
import {
  buildNetworkCapabilityAdviceResourceUri,
  validateNetworkCapabilityAdvice,
} from '../orchestration/runtime/network-capability-advice-contract.mjs'
import {
} from '../evidence/ledgers/ledger-contracts.mjs'

const defaultSpecsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'specs')

async function readJsonFileResource({ filePath, uri, validate = null }) {
  const parsed = JSON.parse(await readFile(filePath, 'utf8'))
  const contents = typeof validate === 'function' ? validate(parsed) : parsed
  return {
    uri,
    mimeType: 'application/json',
    filePath,
    contents,
  }
}

const coreResourceDefinitions = [
  {
    name: 'verification_surface_catalog',
    scope: 'core',
    description: 'Read the compiled repo-owned verification surface catalog for one pack.',
    inputSchema: {
      type: 'object',
      required: ['packId'],
      properties: {
        packId: { type: 'string' },
      },
    },
  },
  {
    name: 'workflow_family_contract',
    scope: 'core',
    description: 'Read the compiled repo-owned workflow family contract for one pack.',
    inputSchema: {
      type: 'object',
      required: ['packId'],
      properties: {
        packId: { type: 'string' },
      },
    },
  },
  {
    name: 'verification_bundle',
    scope: 'core',
    description: 'Read the final structured bundle for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_session_manifest',
    scope: 'core',
    description: 'Read the final session manifest for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_disposition',
    scope: 'core',
    description: 'Read the final disposition for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_summary',
    scope: 'core',
    description: 'Read the human-readable summary for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_route_gaps',
    scope: 'core',
    description: 'Read checkpoint route gaps for a session when proposal mode was entered.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_route_diagnostics',
    scope: 'core',
    description: 'Read checkpoint route diagnostics for fallback and lane switching in a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_run_contract',
    scope: 'core',
    description: 'Read the persisted runtime-owned run contract for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_pack_snapshot',
    scope: 'core',
    description: 'Read the pinned session-local pack snapshot for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_pinned_verification_surface_view',
    scope: 'core',
    description: 'Read the pinned session-local verification surface snapshot for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_workflow_family_snapshot',
    scope: 'core',
    description: 'Read the pinned session-local workflow family snapshot for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_pinned_knowledge_snapshot_view',
    scope: 'core',
    description: 'Read the pinned session-local target knowledge snapshot for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_preflight',
    scope: 'core',
    description: 'Read the persisted runtime-owned preflight result for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_prehook_decisions',
    scope: 'core',
    description: 'Read the persisted runtime-owned pre-hook decision ledger for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_secret_ingress',
    scope: 'core',
    description: 'Read the persisted runtime-owned secret ingress ledger for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_session_state',
    scope: 'core',
    description: 'Read the persisted runtime-owned session state summary for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_state_registry',
    scope: 'core',
    description: 'Read the persisted runtime-owned state registry for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_transition_ledger',
    scope: 'core',
    description: 'Read the persisted runtime-owned transition ledger for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_ledger',
    scope: 'core',
    description: 'Read the persisted verification ledger for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_discovery_finding_ledger',
    scope: 'core',
    description: 'Read the persisted discovery finding ledger for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_capability_coverage',
    scope: 'core',
    description: 'Read the persisted capability coverage ledger for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_session_discovery_model',
    scope: 'core',
    description: 'Read the unified session discovery model for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_current_runtime_observation',
    scope: 'core',
    description: 'Read the latest persisted runtime observation continuation anchor for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_current_phase',
    scope: 'core',
    description: 'Read the current discovery phase checkpoint for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_current_turn_context',
    scope: 'core',
    description: 'Read the current discovery turn context checkpoint for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_current_turn_packet',
    scope: 'core',
    description: 'Read the current turn packet for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_current_session_packet',
    scope: 'core',
    description: 'Read the current session packet for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_current_verification_view',
    scope: 'core',
    description: 'Read the compact current verification view for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_current_discovery_findings_view',
    scope: 'core',
    description: 'Read the compact current discovery findings view for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_current_coverage_view',
    scope: 'core',
    description: 'Read the compact current coverage view for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_read_before_act_snapshot',
    scope: 'core',
    description: 'Read the runtime-owned read-before-act control-plane snapshot for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_proxy_ingress_status',
    scope: 'core',
    description: 'Read the runtime-owned proxy ingress prerequisite checkpoint for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_network_ingress_state',
    scope: 'core',
    description: 'Read the canonical runtime-owned network ingress state for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_ingress_provider_probe',
    scope: 'core',
    description: 'Read the runtime-owned ingress provider probe artifact for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_bounded_overlay_graph_snapshot',
    scope: 'core',
    description: 'Read the runtime-owned bounded overlay graph snapshot support probe for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_state_families',
    scope: 'core',
    description: 'Read the runtime-owned state family intermediates for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_transition_motifs',
    scope: 'core',
    description: 'Read the runtime-owned transition motif intermediates for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_workflow_skeleton',
    scope: 'core',
    description: 'Read the runtime-owned workflow skeleton intermediate for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_protocol_clusters',
    scope: 'core',
    description: 'Read the runtime-owned protocol cluster intermediates for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_hypothesis_set',
    scope: 'core',
    description: 'Read the runtime-owned hypothesis set for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_contradiction_set',
    scope: 'core',
    description: 'Read the runtime-owned contradiction set for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_open_question_set',
    scope: 'core',
    description: 'Read the runtime-owned open question set for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_current_graph_delta',
    scope: 'core',
    description: 'Read the compact current graph delta view for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_discovery_summary',
    scope: 'core',
    description: 'Read the bounded discovery session summary for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_discovery_registry',
    scope: 'core',
    description: 'Read the persisted global discovery state registry for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_discovery_frontier',
    scope: 'core',
    description: 'Read the remaining discovery frontier queue for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_discovery_transitions',
    scope: 'core',
    description: 'Read the discovery transition graph for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_turn_index',
    scope: 'core',
    description: 'Read the canonical turn index for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_turn_manifest',
    scope: 'core',
    description: 'Read one canonical turn manifest artifact for a session and turn ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'turnId'],
      properties: {
        sessionId: { type: 'string' },
        turnId: { type: 'string' },
      },
    },
  },
  {
    name: 'verification_turn_observation',
    scope: 'core',
    description: 'Read one canonical turn observation artifact for a session and turn ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'turnId'],
      properties: {
        sessionId: { type: 'string' },
        turnId: { type: 'string' },
      },
    },
  },
  {
    name: 'verification_turn_proposal',
    scope: 'core',
    description: 'Read one canonical turn proposal artifact for a session and turn ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'turnId'],
      properties: {
        sessionId: { type: 'string' },
        turnId: { type: 'string' },
      },
    },
  },
  {
    name: 'verification_turn_prehook',
    scope: 'core',
    description: 'Read one canonical turn pre-hook artifact for a session and turn ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'turnId'],
      properties: {
        sessionId: { type: 'string' },
        turnId: { type: 'string' },
      },
    },
  },
  {
    name: 'verification_turn_execution',
    scope: 'core',
    description: 'Read one canonical turn execution artifact for a session and turn ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'turnId'],
      properties: {
        sessionId: { type: 'string' },
        turnId: { type: 'string' },
      },
    },
  },
  {
    name: 'verification_turn_refusal',
    scope: 'core',
    description: 'Read one canonical turn refusal artifact for a session and turn ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'turnId'],
      properties: {
        sessionId: { type: 'string' },
        turnId: { type: 'string' },
      },
    },
  },
  {
    name: 'verification_turn_verification',
    scope: 'core',
    description: 'Read one canonical turn verification artifact for a session and turn ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'turnId'],
      properties: {
        sessionId: { type: 'string' },
        turnId: { type: 'string' },
      },
    },
  },
  {
    name: 'verification_turn_findings',
    scope: 'core',
    description: 'Read one canonical turn findings artifact for a session and turn ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'turnId'],
      properties: {
        sessionId: { type: 'string' },
        turnId: { type: 'string' },
      },
    },
  },
  {
    name: 'verification_turn_transition',
    scope: 'core',
    description: 'Read one canonical turn transition artifact for a session and turn ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'turnId'],
      properties: {
        sessionId: { type: 'string' },
        turnId: { type: 'string' },
      },
    },
  },
  {
    name: 'verification_turn_outcome',
    scope: 'core',
    description: 'Read one canonical turn outcome artifact for a session and turn ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'turnId'],
      properties: {
        sessionId: { type: 'string' },
        turnId: { type: 'string' },
      },
    },
  },
  {
    name: 'verification_reconciliation_summary',
    scope: 'core',
    description: 'Read the post-run reconciliation summary for a closed session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'verification_reconciliation_status',
    scope: 'core',
    description: 'Read the current reconciliation status checkpoint for a session.',
    inputSchema: { type: 'object', required: ['sessionId'], properties: { sessionId: { type: 'string' } } },
  },
  {
    name: 'target_knowledge_summary',
    scope: 'core',
    description: 'Read a condensed cross-run target knowledge summary for one target identity and version.',
    inputSchema: {
      type: 'object',
      required: ['targetClass', 'targetIdentity', 'targetVersion'],
      properties: {
        targetClass: { type: 'string' },
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
      },
    },
  },
  {
    name: 'target_workflow_model',
    scope: 'core',
    description: 'Read the runtime-owned Layer C target workflow companion for one target identity and version.',
    inputSchema: {
      type: 'object',
      required: ['targetClass', 'targetIdentity', 'targetVersion'],
      properties: {
        targetClass: { type: 'string' },
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
      },
    },
  },
  {
    name: 'target_design_hypotheses',
    scope: 'core',
    description: 'Read the runtime-owned Layer C target design hypothesis companion for one target identity and version.',
    inputSchema: {
      type: 'object',
      required: ['targetClass', 'targetIdentity', 'targetVersion'],
      properties: {
        targetClass: { type: 'string' },
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
      },
    },
  },
  {
    name: 'campaign_synthesis_output',
    scope: 'core',
    description: 'Read the persisted top-level campaign synthesis output for one target.',
    inputSchema: {
      type: 'object',
      required: ['targetClass', 'targetIdentity', 'targetVersion'],
      properties: {
        targetClass: { type: 'string' },
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
      },
    },
  },
  {
    name: 'campaign_synthesis_summary',
    scope: 'core',
    description: 'Read the persisted campaign-level reverse engineering summary for one target.',
    inputSchema: {
      type: 'object',
      required: ['targetClass', 'targetIdentity', 'targetVersion'],
      properties: {
        targetClass: { type: 'string' },
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
      },
    },
  },
  {
    name: 'campaign_workflow_model',
    scope: 'core',
    description: 'Read the persisted campaign-level workflow model for one target.',
    inputSchema: {
      type: 'object',
      required: ['targetClass', 'targetIdentity', 'targetVersion'],
      properties: {
        targetClass: { type: 'string' },
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
      },
    },
  },
  {
    name: 'campaign_state_model',
    scope: 'core',
    description: 'Read the persisted campaign-level state model for one target.',
    inputSchema: {
      type: 'object',
      required: ['targetClass', 'targetIdentity', 'targetVersion'],
      properties: {
        targetClass: { type: 'string' },
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
      },
    },
  },
  {
    name: 'campaign_design_hypotheses',
    scope: 'core',
    description: 'Read the persisted campaign-level design hypotheses for one target.',
    inputSchema: {
      type: 'object',
      required: ['targetClass', 'targetIdentity', 'targetVersion'],
      properties: {
        targetClass: { type: 'string' },
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
      },
    },
  },
  {
    name: 'surface_catalog_candidate_queue',
    scope: 'core',
    description: 'Read the runtime-owned cross-run surface catalog candidate queue for one target identity and version.',
    inputSchema: {
      type: 'object',
      required: ['targetClass', 'targetIdentity', 'targetVersion'],
      properties: {
        targetClass: { type: 'string' },
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
      },
    },
  },
  {
    name: 'current_surface_catalog_candidates',
    scope: 'core',
    description: 'Read the active subset of the runtime-owned surface catalog candidate queue for one target identity and version.',
    inputSchema: {
      type: 'object',
      required: ['targetClass', 'targetIdentity', 'targetVersion'],
      properties: {
        targetClass: { type: 'string' },
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
      },
    },
  },
  {
    name: 'surface_catalog_candidate_review_history',
    scope: 'core',
    description: 'Read the persisted review history for surface catalog candidates for one target identity and version.',
    inputSchema: {
      type: 'object',
      required: ['targetClass', 'targetIdentity', 'targetVersion'],
      properties: {
        targetClass: { type: 'string' },
        targetIdentity: { type: 'string' },
        targetVersion: { type: 'string' },
        candidateId: { type: 'string' },
      },
    },
  },
]

const cuaResourceDefinitions = [
  {
    name: 'cua_runtime_config',
    scope: 'cua',
    description: 'Read the effective CUA runtime configuration and default readiness contract for this server instance.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'cua_report',
    scope: 'cua',
    description: 'Read a persisted normalized CUA run report for a session and run ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'runId'],
      properties: {
        sessionId: { type: 'string' },
        runId: { type: 'string' },
      },
    },
  },
  {
    name: 'cua_snapshot',
    scope: 'cua',
    description: 'Read a persisted CUA snapshot observation for a session and snapshot ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'snapshotId'],
      properties: {
        sessionId: { type: 'string' },
        snapshotId: { type: 'string' },
      },
    },
  },
  {
    name: 'cua_replay',
    scope: 'cua',
    description: 'Read a persisted CUA replay trace for a session and run ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'runId'],
      properties: {
        sessionId: { type: 'string' },
        runId: { type: 'string' },
      },
    },
  },
  {
    name: 'cua_verifier',
    scope: 'cua',
    description: 'Read a persisted CUA verifier trace for a session and run ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'runId'],
      properties: {
        sessionId: { type: 'string' },
        runId: { type: 'string' },
      },
    },
  },
]

const networkResourceDefinitions = [
  {
    name: 'network_runtime_config',
    scope: 'network',
    description: 'Read the effective network runtime topology, host ownership, and local-lane readiness for this server instance.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'network_report',
    scope: 'network',
    description: 'Read a persisted normalized network capture report for a session and capture ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'captureId'],
      properties: {
        sessionId: { type: 'string' },
        captureId: { type: 'string' },
      },
    },
  },
  {
    name: 'network_summary',
    scope: 'network',
    description: 'Read a persisted network capture summary for a session and capture ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'captureId'],
      properties: {
        sessionId: { type: 'string' },
        captureId: { type: 'string' },
      },
    },
  },
  {
    name: 'network_requests',
    scope: 'network',
    description: 'Read a persisted network request index for a session and capture ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'captureId'],
      properties: {
        sessionId: { type: 'string' },
        captureId: { type: 'string' },
      },
    },
  },
  {
    name: 'network_request',
    scope: 'network',
    description: 'Read one persisted network request detail for a session, capture ID, and request ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'captureId', 'requestId'],
      properties: {
        sessionId: { type: 'string' },
        captureId: { type: 'string' },
        requestId: { type: 'string' },
      },
    },
  },
  {
    name: 'network_har',
    scope: 'network',
    description: 'Read one persisted HAR export for a session and capture ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'captureId'],
      properties: {
        sessionId: { type: 'string' },
        captureId: { type: 'string' },
      },
    },
  },
  {
    name: 'network_flow_report',
    scope: 'network',
    description: 'Read a persisted normalized network flow report for a session and capture ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'captureId'],
      properties: {
        sessionId: { type: 'string' },
        captureId: { type: 'string' },
      },
    },
  },
  {
    name: 'network_flow_summary',
    scope: 'network',
    description: 'Read a persisted network flow summary for a session and capture ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'captureId'],
      properties: {
        sessionId: { type: 'string' },
        captureId: { type: 'string' },
      },
    },
  },
  {
    name: 'network_flows',
    scope: 'network',
    description: 'Read a persisted network flow index for a session and capture ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'captureId'],
      properties: {
        sessionId: { type: 'string' },
        captureId: { type: 'string' },
      },
    },
  },
  {
    name: 'network_flow',
    scope: 'network',
    description: 'Read one persisted network flow detail for a session, capture ID, and flow ID.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'captureId', 'flowId'],
      properties: {
        sessionId: { type: 'string' },
        captureId: { type: 'string' },
        flowId: { type: 'string' },
      },
    },
  },
  {
    name: 'network_capability_advice',
    scope: 'network',
    description: 'Read canonical network lane advice for a target class and endpoint class pair.',
    inputSchema: {
      type: 'object',
      required: ['targetClass', 'endpointClass'],
      properties: {
        targetClass: { type: 'string' },
        endpointClass: { type: 'string' },
      },
    },
  },
]

const allResourceDefinitions = [
  ...coreResourceDefinitions,
  ...cuaResourceDefinitions,
  ...networkResourceDefinitions,
]

function normalizeResourceScopes(resourceScopes) {
  if (!Array.isArray(resourceScopes) || resourceScopes.length === 0) {
    return new Set(['core', 'cua'])
  }
  return new Set(resourceScopes)
}

async function resolveCuaRuntimeConfig(input) {
  if (typeof input === 'function') {
    return input()
  }
  return input
}

async function resolveNetworkRuntimeConfig(input) {
  if (typeof input === 'function') {
    return input()
  }
  return input
}

export function createOpenReverseResourceRegistry(options = {}) {
  const scopes = normalizeResourceScopes(options.resourceScopes)
  const visibleDefinitions = allResourceDefinitions.filter((definition) => scopes.has(definition.scope))
  const visibleNames = new Set(visibleDefinitions.map((definition) => definition.name))
  const specsRoot = options.specsRoot ?? defaultSpecsRoot

  return {
    listResources() {
      return visibleDefinitions.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
    },
    async readResource(name, input) {
      if (!visibleNames.has(name)) {
        throw new Error(`Unknown OpenReverse MCP resource: ${name}`)
      }

      switch (name) {
        case 'verification_surface_catalog':
          return readVerificationSurfaceCatalog({
            specsRoot,
            packId: input.packId,
          })
        case 'workflow_family_contract':
          return readWorkflowFamilyContract({
            specsRoot,
            packId: input.packId,
          })
        case 'verification_bundle':
        case 'verification_session_manifest':
        case 'verification_disposition':
        case 'verification_summary':
        case 'verification_route_gaps':
        case 'verification_route_diagnostics':
        case 'verification_run_contract':
        case 'verification_pack_snapshot':
        case 'verification_pinned_verification_surface_view':
        case 'verification_workflow_family_snapshot':
        case 'verification_pinned_knowledge_snapshot_view':
        case 'verification_preflight':
        case 'verification_prehook_decisions':
        case 'verification_secret_ingress':
        case 'verification_session_state':
        case 'verification_state_registry':
        case 'verification_transition_ledger':
        case 'verification_ledger':
        case 'verification_discovery_finding_ledger':
        case 'verification_capability_coverage':
        case 'verification_session_discovery_model':
        case 'verification_current_runtime_observation':
        case 'verification_current_phase':
        case 'verification_current_turn_context':
        case 'verification_current_turn_packet':
        case 'verification_current_session_packet':
        case 'verification_current_verification_view':
        case 'verification_current_discovery_findings_view':
        case 'verification_current_coverage_view':
        case 'verification_read_before_act_snapshot':
        case 'verification_proxy_ingress_status':
        case 'verification_network_ingress_state':
        case 'verification_ingress_provider_probe':
        case 'verification_bounded_overlay_graph_snapshot':
        case 'verification_state_families':
        case 'verification_transition_motifs':
        case 'verification_workflow_skeleton':
        case 'verification_protocol_clusters':
        case 'verification_hypothesis_set':
        case 'verification_contradiction_set':
        case 'verification_open_question_set':
        case 'verification_current_graph_delta':
        case 'verification_discovery_summary':
        case 'verification_discovery_registry':
        case 'verification_discovery_frontier':
        case 'verification_discovery_transitions':
        case 'verification_turn_index':
        case 'verification_turn_manifest':
        case 'verification_turn_observation':
        case 'verification_turn_proposal':
        case 'verification_turn_prehook':
        case 'verification_turn_execution':
        case 'verification_turn_refusal':
        case 'verification_turn_verification':
        case 'verification_turn_findings':
        case 'verification_turn_transition':
        case 'verification_turn_outcome':
        case 'verification_reconciliation_summary':
        case 'verification_reconciliation_status':
        case 'target_knowledge_summary':
        case 'target_workflow_model':
        case 'target_design_hypotheses':
        case 'campaign_synthesis_output':
        case 'campaign_synthesis_summary':
        case 'campaign_workflow_model':
        case 'campaign_state_model':
        case 'campaign_design_hypotheses':
        case 'surface_catalog_candidate_queue':
        case 'current_surface_catalog_candidates':
        case 'surface_catalog_candidate_review_history':
        case 'cua_report':
        case 'cua_snapshot':
        case 'cua_replay':
        case 'cua_verifier':
        case 'network_report':
        case 'network_summary':
        case 'network_requests':
        case 'network_request':
        case 'network_har':
        case 'network_flow_report':
        case 'network_flow_summary':
        case 'network_flows':
        case 'network_flow': {
          const sessionId = input.sessionId
          const artifactsRoot = options.artifactsRoot
          if (!artifactsRoot) {
            throw new Error('artifactsRoot is required for resource reads')
          }

          switch (name) {
            case 'verification_bundle':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'bundle' })
            case 'verification_session_manifest':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'session-manifest' })
            case 'verification_disposition':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'disposition' })
            case 'verification_summary':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'summary' })
            case 'verification_route_gaps':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'checkpoint-route-gaps' })
            case 'verification_route_diagnostics':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'checkpoint-route-diagnostics' })
            case 'verification_run_contract':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'run-contract' })
            case 'verification_pack_snapshot':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'pack-contract-snapshot' })
            case 'verification_pinned_verification_surface_view':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'verification-surface-catalog-snapshot' })
            case 'verification_workflow_family_snapshot':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'workflow-family-contract-snapshot' })
            case 'verification_pinned_knowledge_snapshot_view':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'knowledge-snapshot' })
            case 'verification_preflight':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'preflight' })
            case 'verification_prehook_decisions':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'prehook-decisions' })
            case 'verification_secret_ingress':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'secret-ingress' })
            case 'verification_session_state':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'session-state' })
            case 'verification_state_registry':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'state-registry' })
            case 'verification_transition_ledger':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'transition-ledger' })
            case 'verification_ledger':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'verification-ledger' })
            case 'verification_discovery_finding_ledger':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'discovery-finding-ledger' })
            case 'verification_capability_coverage':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'capability-coverage' })
            case 'verification_session_discovery_model':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'session-discovery-model' })
            case 'verification_current_runtime_observation':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'current-runtime-observation' })
            case 'verification_current_phase':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'current-phase' })
            case 'verification_current_turn_context':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'current-turn-context' })
            case 'verification_current_turn_packet':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'current-turn-packet' })
            case 'verification_current_session_packet':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'current-session-packet' })
            case 'verification_current_verification_view':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'current-verification-view' })
            case 'verification_current_discovery_findings_view':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'current-discovery-findings-view' })
            case 'verification_current_coverage_view':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'current-coverage-view' })
            case 'verification_read_before_act_snapshot':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'read-before-act-snapshot' })
            case 'verification_proxy_ingress_status':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'proxy-ingress-status' })
            case 'verification_network_ingress_state':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'network-ingress-state' })
            case 'verification_ingress_provider_probe':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'ingress-provider-probe' })
            case 'verification_bounded_overlay_graph_snapshot':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'bounded-overlay-graph-snapshot' })
            case 'verification_state_families':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'state-families' })
            case 'verification_transition_motifs':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'transition-motifs' })
            case 'verification_workflow_skeleton':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'workflow-skeleton' })
            case 'verification_protocol_clusters':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'protocol-clusters' })
            case 'verification_hypothesis_set':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'hypothesis-set' })
            case 'verification_contradiction_set':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'contradiction-set' })
            case 'verification_open_question_set':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'open-question-set' })
            case 'verification_current_graph_delta':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'current-graph-delta-view' })
            case 'verification_discovery_summary':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'checkpoint-discovery-summary' })
            case 'verification_discovery_registry':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'checkpoint-discovery-registry' })
            case 'verification_discovery_frontier':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'checkpoint-discovery-frontier' })
            case 'verification_discovery_transitions':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'checkpoint-discovery-transitions' })
            case 'verification_turn_index':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'turn-index' })
            case 'verification_turn_manifest':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'turn-manifest', turnId: input.turnId })
            case 'verification_turn_observation':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'turn-observation', turnId: input.turnId })
            case 'verification_turn_proposal':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'turn-proposal', turnId: input.turnId })
            case 'verification_turn_prehook':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'turn-prehook', turnId: input.turnId })
            case 'verification_turn_execution':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'turn-execution', turnId: input.turnId })
            case 'verification_turn_refusal':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'turn-refusal', turnId: input.turnId })
            case 'verification_turn_verification':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'turn-verification', turnId: input.turnId })
            case 'verification_turn_findings':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'turn-findings', turnId: input.turnId })
            case 'verification_turn_transition':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'turn-transition', turnId: input.turnId })
            case 'verification_turn_outcome':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'turn-outcome', turnId: input.turnId })
            case 'verification_reconciliation_summary':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'reconciliation-summary' })
            case 'verification_reconciliation_status':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'reconciliation-status' })
            case 'target_knowledge_summary':
            {
              const { contents, filePath } = await readKnowledgePlaneArtifact({
                artifactsRoot,
                targetClass: input.targetClass,
                targetIdentity: input.targetIdentity,
                targetVersion: input.targetVersion,
                kind: 'target-summary',
              })
              return {
                uri: `openreverse://knowledge/${input.targetClass}/${input.targetIdentity}/${input.targetVersion}/summary`,
                mimeType: 'application/json',
                filePath,
                contents,
              }
            }
            case 'target_workflow_model': {
              const { contents, filePath } = await readKnowledgePlaneArtifact({
                artifactsRoot,
                targetClass: input.targetClass,
                targetIdentity: input.targetIdentity,
                targetVersion: input.targetVersion,
                kind: 'target-workflow-model',
              })
              return {
                uri: `openreverse://knowledge/${input.targetClass}/${input.targetIdentity}/${input.targetVersion}/workflow-model`,
                mimeType: 'application/json',
                filePath,
                contents,
              }
            }
            case 'target_design_hypotheses': {
              const { contents, filePath } = await readKnowledgePlaneArtifact({
                artifactsRoot,
                targetClass: input.targetClass,
                targetIdentity: input.targetIdentity,
                targetVersion: input.targetVersion,
                kind: 'target-design-hypotheses',
              })
              return {
                uri: `openreverse://knowledge/${input.targetClass}/${input.targetIdentity}/${input.targetVersion}/design-hypotheses`,
                mimeType: 'application/json',
                filePath,
                contents,
              }
            }
            case 'campaign_synthesis_output': {
              const { contents, filePath } = await readCampaignArtifact({
                artifactsRoot,
                targetClass: input.targetClass,
                targetIdentity: input.targetIdentity,
                targetVersion: input.targetVersion,
                kind: 'output',
              })
              return {
                uri: `openreverse://campaign/${input.targetClass}/${input.targetIdentity}/${input.targetVersion}/synthesis-output`,
                mimeType: 'application/json',
                filePath,
                contents,
              }
            }
            case 'campaign_synthesis_summary': {
              const { contents, filePath } = await readCampaignArtifact({
                artifactsRoot,
                targetClass: input.targetClass,
                targetIdentity: input.targetIdentity,
                targetVersion: input.targetVersion,
                kind: 'summary',
              })
              return {
                uri: `openreverse://campaign/${input.targetClass}/${input.targetIdentity}/${input.targetVersion}/reverse-engineering-summary`,
                mimeType: 'application/json',
                filePath,
                contents,
              }
            }
            case 'campaign_workflow_model': {
              const { contents, filePath } = await readCampaignArtifact({
                artifactsRoot,
                targetClass: input.targetClass,
                targetIdentity: input.targetIdentity,
                targetVersion: input.targetVersion,
                kind: 'workflow-model',
              })
              return {
                uri: `openreverse://campaign/${input.targetClass}/${input.targetIdentity}/${input.targetVersion}/workflow-model`,
                mimeType: 'application/json',
                filePath,
                contents,
              }
            }
            case 'campaign_state_model': {
              const { contents, filePath } = await readCampaignArtifact({
                artifactsRoot,
                targetClass: input.targetClass,
                targetIdentity: input.targetIdentity,
                targetVersion: input.targetVersion,
                kind: 'state-model',
              })
              return {
                uri: `openreverse://campaign/${input.targetClass}/${input.targetIdentity}/${input.targetVersion}/state-model`,
                mimeType: 'application/json',
                filePath,
                contents,
              }
            }
            case 'campaign_design_hypotheses': {
              const { contents, filePath } = await readCampaignArtifact({
                artifactsRoot,
                targetClass: input.targetClass,
                targetIdentity: input.targetIdentity,
                targetVersion: input.targetVersion,
                kind: 'design-hypotheses',
              })
              return {
                uri: `openreverse://campaign/${input.targetClass}/${input.targetIdentity}/${input.targetVersion}/design-hypotheses`,
                mimeType: 'application/json',
                filePath,
                contents,
              }
            }
            case 'surface_catalog_candidate_queue':
              return readSurfaceCatalogCandidateQueue({
                artifactsRoot,
                targetClass: input.targetClass,
                targetIdentity: input.targetIdentity,
                targetVersion: input.targetVersion,
              })
            case 'current_surface_catalog_candidates':
              return readCurrentSurfaceCatalogCandidates({
                artifactsRoot,
                targetClass: input.targetClass,
                targetIdentity: input.targetIdentity,
                targetVersion: input.targetVersion,
              })
            case 'surface_catalog_candidate_review_history':
              return readSurfaceCatalogCandidateReviewHistory({
                artifactsRoot,
                targetClass: input.targetClass,
                targetIdentity: input.targetIdentity,
                targetVersion: input.targetVersion,
                candidateId: input.candidateId,
              })
            case 'cua_report':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'cua-report', runId: input.runId })
            case 'cua_snapshot':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'cua-snapshot', snapshotId: input.snapshotId })
            case 'cua_replay':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'cua-replay', runId: input.runId })
            case 'cua_verifier':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'cua-verifier', runId: input.runId })
            case 'network_report':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'network-report', captureId: input.captureId })
            case 'network_summary':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'network-summary', captureId: input.captureId })
            case 'network_requests':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'network-requests', captureId: input.captureId })
            case 'network_request':
              return readArtifactResource({
                artifactsRoot,
                sessionId,
                kind: 'network-request',
                captureId: input.captureId,
                requestId: input.requestId,
              })
            case 'network_har':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'network-har', captureId: input.captureId })
            case 'network_flow_report':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'network-flow-report', captureId: input.captureId })
            case 'network_flow_summary':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'network-flow-summary', captureId: input.captureId })
            case 'network_flows':
              return readArtifactResource({ artifactsRoot, sessionId, kind: 'network-flows', captureId: input.captureId })
            case 'network_flow':
              return readArtifactResource({
                artifactsRoot,
                sessionId,
                kind: 'network-flow',
                captureId: input.captureId,
                flowId: input.flowId,
              })
            default:
              throw new Error(`Unknown OpenReverse MCP resource: ${name}`)
          }
        }
        case 'network_capability_advice': {
          const artifactsRoot = options.artifactsRoot
          if (!artifactsRoot) {
            throw new Error('artifactsRoot is required for resource reads')
          }
          return readJsonFileResource({
            filePath: path.join(
              artifactsRoot,
              'capabilities',
              'network-advice',
              `${input.targetClass}--${input.endpointClass}.json`,
            ),
            uri: buildNetworkCapabilityAdviceResourceUri(input.targetClass, input.endpointClass),
            validate: validateNetworkCapabilityAdvice,
          })
        }
        case 'cua_runtime_config':
          return {
            uri: 'openreverse://server/cua/runtime-config',
            mimeType: 'application/json',
            contents: await resolveCuaRuntimeConfig(options.cuaRuntimeConfig) ?? {
              runtime_repo_path: null,
              broker_endpoint: null,
              configured_broker_endpoint: null,
              effective_broker_endpoint: null,
              ai_configured: false,
              ai_base_url: null,
              transport_mode: 'openreverse_cua_host_http',
              targeting_contract: 'structured_target_window_with_explicit_engine_limitations',
              invocation_contract: 'structured_operation_first',
              multiline_contract: 'best_effort_text_injection_with_multiline_warning',
              host_state: 'not_started',
              engine_kind: 'windows-cua-lab',
            },
            filePath: null,
          }
        case 'network_runtime_config':
          return {
            uri: 'openreverse://server/network/runtime-config',
            mimeType: 'application/json',
            contents: await resolveNetworkRuntimeConfig(options.networkRuntimeConfig) ?? {
              runtime_topology: 'windows_hosted',
              runtime_privilege: 'elevation_may_be_required',
              transport_mode: 'direct_mitmdump_cli',
              host_state: 'not_applicable',
              worker_host: 'windows',
              worker_endpoint: null,
              worker_id: null,
              process_id: null,
              local_lane_state: 'ready',
              proxy_lane_state: 'ready',
              blocking_reasons: [],
              proxy_path: {
                path_kind: 'proxy',
                readiness_state: 'ready',
                binding_status: 'unknown',
                proxy_endpoint: null,
                limitations: [],
                blocking_reasons: [],
              },
              local_path: {
                path_kind: 'local',
                readiness_state: 'ready',
                attachment_mode: 'unbound',
                limitations: [],
                blocking_reasons: [],
              },
            },
            filePath: null,
          }
        default:
          throw new Error(`Unknown OpenReverse MCP resource: ${name}`)
      }
    },
  }
}
