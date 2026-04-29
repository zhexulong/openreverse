import path from 'node:path'

import { createArtifactStore } from '../evidence/store/artifact-store.mjs'
import { createAgentArtifactWriter } from '../evidence/writers/agent-artifact-writer.mjs'
import { sessionMutationToolSchemas } from '../orchestration/runtime/session-mutation-intent-schemas.mjs'
import { createSessionMutationRuntime } from '../orchestration/runtime/session-mutation-runtime.mjs'
import { createToolRegistry } from './tool-registry-helpers.mjs'

function createSessionMutationRuntimeManager(options = {}) {
  const artifactsRoot = options.artifactsRoot ?? path.join(process.cwd(), 'artifacts')
  const providerKind = options.providerKind ?? 'session-mutation-runtime'
  const storeCache = new Map()
  const runtimeCache = new Map()

  return {
    async getStore(sessionId) {
      if (!sessionId) {
        throw new Error('Session mutation tools require sessionId.')
      }
      if (!storeCache.has(sessionId)) {
        storeCache.set(sessionId, await createArtifactStore({ artifactsRoot, sessionId }))
      }
      return storeCache.get(sessionId)
    },
    async getRuntime(sessionId) {
      if (!sessionId) {
        throw new Error('Session mutation tools require sessionId.')
      }
      if (!runtimeCache.has(sessionId)) {
        const store = await this.getStore(sessionId)
        runtimeCache.set(sessionId, createSessionMutationRuntime({
          store,
          sessionId,
          providerKind,
          rehydrate: true,
          specsRoot: options.specsRoot,
          loadClaimSpecs: options.loadClaimSpecs,
        }))
      }
      return runtimeCache.get(sessionId)
    },
  }
}

function createSessionMutationTool(name, description, runtimeMethodName, manager) {
  const inputSchema = sessionMutationToolSchemas[name]
  return {
    name,
    description,
    inputSchema,
    async execute(input = {}) {
      const parsedInput = inputSchema.parse(input)
      const { sessionId, ...intent } = parsedInput
      const runtime = await manager.getRuntime(sessionId)
      const result = await runtime[runtimeMethodName](intent)
      return {
        providerKind: 'session-mutation-runtime',
        success: true,
        result,
        review: null,
        logs: [],
      }
    },
  }
}

function createAnalysisArtifactTool(name, description, writeMethodName) {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'relativePath', 'contents'],
      properties: {
        sessionId: { type: 'string' },
        relativePath: { type: 'string' },
        contents: {},
        description: { type: 'string' },
      },
    },
    async execute(input = {}) {
      const { sessionId, relativePath, contents, description: artifactDescription = '' } = input
      const store = await this.manager.getStore(sessionId)
      const writer = createAgentArtifactWriter({ store })
      await writer[writeMethodName](relativePath, contents, artifactDescription)
      return {
        providerKind: 'session-mutation-runtime',
        success: true,
        result: {
          session_id: sessionId,
          relative_path: relativePath,
          description: artifactDescription || null,
        },
        review: null,
        logs: [],
      }
    },
    manager: null,
  }
}

export function createSessionMutationToolRegistry(options = {}) {
  const manager = createSessionMutationRuntimeManager(options)
  const analysisTextTool = createAnalysisArtifactTool(
    'openreverse_write_analysis_text',
    'Write one agent-authored text artifact under analysis/ for the current session.',
    'writeText',
  )
  analysisTextTool.manager = manager
  const analysisJsonTool = createAnalysisArtifactTool(
    'openreverse_write_analysis_json',
    'Write one agent-authored JSON artifact under analysis/ for the current session.',
    'writeJson',
  )
  analysisJsonTool.manager = manager

  return createToolRegistry([
    createSessionMutationTool(
      'openreverse_start_session',
      'Persist the runtime-owned run contract for one discovery or verification session.',
      'openreverse_start_session',
      manager,
    ),
    createSessionMutationTool(
      'openreverse_record_preflight',
      'Persist the runtime-owned preflight verdict for one session.',
      'openreverse_record_preflight',
      manager,
    ),
    createSessionMutationTool(
      'openreverse_record_observation',
      'Compatibility ingestion surface: persist a grounded observation payload into runtime-owned evidence without using the runtime-owned main execution path.',
      'openreverse_record_observation',
      manager,
    ),
    createSessionMutationTool(
      'openreverse_execute_action',
      'Compatibility ingestion surface: persist an action intent checkpoint without invoking the runtime-owned main execution path.',
      'openreverse_execute_action',
      manager,
    ),
    createSessionMutationTool(
      'openreverse_record_verified_transition',
      'Compatibility ingestion surface: persist a verified transition intent and refresh verification ledgers without acting as the runtime-owned main transition path.',
      'openreverse_record_verified_transition',
      manager,
    ),
    createSessionMutationTool(
      'openreverse_record_claim_assessment',
      'Persist one claim assessment and refresh verification ledgers.',
      'openreverse_record_claim_assessment',
      manager,
    ),
    createSessionMutationTool(
      'openreverse_record_discovery_finding',
      'Persist one discovery finding into session truth and refresh discovery ledgers.',
      'openreverse_record_discovery_finding',
      manager,
    ),
    createSessionMutationTool(
      'openreverse_review_discovery_finding',
      'Persist one promotion decision and optionally promote a discovery finding into target knowledge.',
      'openreverse_review_discovery_finding',
      manager,
    ),
    createSessionMutationTool(
      'openreverse_upsert_target_workflow',
      'Persist one runtime-owned Layer C workflow companion entry and keep target knowledge companions aligned.',
      'openreverse_upsert_target_workflow',
      manager,
    ),
    createSessionMutationTool(
      'openreverse_upsert_target_design_hypothesis',
      'Persist one runtime-owned Layer C design hypothesis companion entry and keep target knowledge companions aligned.',
      'openreverse_upsert_target_design_hypothesis',
      manager,
    ),
    createSessionMutationTool(
      'openreverse_update_surface_catalog_candidate',
      'Persist one queue-review update for a surface catalog candidate and advance its lifecycle state.',
      'openreverse_update_surface_catalog_candidate',
      manager,
    ),
    createSessionMutationTool(
      'openreverse_finalize_review',
      'Persist one review assessment into runtime-owned review artifacts.',
      'openreverse_finalize_review',
      manager,
    ),
    createSessionMutationTool(
      'openreverse_finalize_session',
      'Finalize one session into runtime-owned disposition, bundle, and artifact index outputs.',
      'openreverse_finalize_session',
      manager,
    ),
    analysisTextTool,
    analysisJsonTool,
  ])
}
