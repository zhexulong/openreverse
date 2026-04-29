import { z } from 'zod'

const routeDiagnosticOutcomeSchema = z.enum(['recovered', 'failed', 'not-attempted'])

export const routeDiagnosticSchema = z.object({
  diagnostic_id: z.string().min(1),
  route_id: z.string().min(1),
  category: z.enum(['broker-health', 'uia-fallback', 'lane-verdict', 'prehook-refusal']),
  primary_provider: z.string().min(1),
  fallback_provider: z.string().min(1).optional(),
  trigger_type: z.string().min(1),
  reason_code: z.string().min(1),
  reason_message: z.string().min(1),
  outcome: routeDiagnosticOutcomeSchema,
  fallback_outcome: routeDiagnosticOutcomeSchema.optional(),
  timestamp: z.string().min(1),
  evidence_refs: z.array(z.string()),
}).superRefine((value, ctx) => {
  if (value.category !== 'uia-fallback') {
    return
  }

  if (typeof value.fallback_provider !== 'string' || value.fallback_provider.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fallback_provider'],
      message: 'fallback_provider is required for uia-fallback diagnostics.',
    })
  }
  if (typeof value.fallback_outcome !== 'string' || value.fallback_outcome.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fallback_outcome'],
      message: 'fallback_outcome is required for uia-fallback diagnostics.',
    })
  }
})

export function validateRouteDiagnostic(value) {
  return routeDiagnosticSchema.parse(value)
}
