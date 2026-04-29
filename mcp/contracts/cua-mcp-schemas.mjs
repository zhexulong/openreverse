import { z } from 'zod'

export const cuaToolNames = [
  'cua_click',
  'cua_double_click',
  'cua_drag',
  'cua_get_last_report',
  'cua_move',
  'cua_preflight',
  'cua_press_key',
  'cua_run_task',
  'cua_scroll',
  'cua_snapshot',
  'cua_type',
  'cua_wait_for',
]

export const cuaBoundsJsonSchema = {
  type: 'object',
  required: ['x', 'y', 'width', 'height'],
  properties: {
    x: { type: 'number' },
    y: { type: 'number' },
    width: { type: 'number' },
    height: { type: 'number' },
  },
}

export const cuaBoundsSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})

export const cuaRegionHintJsonSchema = {
  type: 'object',
  properties: {
    label: { type: 'string' },
    bounds: cuaBoundsJsonSchema,
  },
}

export const cuaRegionHintSchema = z.object({
  label: z.string().optional(),
  bounds: cuaBoundsSchema.optional(),
})

export const cuaVisualTargetJsonSchema = {
  type: 'object',
  properties: {
    text: { type: 'string' },
    description: { type: 'string' },
    roleHint: { type: 'string' },
    nearText: { type: 'string' },
    ordinal: { type: 'integer', minimum: 1 },
  },
  anyOf: [
    { required: ['text'] },
    { required: ['description'] },
    { required: ['nearText'] },
  ],
}

export const cuaVisualTargetSchema = z.object({
  text: z.string().optional(),
  description: z.string().optional(),
  roleHint: z.string().optional(),
  nearText: z.string().optional(),
  ordinal: z.number().int().positive().optional(),
}).refine(
  (value) => Boolean(value.text || value.description || value.nearText),
  'cuaVisualTarget requires text, description, or nearText',
)

export const cuaArtifactRefJsonSchema = {
  type: 'object',
  required: ['ref', 'kind'],
  properties: {
    ref: { type: 'string' },
    kind: {
      type: 'string',
      enum: ['screenshot', 'replay_trace', 'verifier_trace', 'run_report'],
    },
    label: { type: 'string' },
    mimeType: { type: 'string' },
  },
}

export const cuaArtifactRefSchema = z.object({
  ref: z.string(),
  kind: z.enum(['screenshot', 'replay_trace', 'verifier_trace', 'run_report']),
  label: z.string().optional(),
  mimeType: z.string().optional(),
})

export const cuaWarningSchema = z.object({
  code: z.string(),
  message: z.string(),
})

export const cuaForegroundWindowSchema = z.object({
  hwnd: z.string().nullable().optional(),
  pid: z.string().nullable().optional(),
  process_name: z.string().nullable().optional(),
  window_title: z.string().nullable().optional(),
}).passthrough()

const cuaTargetWindowSchema = z.object({
  process_name: z.string().optional(),
  title: z.string().optional(),
  pid: z.string().optional(),
  hwnd: z.string().optional(),
})

const baseToolJsonProperties = {
  sessionId: { type: 'string' },
  processName: { type: 'string' },
  windowTitle: { type: 'string' },
  targetWindow: {
    type: 'object',
    properties: {
      process_name: { type: 'string' },
      title: { type: 'string' },
      pid: { type: 'string' },
      hwnd: { type: 'string' },
    },
  },
  brokerEndpoint: { type: 'string' },
}

const baseToolZodShape = {
  sessionId: z.string(),
  processName: z.string().optional(),
  windowTitle: z.string().optional(),
  targetWindow: cuaTargetWindowSchema.optional(),
  brokerEndpoint: z.string().optional(),
}

export function createBaseCuaToolJsonSchema(extraProperties = {}, required = []) {
  return {
    type: 'object',
    required: ['sessionId', ...required],
    properties: {
      ...baseToolJsonProperties,
      ...extraProperties,
    },
  }
}

export function createSnapshotBoundCuaToolJsonSchema(extraProperties = {}, required = []) {
  return createBaseCuaToolJsonSchema(extraProperties, [...required, 'snapshotRef'])
}

