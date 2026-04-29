import { z } from 'zod'

export const networkCapabilityTargetClassSchema = z.enum([
  'desktop_api_client',
  'repo_owned_requester',
  'opaque_desktop_app',
])

export const networkCapabilityEndpointClassSchema = z.enum([
  'same_host_http',
  'remote_http',
])

export const networkCapabilityLaneAdviceStatusSchema = z.enum([
  'authoritative',
  'best_effort',
  'unsupported_or_unverified',
])

export const networkCapabilityEvidenceScopeSchema = z.enum([
  'single_target_instance',
  'target_class',
])

const networkCapabilityLaneEntrySchema = z.object({
  status: networkCapabilityLaneAdviceStatusSchema,
  reason_codes: z.array(z.string()).default([]),
}).strict()

export const networkCapabilityAdviceSourceKindSchema = z.enum([
  'harness_calibration',
  'bundled_bootstrap_advice',
])

function rankLaneStatus(status) {
  switch (status) {
    case 'authoritative':
      return 3
    case 'best_effort':
      return 2
    case 'unsupported_or_unverified':
    default:
      return 1
  }
}

export const networkCapabilityAdviceSchema = z.object({
  advice_id: z.string(),
  target_class: networkCapabilityTargetClassSchema,
  endpoint_class: networkCapabilityEndpointClassSchema,
  recommended_lane: z.enum(['proxy', 'local']).nullable().optional(),
  evidence_scope: networkCapabilityEvidenceScopeSchema,
  instance_count: z.number().int().nonnegative(),
  source_targets: z.array(z.string()).default([]),
  source_session_ids: z.array(z.string()).default([]),
  lane_advice: z.object({
    proxy: networkCapabilityLaneEntrySchema.optional(),
    local: networkCapabilityLaneEntrySchema.optional(),
  }).strict(),
  evidence_refs: z.array(z.string()).default([]),
  source_kind: networkCapabilityAdviceSourceKindSchema,
  generated_at: z.string(),
  notes: z.string().optional(),
}).strict().superRefine((value, context) => {
  const proxyRank = value.lane_advice.proxy ? rankLaneStatus(value.lane_advice.proxy.status) : 0
  const localRank = value.lane_advice.local ? rankLaneStatus(value.lane_advice.local.status) : 0
  const strongestRank = Math.max(proxyRank, localRank)
  const strongestLanes = [
    ...(proxyRank === strongestRank && strongestRank > 1 ? ['proxy'] : []),
    ...(localRank === strongestRank && strongestRank > 1 ? ['local'] : []),
  ]

  if (value.source_kind === 'harness_calibration' && value.instance_count < 1) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['instance_count'],
      message: 'harness_calibration advice must report at least one calibrated instance.',
    })
  }

  if (value.source_kind === 'bundled_bootstrap_advice') {
    if (value.instance_count !== 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['instance_count'],
        message: 'bundled_bootstrap_advice must not claim calibrated instances.',
      })
    }
    if (value.source_targets.length > 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['source_targets'],
        message: 'bundled_bootstrap_advice must not claim concrete source targets.',
      })
    }
    if (value.source_session_ids.length > 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['source_session_ids'],
        message: 'bundled_bootstrap_advice must not claim calibration session ids.',
      })
    }
    if (value.evidence_refs.length > 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['evidence_refs'],
        message: 'bundled_bootstrap_advice must not claim canonical calibration evidence refs.',
      })
    }
  }

  if (value.recommended_lane == null) {
    if (strongestLanes.length === 1) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['recommended_lane'],
        message: 'recommended_lane must identify the uniquely strongest supported lane.',
      })
    }
    return
  }

  const recommendedEntry = value.lane_advice[value.recommended_lane]
  if (!recommendedEntry) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['recommended_lane'],
      message: 'recommended_lane must exist in lane_advice.',
    })
    return
  }

  const recommendedRank = rankLaneStatus(recommendedEntry.status)
  if (recommendedRank <= 1) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['recommended_lane'],
      message: 'recommended_lane must point to a supported lane, not unsupported_or_unverified.',
    })
  }

  if (strongestLanes.length !== 1 || strongestLanes[0] !== value.recommended_lane) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['recommended_lane'],
      message: 'recommended_lane must match the uniquely strongest lane_advice entry.',
    })
  }
})

export function buildNetworkCapabilityAdviceId(targetClass, endpointClass) {
  return `${targetClass}--${endpointClass}`
}

export function buildNetworkCapabilityAdviceResourceUri(targetClass, endpointClass) {
  return `openreverse://capabilities/network-advice/${targetClass}/${endpointClass}`
}

export function validateNetworkCapabilityAdvice(value) {
  return networkCapabilityAdviceSchema.parse(value)
}
