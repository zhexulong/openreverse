import { z } from 'zod'

export const supportedUiaActionTypes = [
  'focus_window',
  'uia_click',
  'uia_invoke',
  'uia_expand',
  'uia_select',
  'uia_activate_target',
  'uia_hotkey',
  'bounded_visual_click',
  'bounded_text_input',
  'uia_wait_window',
  'uia_set_value',
  'uia_get_value',
]

export const uiaBoundsJsonSchema = {
  type: 'object',
  required: ['x', 'y', 'width', 'height'],
  properties: {
    x: { type: 'number' },
    y: { type: 'number' },
    width: { type: 'number' },
    height: { type: 'number' },
  },
}

export const uiaSelectorJsonSchema = {
  type: 'object',
  properties: {
    process_name: { type: 'string' },
    scope_id: { type: 'string' },
    promote_scope: { type: 'boolean' },
    node_id: { type: 'string' },
    root: { type: 'string' },
    automation_id: { type: 'string' },
    name: { type: 'string' },
    role: { type: 'string' },
    bounds: uiaBoundsJsonSchema,
    timeout_ms: { type: 'number' },
  },
}

export const genericToolResultSchema = z.object({
  providerKind: z.string(),
  success: z.boolean().optional(),
  refusalReason: z.string().optional(),
  result: z.record(z.string(), z.unknown()).nullable().optional(),
  review: z.record(z.string(), z.unknown()).nullable().optional(),
  logs: z.array(z.any()).optional(),
})

export const uiaBoundsZodSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})

export const uiaSelectorZodSchema = z.object({
  process_name: z.string().optional(),
  scope_id: z.string().optional(),
  promote_scope: z.boolean().optional(),
  node_id: z.string().optional(),
  root: z.string().optional(),
  automation_id: z.string().optional(),
  name: z.string().optional(),
  role: z.string().optional(),
  bounds: uiaBoundsZodSchema.optional(),
  timeout_ms: z.number().optional(),
})

export const uiaActionTypeJsonSchema = {
  type: 'string',
  enum: supportedUiaActionTypes,
}

export const uiaActionTypeZodSchema = z.enum(supportedUiaActionTypes)

export const expectedPostconditionTemplateJsonSchema = {
  type: 'object',
  properties: {
    type: { type: 'string' },
    params: { type: 'object' },
  },
}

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
  riskClass: { type: 'string' },
}

const baseToolZodShape = {
  sessionId: z.string(),
  processName: z.string(),
  windowTitle: z.string().optional(),
  targetWindow: z.object({
    process_name: z.string().optional(),
    title: z.string().optional(),
    pid: z.string().optional(),
    hwnd: z.string().optional(),
  }).optional(),
  brokerEndpoint: z.string().optional(),
  riskClass: z.string().optional(),
}

export function createBaseToolJsonSchema(extraProperties = {}, required = []) {
  return {
    type: 'object',
    required: ['sessionId', 'processName', ...required],
    properties: {
      ...baseToolJsonProperties,
      ...extraProperties,
    },
  }
}

export function createBaseToolZodSchema(extraShape = {}) {
  return z.object({
    ...baseToolZodShape,
    ...extraShape,
  }).passthrough()
}