export function createCuaTypeToolJsonSchema() {
  const inputSchema = createBaseCuaToolJsonSchema({
    target: cuaVisualTargetJsonSchema,
    snapshotRef: { type: 'string' },
    visualHint: { type: 'string' },
    regionHint: cuaRegionHintJsonSchema,
    text: { type: 'string' },
    clearFirst: { type: 'boolean' },
    timeoutMs: { type: 'number' },
    expectedPostcondition: { type: 'string' },
  }, ['text'])

  inputSchema.anyOf = [
    {
      required: ['text'],
      not: { required: ['target'] },
    },
    {
      required: ['text', 'target', 'snapshotRef'],
    },
  ]

  return inputSchema
}

export function createCuaScrollToolJsonSchema() {
  const inputSchema = createBaseCuaToolJsonSchema({
    snapshotRef: { type: 'string' },
    regionHint: cuaRegionHintJsonSchema,
    deltaX: { type: 'number' },
    deltaY: { type: 'number' },
    timeoutMs: { type: 'number' },
    expectedPostcondition: { type: 'string' },
  })

  inputSchema.anyOf = [
    { required: ['regionHint'] },
    { required: ['snapshotRef'] },
  ]

  return inputSchema
}

export function createCuaMoveToolJsonSchema() {
  const inputSchema = createSnapshotBoundCuaToolJsonSchema({
    target: cuaVisualTargetJsonSchema,
    snapshotRef: { type: 'string' },
    visualHint: { type: 'string' },
    regionHint: cuaRegionHintJsonSchema,
    timeoutMs: { type: 'number' },
    expectedPostcondition: { type: 'string' },
  })

  inputSchema.anyOf = [
    { required: ['target'] },
    { required: ['regionHint'] },
  ]

  return inputSchema
}

export function createCuaDragToolJsonSchema() {
  const inputSchema = createSnapshotBoundCuaToolJsonSchema({
    snapshotRef: { type: 'string' },
    sourceTarget: cuaVisualTargetJsonSchema,
    destinationTarget: cuaVisualTargetJsonSchema,
    sourceRegionHint: cuaRegionHintJsonSchema,
    destinationRegionHint: cuaRegionHintJsonSchema,
    timeoutMs: { type: 'number' },
    expectedPostcondition: { type: 'string' },
  })

  inputSchema.allOf = [
    {
      anyOf: [
        { required: ['sourceTarget'] },
        { required: ['sourceRegionHint'] },
      ],
    },
    {
      anyOf: [
        { required: ['destinationTarget'] },
        { required: ['destinationRegionHint'] },
      ],
    },
  ]

  return inputSchema
}

export function createCuaWaitForToolJsonSchema() {
  const inputSchema = createBaseCuaToolJsonSchema({
    snapshotRef: { type: 'string' },
    condition: cuaWaitConditionJsonSchema,
    timeoutMs: { type: 'number' },
    pollIntervalMs: { type: 'number' },
  }, ['condition'])

  inputSchema.anyOf = [
    {
      properties: {
        condition: {
          type: 'object',
          properties: {
            type: { enum: ['text_appears', 'text_disappears', 'window_title_contains'] },
          },
          required: ['type'],
        },
      },
    },
    {
      required: ['snapshotRef'],
      properties: {
        condition: {
          type: 'object',
          properties: {
            type: { enum: ['visual_target_appears', 'visual_target_disappears', 'region_stable'] },
          },
          required: ['type'],
        },
      },
    },
  ]

  return inputSchema
}

export function createBaseCuaToolZodSchema(extraShape = {}) {
  return z.object({
    ...baseToolZodShape,
    ...extraShape,
  }).passthrough()
}

export const cuaActionResultSchema = z.object({
  state_label: z.string(),
  action_kind: z.string(),
  target_summary: z.string().nullable().optional(),
  artifacts: z.array(cuaArtifactRefSchema),
  warnings: z.array(cuaWarningSchema),
  verification_state: z.enum(['not_checked', 'verified_true', 'verified_false', 'verification_inconclusive']),
  perception_error_code: z.string().nullable().optional(),
  execution_error_code: z.string().nullable().optional(),
  verification_error_code: z.string().nullable().optional(),
  verification_basis: z.enum(['report', 'verifier_trace', 'none']),
  report_ref: z.string().nullable().optional(),
  replay_ref: z.string().nullable().optional(),
  verifier_ref: z.string().nullable().optional(),
  observation_ref: z.string().nullable(),
  observation_origin: z.enum(['bound', 'one_shot_fresh']).nullable(),
  verification_refreshed: z.boolean(),
  foreground_before: cuaForegroundWindowSchema.nullable().optional(),
  foreground_after: cuaForegroundWindowSchema.nullable().optional(),
  target_activation_reason: z.string().nullable().optional(),
  target_resolved: z.boolean().nullable().optional(),
  target_activated: z.boolean().nullable().optional(),
  action_executed: z.boolean().nullable().optional(),
  goal_state: z.enum(['achieved', 'not_achieved', 'inconclusive', 'refused']).nullable().optional(),
  goal_summary: z.string().nullable().optional(),
  primary_evidence_ref: z.string().nullable().optional(),
  focused_target: z.record(z.string(), z.unknown()).nullable().optional(),
  focus_evidence_ref: z.string().nullable().optional(),
  summary: z.record(z.string(), z.unknown()).nullable().optional(),
})

