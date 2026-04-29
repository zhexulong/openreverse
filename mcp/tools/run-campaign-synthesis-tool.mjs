import { runCampaignSynthesis } from '../../orchestration/runtime/run-campaign-synthesis.mjs'
import path from 'node:path'

import { createArtifactStore } from '../../evidence/store/artifact-store.mjs'
import { createSessionMutationRuntime } from '../../orchestration/runtime/session-mutation-runtime.mjs'

export function createRunCampaignSynthesisTool(options = {}) {
  const artifactsRoot = options.artifactsRoot ?? path.join(process.cwd(), 'artifacts')

  return {
    name: 'run_campaign_synthesis',
    description: 'Produce and persist the current campaign-level synthesis summary and model refs for one target.',
    inputSchema: {
      type: 'object',
      required: ['campaignId', 'targetRef'],
      properties: {
        sessionId: { type: 'string' },
        campaignId: { type: 'string' },
        targetRef: {
          type: 'object',
          required: ['target_class', 'target_identity', 'target_version'],
          properties: {
            target_class: { type: 'string' },
            target_identity: { type: 'string' },
            target_version: { type: 'string' },
          },
          additionalProperties: false,
        },
        promotedKnowledgeRefs: {
          type: 'array',
          items: { type: 'string' },
        },
      },
      additionalProperties: false,
    },
    async execute(input = {}) {
      const result = typeof input.sessionId === 'string' && input.sessionId.length > 0
        ? await (async () => {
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
          return runtime.runCampaignSynthesis({
            campaignId: input.campaignId,
            targetRef: input.targetRef,
            promotedKnowledgeRefs: input.promotedKnowledgeRefs ?? [],
          })
        })()
        : await runCampaignSynthesis({
          campaignId: input.campaignId,
          targetRef: input.targetRef,
          promotedKnowledgeRefs: input.promotedKnowledgeRefs ?? [],
          artifactsRoot,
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
