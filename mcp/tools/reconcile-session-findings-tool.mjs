import path from 'node:path'

import { createArtifactStore } from '../../evidence/store/artifact-store.mjs'
import { createSessionMutationRuntime } from '../../orchestration/runtime/session-mutation-runtime.mjs'

export function createReconcileSessionFindingsTool(options = {}) {
  const artifactsRoot = options.artifactsRoot ?? path.join(process.cwd(), 'artifacts')

  return {
    name: 'reconcile_session_findings',
    description: 'Reconcile one closed discovery session into formal reconciliation decisions and promoted knowledge deltas.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'campaignId'],
      properties: {
        sessionId: { type: 'string' },
        campaignId: { type: 'string' },
        reviewerKind: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(input = {}) {
      const store = await createArtifactStore({
        artifactsRoot,
        sessionId: input.sessionId,
      })
      const runtime = createSessionMutationRuntime({
        store,
        sessionId: input.sessionId,
        providerKind: 'session-mutation-runtime',
        rehydrate: true,
      })
      const result = await runtime.reconcileSessionFindings({
        campaignId: input.campaignId,
        reviewerKind: input.reviewerKind,
      })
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