export const cuaSnapshotResultSchema = z.object({
  state_label: z.string(),
  snapshot_ref: z.string(),
  artifacts: z.array(cuaArtifactRefSchema),
  viewport: z.record(z.string(), z.unknown()).nullable().optional(),
  focused_target: z.record(z.string(), z.unknown()).nullable().optional(),
  summary: z.record(z.string(), z.unknown()).nullable().optional(),
})

export const cuaToolEnvelopeSchema = z.object({
  providerKind: z.string(),
  success: z.boolean().optional(),
  refusalReason: z.string().optional(),
  result: z.record(z.string(), z.unknown()).nullable().optional(),
  review: z.record(z.string(), z.unknown()).nullable().optional(),
  logs: z.array(z.any()).optional(),
})

const textMatchSchema = z.enum(['contains', 'exact'])

const textAppearsConditionSchema = z.object({
  type: z.literal('text_appears'),
  text: z.string(),
  match: textMatchSchema.optional(),
  regionHint: cuaRegionHintSchema.optional(),
})

const textDisappearsConditionSchema = z.object({
  type: z.literal('text_disappears'),
  text: z.string(),
  match: textMatchSchema.optional(),
  regionHint: cuaRegionHintSchema.optional(),
})

const windowTitleContainsConditionSchema = z.object({
  type: z.literal('window_title_contains'),
  text: z.string(),
})

const visualTargetAppearsConditionSchema = z.object({
  type: z.literal('visual_target_appears'),
  target: cuaVisualTargetSchema,
  regionHint: cuaRegionHintSchema.optional(),
})

const visualTargetDisappearsConditionSchema = z.object({
  type: z.literal('visual_target_disappears'),
  target: cuaVisualTargetSchema,
  regionHint: cuaRegionHintSchema.optional(),
})

const regionStableConditionSchema = z.object({
  type: z.literal('region_stable'),
  regionHint: cuaRegionHintSchema,
  stableDurationMs: z.number().int().positive(),
})

export const cuaWaitConditionSchema = z.discriminatedUnion('type', [
  textAppearsConditionSchema,
  textDisappearsConditionSchema,
  windowTitleContainsConditionSchema,
  visualTargetAppearsConditionSchema,
  visualTargetDisappearsConditionSchema,
  regionStableConditionSchema,
])

export const cuaWaitConditionJsonSchema = {
  oneOf: [
    {
      type: 'object',
      required: ['type', 'text'],
      properties: {
        type: { const: 'text_appears' },
        text: { type: 'string' },
        match: { type: 'string', enum: ['contains', 'exact'] },
        regionHint: cuaRegionHintJsonSchema,
      },
    },
    {
      type: 'object',
      required: ['type', 'text'],
      properties: {
        type: { const: 'text_disappears' },
        text: { type: 'string' },
        match: { type: 'string', enum: ['contains', 'exact'] },
        regionHint: cuaRegionHintJsonSchema,
      },
    },
    {
      type: 'object',
      required: ['type', 'text'],
      properties: {
        type: { const: 'window_title_contains' },
        text: { type: 'string' },
      },
    },
    {
      type: 'object',
      required: ['type', 'target'],
      properties: {
        type: { const: 'visual_target_appears' },
        target: cuaVisualTargetJsonSchema,
        regionHint: cuaRegionHintJsonSchema,
      },
    },
    {
      type: 'object',
      required: ['type', 'target'],
      properties: {
        type: { const: 'visual_target_disappears' },
        target: cuaVisualTargetJsonSchema,
        regionHint: cuaRegionHintJsonSchema,
      },
    },
    {
      type: 'object',
      required: ['type', 'regionHint', 'stableDurationMs'],
      properties: {
        type: { const: 'region_stable' },
        regionHint: cuaRegionHintJsonSchema,
        stableDurationMs: { type: 'integer', minimum: 1 },
      },
    },
  ],
}
