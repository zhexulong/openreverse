import { ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import {
  createBaseToolZodSchema,
  genericToolResultSchema,
  uiaActionTypeZodSchema,
  uiaSelectorZodSchema,
} from '../contracts/uia-mcp-schemas.mjs'
import {
  createBaseCuaToolZodSchema,
  cuaRegionHintSchema,
  cuaToolEnvelopeSchema,
  cuaVisualTargetSchema,
  cuaWaitConditionSchema,
} from '../contracts/cua-mcp-schemas.mjs'
import {
  createBaseNetworkToolZodSchema,
  createNetworkToolEnvelopeSchema,
  networkCaptureScopeSchema,
  networkFlowDetailSchema,
  networkFlowListResultSchema,
  networkFlowViewSummarySchema,
  networkToolEnvelopeSchema,
} from '../contracts/network-mcp-schemas.mjs'
import { sessionMutationToolSchemas } from '../../orchestration/runtime/session-mutation-intent-schemas.mjs'

function jsonToolResult(structuredContent) {
  return {
    content: [{ type: 'text', text: JSON.stringify(structuredContent, null, 2) }],
    structuredContent,
  }
}

function validateToolInput(server, name, input = {}) {
  const definition = server?._registeredTools?.[name]
  const inputSchema = definition?.inputSchema

  if (!inputSchema || typeof inputSchema.safeParse !== 'function') {
    return input
  }

  const parsed = inputSchema.safeParse(input)
  if (parsed.success) {
    return parsed.data
  }

  const details = parsed.error.issues
    .map((issue) => {
      const path = issue.path?.length ? issue.path.join('.') : 'input'
      return `${path}: ${issue.message}`
    })
    .join('; ')
  const error = new Error(`Invalid input for ${name}: ${details}`)
  error.code = 'invalid_tool_input'
  error.issues = parsed.error.issues
  throw error
}

function snapshotBoundSchema(extraShape = {}) {
  return createBaseCuaToolZodSchema(extraShape).superRefine((value, ctx) => {
    if (!value.snapshotRef) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'snapshotRef is required for this tool.',
        path: ['snapshotRef'],
      })
    }
  })
}

function typeInputSchema() {
  return createBaseCuaToolZodSchema({
    target: cuaVisualTargetSchema.optional(),
    snapshotRef: z.string().optional(),
    visualHint: z.string().optional(),
    regionHint: cuaRegionHintSchema.optional(),
    text: z.string(),
    clearFirst: z.boolean().optional(),
    timeoutMs: z.number().optional(),
    expectedPostcondition: z.string().optional(),
  }).superRefine((value, ctx) => {
    if (value.target && !value.snapshotRef) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'snapshotRef is required when target is provided.',
        path: ['snapshotRef'],
      })
    }
  })
}

function scrollInputSchema() {
  return createBaseCuaToolZodSchema({
    snapshotRef: z.string().optional(),
    regionHint: cuaRegionHintSchema.optional(),
    deltaX: z.number().optional(),
    deltaY: z.number().optional(),
    timeoutMs: z.number().optional(),
    expectedPostcondition: z.string().optional(),
  }).superRefine((value, ctx) => {
    if (!value.regionHint && !value.snapshotRef) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'snapshotRef is required when regionHint is absent.',
        path: ['snapshotRef'],
      })
    }
  })
}

function moveInputSchema() {
  return snapshotBoundSchema({
    target: cuaVisualTargetSchema.optional(),
    snapshotRef: z.string(),
    visualHint: z.string().optional(),
    regionHint: cuaRegionHintSchema.optional(),
    timeoutMs: z.number().optional(),
    expectedPostcondition: z.string().optional(),
  }).superRefine((value, ctx) => {
    if (!value.target && !value.regionHint) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'target or regionHint is required for cua_move.',
        path: ['target'],
      })
    }
  })
}

function dragInputSchema() {
  return snapshotBoundSchema({
    snapshotRef: z.string(),
    sourceTarget: cuaVisualTargetSchema.optional(),
    destinationTarget: cuaVisualTargetSchema.optional(),
    sourceRegionHint: cuaRegionHintSchema.optional(),
    destinationRegionHint: cuaRegionHintSchema.optional(),
    timeoutMs: z.number().optional(),
    expectedPostcondition: z.string().optional(),
  }).superRefine((value, ctx) => {
    if (!value.sourceTarget && !value.sourceRegionHint) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'sourceTarget or sourceRegionHint is required for cua_drag.',
        path: ['sourceTarget'],
      })
    }
    if (!value.destinationTarget && !value.destinationRegionHint) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'destinationTarget or destinationRegionHint is required for cua_drag.',
        path: ['destinationTarget'],
      })
    }
  })
}

function waitForInputSchema() {
  return createBaseCuaToolZodSchema({
    snapshotRef: z.string().optional(),
    condition: cuaWaitConditionSchema,
    timeoutMs: z.number().optional(),
    pollIntervalMs: z.number().optional(),
  }).superRefine((value, ctx) => {
    const boundTypes = new Set(['visual_target_appears', 'visual_target_disappears', 'region_stable'])
    if (boundTypes.has(value.condition?.type) && !value.snapshotRef) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'snapshotRef is required for this wait condition.',
        path: ['snapshotRef'],
      })
    }
  })
}

export function createBrokerHealthCheck(options = {}) {
  if (typeof options.healthCheck === 'function') {
    return options.healthCheck
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  return async (handle, input = {}) => {
    const endpoint = handle?.endpoint ?? input.endpoint
    if (!endpoint) {
      return true
    }
    if (!fetchImpl) {
      throw new Error('A fetch implementation is required for broker health checks.')
    }

    const response = await fetchImpl(`${endpoint}/health`)
    if (!response.ok) {
      throw new Error(`Broker health check failed with status ${response.status}`)
    }
    return true
  }
}

export function registerUiaTools(server, registry) {
  const register = (name, title, description, inputSchema) => {
    server.registerTool(
      name,
      {
        title,
        description,
        inputSchema,
        outputSchema: genericToolResultSchema,
      },
      async (input) => jsonToolResult(await registry.callTool(name, input)),
    )
  }

  register(
    'uia_focus_window',
    'UIA Focus Window',
    'Bring the target application window to the foreground through the UIA lane.',
    createBaseToolZodSchema(),
  )

  register(
    'uia_screenshot',
    'UIA Screenshot',
    'Capture the current target window as a UIA-grounded screenshot observation.',
    createBaseToolZodSchema({
      includeFocusedElement: z.boolean().optional(),
    }),
  )

  register(
    'uia_snapshot',
    'UIA Snapshot',
    'Capture screenshot metadata and enumerated controls for the current target window.',
    createBaseToolZodSchema({
      includeFocusedElement: z.boolean().optional(),
    }),
  )

  register(
    'uia_click',
    'UIA Click',
    'Invoke a grounded UIA control such as a button or menu item.',
    createBaseToolZodSchema({
      selector: uiaSelectorZodSchema,
      expectedPostcondition: z.string().optional(),
    }),
  )

  register(
    'uia_expand',
    'UIA Expand',
    'Expand or collapse a grounded UIA expandable control.',
    createBaseToolZodSchema({
      selector: uiaSelectorZodSchema,
      expectedPostcondition: z.string().optional(),
    }),
  )

  register(
    'uia_select',
    'UIA Select',
    'Select a grounded UIA list or option item.',
    createBaseToolZodSchema({
      selector: uiaSelectorZodSchema,
      expectedPostcondition: z.string().optional(),
    }),
  )

  register(
    'uia_activate',
    'UIA Activate',
    'Activate a grounded UIA control through invoke or an explicit activation hotkey.',
    createBaseToolZodSchema({
      selector: uiaSelectorZodSchema,
      keys: z.array(z.string()).optional(),
      expectedPostcondition: z.string().optional(),
    }),
  )

  register(
    'uia_fill',
    'UIA Fill',
    'Set the value of a grounded UIA value/edit control.',
    createBaseToolZodSchema({
      selector: uiaSelectorZodSchema,
      text: z.string(),
    }),
  )

  register(
    'uia_press_key',
    'UIA Press Key',
    'Send a bounded keyboard shortcut to the target window.',
    createBaseToolZodSchema({
      keys: z.array(z.string()),
    }),
  )

  register(
    'uia_wait_for_window',
    'UIA Wait For Window',
    'Wait for a grounded modal or root window context to become available.',
    createBaseToolZodSchema({
      selector: uiaSelectorZodSchema,
    }),
  )

  register(
    'uia_get_value',
    'UIA Get Value',
    'Read the current value of a grounded UIA value/edit control.',
    createBaseToolZodSchema({
      selector: uiaSelectorZodSchema,
    }),
  )

  server.registerTool(
    'uia_capture_window',
    {
      title: 'UIA Capture Window',
      description: 'Capture the current target window through the UIA lane and return the raw grounded broker result.',
      inputSchema: createBaseToolZodSchema({
        includeFocusedElement: z.boolean().optional(),
      }),
      outputSchema: genericToolResultSchema,
    },
    async (input) => jsonToolResult(await registry.callTool('uia_capture_window', input)),
  )

  server.registerTool(
    'uia_enumerate_controls',
    {
      title: 'UIA Enumerate Controls',
      description: 'Enumerate the current target window accessibility tree through the UIA lane.',
      inputSchema: createBaseToolZodSchema(),
      outputSchema: genericToolResultSchema,
    },
    async (input) => jsonToolResult(await registry.callTool('uia_enumerate_controls', input)),
  )

  server.registerTool(
    'uia_execute_action',
    {
      title: 'UIA Execute Action',
      description: 'Execute one grounded UIA action against the target window.',
      inputSchema: createBaseToolZodSchema({
        payload: z.record(z.string(), z.unknown()),
      }),
      outputSchema: genericToolResultSchema,
    },
    async (input) => jsonToolResult(await registry.callTool('uia_execute_action', input)),
  )

  server.registerTool(
    'uia_resolve_target',
    {
      title: 'UIA Resolve Target',
      description: 'Resolve one grounded UIA target selector against the current accessibility tree.',
      inputSchema: createBaseToolZodSchema({
        selector: uiaSelectorZodSchema,
        visualHint: z.string().optional(),
      }),
      outputSchema: genericToolResultSchema,
    },
    async (input) => jsonToolResult(await registry.callTool('uia_resolve_target', input)),
  )

  server.registerTool(
    'uia_explain_action_plan',
    {
      title: 'UIA Explain Action Plan',
      description: 'Render a deterministic dry-run explanation for one grounded UIA action.',
      inputSchema: createBaseToolZodSchema({
        actionType: uiaActionTypeZodSchema,
        selector: uiaSelectorZodSchema.optional(),
        operationFamily: z.string().optional(),
        helperName: z.string().optional(),
        expectedPostcondition: z.string().optional(),
      }),
      outputSchema: genericToolResultSchema,
    },
    async (input) => jsonToolResult(await registry.callTool('uia_explain_action_plan', input)),
  )

  server.registerTool(
    'uia_verify_postcondition',
    {
      title: 'UIA Verify Postcondition',
      description: 'Verify one postcondition through the UIA lane for the target window.',
      inputSchema: createBaseToolZodSchema({
        payload: z.record(z.string(), z.unknown()),
      }),
      outputSchema: genericToolResultSchema,
    },
    async (input) => jsonToolResult(await registry.callTool('uia_verify_postcondition', input)),
  )
}

export function registerCuaTools(server, registry) {
  const register = (name, title, description, inputSchema) => {
    server.registerTool(
      name,
      {
        title,
        description,
        inputSchema,
        outputSchema: cuaToolEnvelopeSchema,
      },
      async (input) => jsonToolResult(await registry.callTool(name, input)),
    )
  }

  register(
    'cua_snapshot',
    'CUA Snapshot',
    'Capture one CUA observation snapshot for the current target window.',
    createBaseCuaToolZodSchema({
      regionHint: cuaRegionHintSchema.optional(),
      timeoutMs: z.number().optional(),
    }),
  )

  register(
    'cua_click',
    'CUA Click',
    'Click one visual target through the OpenReverse CUA lane.',
    snapshotBoundSchema({
      target: cuaVisualTargetSchema,
      snapshotRef: z.string(),
      visualHint: z.string().optional(),
      regionHint: cuaRegionHintSchema.optional(),
      button: z.enum(['left', 'right', 'middle']).optional(),
      timeoutMs: z.number().optional(),
      expectedPostcondition: z.string().optional(),
    }),
  )

  register(
    'cua_double_click',
    'CUA Double Click',
    'Double-click one visual target through the OpenReverse CUA lane.',
    snapshotBoundSchema({
      target: cuaVisualTargetSchema,
      snapshotRef: z.string(),
      visualHint: z.string().optional(),
      regionHint: cuaRegionHintSchema.optional(),
      button: z.enum(['left', 'right', 'middle']).optional(),
      timeoutMs: z.number().optional(),
      expectedPostcondition: z.string().optional(),
    }),
  )

  register(
    'cua_type',
    'CUA Type',
    'Type text through the OpenReverse CUA lane, optionally grounded to one visual target. Multiline text is allowed but returns a warning because newline handling is not a guaranteed submit or execute semantic.',
    typeInputSchema(),
  )

  register(
    'cua_preflight',
    'CUA Preflight',
    'Read the effective OpenReverse CUA runtime readiness and contract metadata for this server instance.',
    z.object({
      sessionId: z.string().optional(),
      processName: z.string().optional(),
      windowTitle: z.string().optional(),
      targetWindow: z.object({
        process_name: z.string().optional(),
        title: z.string().optional(),
        pid: z.string().optional(),
        hwnd: z.string().optional(),
      }).optional(),
      brokerEndpoint: z.string().optional(),
    }).passthrough(),
  )

  register(
    'cua_press_key',
    'CUA Press Key',
    'Send a bounded keyboard shortcut through the OpenReverse CUA lane.',
    createBaseCuaToolZodSchema({
      snapshotRef: z.string().optional(),
      keys: z.array(z.string()),
      timeoutMs: z.number().optional(),
      expectedPostcondition: z.string().optional(),
    }),
  )

  register(
    'cua_scroll',
    'CUA Scroll',
    'Scroll a bounded visual region or snapshot-bound target window through the OpenReverse CUA lane.',
    scrollInputSchema(),
  )

  register(
    'cua_move',
    'CUA Move',
    'Move the pointer to one visual target or region through the OpenReverse CUA lane.',
    moveInputSchema(),
  )

  register(
    'cua_drag',
    'CUA Drag',
    'Drag between visual targets through the OpenReverse CUA lane.',
    dragInputSchema(),
  )

  register(
    'cua_wait_for',
    'CUA Wait For',
    'Wait for one visual condition through the OpenReverse CUA lane.',
    waitForInputSchema(),
  )

  register(
    'cua_run_task',
    'CUA Run Task',
    'Run one bounded fallback visual task through the OpenReverse CUA lane when the atomic tool surface is insufficient.',
    createBaseCuaToolZodSchema({
      goal: z.string(),
      stepBudget: z.number().optional(),
      timeoutMs: z.number().optional(),
    }),
  )

  server.registerTool(
    'cua_get_last_report',
    {
      title: 'CUA Get Last Report',
      description: 'Read the latest persisted normalized CUA report for a session.',
      inputSchema: z.object({
        sessionId: z.string(),
      }),
      outputSchema: cuaToolEnvelopeSchema,
    },
    async (input) => jsonToolResult(await registry.callTool('cua_get_last_report', input)),
  )
}

export function registerNetworkTools(server, registry) {
  const register = (name, title, description, inputSchema, outputSchema = networkToolEnvelopeSchema) => {
    server.registerTool(
      name,
      {
        title,
        description,
        inputSchema,
        outputSchema,
      },
      async (input) => jsonToolResult(await registry.callTool(name, input)),
    )
  }

  register(
    'network_preflight',
    'Network Preflight',
    'Read the live readiness and health verdict for one network capture lane without triggering prepare, UAC, or capture startup.',
    z.object({
      sessionId: z.string().optional(),
      scope: networkCaptureScopeSchema.optional(),
      timeoutMs: z.number().optional(),
    }).passthrough(),
  )

  register(
    'network_prepare_local_capture',
    'Network Prepare Local Capture',
    'Prepare the local network capture lane before network_start_local_capture. This is the explicit prewarm/readiness path for elevation-sensitive runtimes.',
    createBaseNetworkToolZodSchema({
      timeoutMs: z.number().optional(),
    }),
  )

  register(
    'network_start_local_capture',
    'Network Start Local Capture',
    'Start one session-scoped local capture for one target process on the capture worker host. This is the advanced path and may require elevation.',
    createBaseNetworkToolZodSchema({
      scope: networkCaptureScopeSchema.optional(),
      timeoutMs: z.number().optional(),
    }),
  )

  register(
    'network_start_proxy_capture',
    'Network Start Proxy Capture',
    'Start one session-scoped proxy capture and return the loopback proxy endpoint the client must use explicitly.',
    createBaseNetworkToolZodSchema({
      scope: networkCaptureScopeSchema.optional(),
      timeoutMs: z.number().optional(),
    }),
  )

  register(
    'network_start_capture',
    'Network Start Capture',
    'Start one session-scoped network capture through the default proxy path. This is a stable compatibility alias for network_start_proxy_capture.',
    createBaseNetworkToolZodSchema({
      scope: networkCaptureScopeSchema.optional(),
      timeoutMs: z.number().optional(),
    }),
  )

  register(
    'network_stop_capture',
    'Network Stop Capture',
    'Stop one active session-scoped network capture and flush persisted artifacts.',
    createBaseNetworkToolZodSchema(),
  )

  register(
    'network_status',
    'Network Status',
    'Read the current or most recent network capture status for a session.',
    createBaseNetworkToolZodSchema(),
  )

  register(
    'network_list_requests',
    'Network List Requests',
    'List network requests for one capture with bounded filtering. Omission-path reads use the latest persisted capture; explicit captureId may read active capture state.',
    createBaseNetworkToolZodSchema({
      hostContains: z.string().optional(),
      pathContains: z.string().optional(),
      method: z.string().optional(),
      statusCode: z.number().int().optional(),
      limit: z.number().int().positive().optional(),
    }),
  )

  register(
    'network_list_flows',
    'Network List Flows',
    'List network flows for one capture with bounded filtering. Omission-path reads use the latest persisted capture; explicit captureId may read active capture state.',
    createBaseNetworkToolZodSchema({
      hostContains: z.string().optional(),
      protocol: z.string().optional(),
      direction: z.string().optional(),
      limit: z.number().int().positive().optional(),
    }),
    createNetworkToolEnvelopeSchema(networkFlowListResultSchema),
  )

  register(
    'network_get_request',
    'Network Get Request',
    'Read one network request and response detail for a capture. Explicit captureId may read active capture state.',
    createBaseNetworkToolZodSchema({
      captureId: z.string(),
      requestId: z.string(),
    }),
  )

  register(
    'network_get_flow',
    'Network Get Flow',
    'Read one network flow detail for a capture. This tool requires explicit captureId and flowId; explicit captureId may read active capture state.',
    createBaseNetworkToolZodSchema({
      captureId: z.string(),
      flowId: z.string(),
    }),
    createNetworkToolEnvelopeSchema(networkFlowDetailSchema),
  )

  register(
    'network_get_summary',
    'Network Get Summary',
    'Read the summary view for one network capture. Omission-path reads use the latest persisted capture; explicit captureId may read active capture state.',
    createBaseNetworkToolZodSchema(),
  )

  register(
    'network_get_flow_summary',
    'Network Get Flow Summary',
    'Read the flow summary view for one network capture. Omission-path reads use the latest persisted capture; explicit captureId may read active capture state.',
    createBaseNetworkToolZodSchema(),
    createNetworkToolEnvelopeSchema(networkFlowViewSummarySchema),
  )

  register(
    'network_export_har',
    'Network Export HAR',
    'Read or export the HAR artifact for one persisted network capture.',
    createBaseNetworkToolZodSchema(),
  )

  register(
    'network_get_last_report',
    'Network Get Last Report',
    'Read the latest persisted normalized network capture report for a session.',
    createBaseNetworkToolZodSchema(),
  )

  register(
    'network_get_last_flow_report',
    'Network Get Last Flow Report',
    'Read the latest persisted normalized network flow report for a session.',
    createBaseNetworkToolZodSchema(),
  )
}

export function registerSessionMutationTools(server, registry) {
  const register = (name, title, description, inputSchema = sessionMutationToolSchemas[name]) => {
    server.registerTool(
      name,
      {
        title,
        description,
        inputSchema,
        outputSchema: genericToolResultSchema,
      },
      async (input) => jsonToolResult(await registry.callTool(name, input)),
    )
  }

  register(
    'openreverse_start_session',
    'OpenReverse Start Session',
    'Persist the runtime-owned run contract for one discovery or verification session.',
  )
  register(
    'openreverse_record_preflight',
    'OpenReverse Record Preflight',
    'Persist the runtime-owned preflight verdict for one session.',
  )
  register(
    'openreverse_record_observation',
    'OpenReverse Record Observation',
    'Compatibility ingestion surface: persist a grounded observation payload into runtime-owned evidence without using the runtime-owned main execution path.',
  )
  register(
    'openreverse_execute_action',
    'OpenReverse Execute Action',
    'Compatibility ingestion surface: persist an action intent checkpoint without invoking the runtime-owned main execution path.',
  )
  register(
    'openreverse_record_verified_transition',
    'OpenReverse Record Verified Transition',
    'Compatibility ingestion surface: persist a verified transition intent and refresh verification ledgers without acting as the runtime-owned main transition path.',
  )
  register(
    'openreverse_record_claim_assessment',
    'OpenReverse Record Claim Assessment',
    'Persist one claim assessment and refresh verification ledgers.',
  )
  register(
    'openreverse_record_discovery_finding',
    'OpenReverse Record Discovery Finding',
    'Persist one discovery finding into session truth and refresh discovery ledgers.',
  )
  register(
    'openreverse_review_discovery_finding',
    'OpenReverse Review Discovery Finding',
    'Persist one promotion decision and optionally promote a discovery finding into target knowledge.',
  )
  register(
    'openreverse_upsert_target_workflow',
    'OpenReverse Upsert Target Workflow',
    'Persist one runtime-owned Layer C workflow companion entry and keep target knowledge companions aligned.',
  )
  register(
    'openreverse_upsert_target_design_hypothesis',
    'OpenReverse Upsert Target Design Hypothesis',
    'Persist one runtime-owned Layer C design hypothesis companion entry and keep target knowledge companions aligned.',
  )
  register(
    'openreverse_update_surface_catalog_candidate',
    'OpenReverse Update Surface Catalog Candidate',
    'Persist one queue-review update for a surface catalog candidate and advance its lifecycle state.',
  )
  register(
    'openreverse_finalize_review',
    'OpenReverse Finalize Review',
    'Persist one review assessment into runtime-owned review artifacts.',
  )
  register(
    'openreverse_finalize_session',
    'OpenReverse Finalize Session',
    'Finalize one session into runtime-owned disposition, bundle, and artifact index outputs.',
  )
  register(
    'openreverse_write_analysis_text',
    'OpenReverse Write Analysis Text',
    'Write one agent-authored text artifact under analysis/ for the current session.',
    z.object({
      sessionId: z.string(),
      relativePath: z.string(),
      contents: z.string(),
      description: z.string().optional(),
    }),
  )
  register(
    'openreverse_write_analysis_json',
    'OpenReverse Write Analysis Json',
    'Write one agent-authored JSON artifact under analysis/ for the current session.',
    z.object({
      sessionId: z.string(),
      relativePath: z.string(),
      contents: z.unknown(),
      description: z.string().optional(),
    }),
  )
}

export function registerFacadeOnlyTools(server, registry) {
  const discoveryTargetHintSchema = z.object({
    process_name: z.string().optional(),
    window_title: z.string().optional(),
    target_description: z.string().optional(),
  }).strict()
  const discoveryObjectiveSketchSchema = z.object({
    objective_family: z.string(),
    summary: z.string(),
  }).strict()
  const discoveryBudgetSchema = z.object({
    max_steps: z.number().optional(),
    max_idle_revisits: z.number().optional(),
  }).strict()
  const discoveryKnowledgeRefSchema = z.object({
    target_class: z.string(),
    target_identity: z.string(),
    target_version: z.string(),
  }).strict()

  server.registerTool(
    'capture_network_evidence',
    {
      title: 'Capture Network Evidence',
      description: 'Capture normalized outbound network evidence for a target process and return supporting evidence summaries.',
      inputSchema: z.object({
        sessionId: z.string(),
        processName: z.string(),
      }),
      outputSchema: z.object({
        eventCount: z.number(),
        evidence: z.array(z.object({
          id: z.string(),
          kind: z.string(),
          summary: z.string(),
          details: z.record(z.string(), z.unknown()).optional(),
        })),
        summary: z.object({
          eventCount: z.number(),
          hosts: z.record(z.string(), z.number()),
          protocols: z.record(z.string(), z.number()),
        }),
      }),
    },
    async (input) => jsonToolResult(await registry.callTool('capture_network_evidence', input)),
  )

  server.registerTool(
    'start_discovery_session',
    {
      title: 'Start Discovery Session',
      description: 'Primary generic discovery entry: start a proposal-driven discovery session, persist the initial observation, and return the current proposal context.',
      inputSchema: z.object({
        sessionId: z.string(),
        processName: z.string().optional(),
        packId: z.string().optional(),
        catalogId: z.string().optional(),
        workflowFamilyId: z.string().optional(),
        targetHint: discoveryTargetHintSchema.optional(),
        objectiveSketch: discoveryObjectiveSketchSchema.optional(),
        budget: discoveryBudgetSchema.optional(),
        knowledgeRef: discoveryKnowledgeRefSchema.optional(),
        targetIdentity: z.string().optional(),
        targetVersion: z.string().optional(),
        windowTitle: z.string().optional(),
        brokerEndpoint: z.string().optional(),
      }).superRefine((value, ctx) => {
        const targetHint = value.targetHint ?? {}
        if (
          !value.processName
          && !targetHint.process_name
          && !value.windowTitle
          && !targetHint.window_title
          && !targetHint.target_description
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['targetHint'],
            message: 'start_discovery_session requires at least one target hint.',
          })
        }
      }),
      outputSchema: genericToolResultSchema,
    },
    async (input) => jsonToolResult(await registry.callTool('start_discovery_session', input)),
  )

  server.registerTool(
    'submit_discovery_proposal',
    {
      title: 'Submit Discovery Proposal',
      description: 'Primary proposal-driven turn entry: submit one proposal for a proposal-driven discovery session and return the next observation or stop condition.',
      inputSchema: z.object({
        sessionId: z.string(),
        proposalId: z.string(),
        requestedLane: z.string(),
        actionKind: z.string(),
        targetRef: z.unknown().optional(),
        payload: z.object({}).passthrough().optional(),
        postconditionIntent: z.unknown().optional(),
        visualHints: z.array(z.unknown()).optional(),
        riskClass: z.string().optional(),
        brokerEndpoint: z.string().optional(),
      }).strict(),
      outputSchema: genericToolResultSchema,
    },
    async (input) => jsonToolResult(await registry.callTool('submit_discovery_proposal', input)),
  )

  server.registerTool(
    'finalize_discovery_session',
    {
      title: 'Finalize Discovery Session',
      description: 'Primary proposal-driven close entry: finalize a proposal-driven discovery session into canonical summary, disposition, and bundle artifacts.',
      inputSchema: z.object({
        sessionId: z.string(),
        stopReason: z.string().optional(),
        runtimeStopReason: z.string().optional(),
      }).strict(),
      outputSchema: genericToolResultSchema,
    },
    async (input) => jsonToolResult(await registry.callTool('finalize_discovery_session', input)),
  )

  server.registerTool(
    'run_discovery_session',
    {
      title: 'Run Discovery Session',
      description: 'Compatibility batch entry: run a bounded discovery session and persist discovery checkpoints and summary artifacts in one call.',
      inputSchema: z.object({
        sessionId: z.string(),
        processName: z.string().optional(),
        packId: z.string().optional(),
        catalogId: z.string().optional(),
        workflowFamilyId: z.string().optional(),
        targetHint: discoveryTargetHintSchema.optional(),
        objectiveSketch: discoveryObjectiveSketchSchema.optional(),
        budget: discoveryBudgetSchema.optional(),
        knowledgeRef: discoveryKnowledgeRefSchema.optional(),
        targetIdentity: z.string().optional(),
        targetVersion: z.string().optional(),
        windowTitle: z.string().optional(),
        maxSteps: z.number().optional(),
        maxIdleRevisits: z.number().optional(),
        brokerEndpoint: z.string().optional(),
      }).superRefine((value, ctx) => {
        const targetHint = value.targetHint ?? {}
        if (
          !value.processName
          && !targetHint.process_name
          && !value.windowTitle
          && !targetHint.window_title
          && !targetHint.target_description
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['targetHint'],
            message: 'run_discovery_session requires at least one target hint.',
          })
        }
      }),
      outputSchema: z.object({
        providerKind: z.string(),
        sessionId: z.string(),
        stopReason: z.string(),
        runtimeStopReason: z.string().optional(),
        artifactRoot: z.string(),
        summary: z.object({
          session_id: z.string(),
          provider_kind: z.string(),
          stop_reason: z.string(),
          runtime_stop_reason: z.string().optional(),
          state_count: z.number(),
          transition_count: z.number(),
          remaining_frontier_count: z.number(),
          route_diagnostic_count: z.number(),
          online_discovery_status: z.string().optional(),
          reconciliation_status: z.string().optional(),
        }),
        disposition: z.object({
          outcome: z.string(),
          summary: z.string(),
          required_claims: z.array(z.string()),
          satisfied_claims: z.array(z.string()),
          unsatisfied_claims: z.array(z.string()),
          blockers: z.array(z.string()).optional(),
        }),
      }),
    },
    async (input) => jsonToolResult(await registry.callTool('run_discovery_session', input)),
  )

  server.registerTool(
    'reconcile_session_findings',
    {
      title: 'Reconcile Session Findings',
      description: 'Reconcile one closed session into formal post-run decisions and promoted knowledge updates.',
      inputSchema: z.object({
        sessionId: z.string(),
        campaignId: z.string(),
        reviewerKind: z.string().optional(),
      }),
      outputSchema: genericToolResultSchema,
    },
    async (input) => jsonToolResult(await registry.callTool('reconcile_session_findings', input)),
  )

  server.registerTool(
    'run_campaign_synthesis',
    {
      title: 'Run Campaign Synthesis',
      description: 'Produce and persist the current campaign-level synthesis summary and model refs for one target.',
      inputSchema: z.object({
        sessionId: z.string().optional(),
        campaignId: z.string(),
        targetRef: z.object({
          target_class: z.string(),
          target_identity: z.string(),
          target_version: z.string(),
        }),
        promotedKnowledgeRefs: z.array(z.string()).optional(),
      }),
      outputSchema: genericToolResultSchema,
    },
    async (input) => jsonToolResult(await registry.callTool('run_campaign_synthesis', input)),
  )
}

function registerJsonResource(server, registry, definition) {
  server.registerResource(
    definition.id,
    new ResourceTemplate(definition.template, {
      list: async () => ({ resources: [] }),
    }),
    {
      title: definition.title,
      description: definition.description,
      mimeType: definition.mimeType,
    },
    async (_uri, params) => {
      const resource = await registry.readResource(definition.name, params)
      const text = definition.renderText ? definition.renderText(resource.contents) : JSON.stringify(resource.contents, null, 2)
      return {
        contents: [{ uri: resource.uri, text, mimeType: resource.mimeType }],
      }
    },
  )
}

function registerStaticJsonResource(server, registry, definition) {
  server.registerResource(
    definition.id,
    new ResourceTemplate(definition.uri, {
      list: async () => ({
        resources: [{
          name: definition.id,
          uri: definition.uri,
          title: definition.title,
          description: definition.description,
          mimeType: definition.mimeType,
        }],
      }),
    }),
    {
      title: definition.title,
      description: definition.description,
      mimeType: definition.mimeType,
    },
    async () => {
      const resource = await registry.readResource(definition.name, {})
      const text = definition.renderText ? definition.renderText(resource.contents) : JSON.stringify(resource.contents, null, 2)
      return {
        contents: [{ uri: resource.uri, text, mimeType: resource.mimeType }],
      }
    },
  )
}

export function registerCoreResources(server, registry) {
  registerJsonResource(server, registry, {
    id: 'verification-surface-catalog',
    name: 'verification_surface_catalog',
    template: 'openreverse://specs/verification-surface/{packId}',
    title: 'Verification Surface Catalog',
    description: 'Read the compiled repo-owned verification surface catalog for one pack.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'workflow-family-contract',
    name: 'workflow_family_contract',
    template: 'openreverse://specs/workflow-family/{packId}',
    title: 'Workflow Family Contract',
    description: 'Read the compiled repo-owned workflow family contract for one pack.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-bundle',
    name: 'verification_bundle',
    template: 'openreverse://session/{sessionId}/bundle',
    title: 'Verification Bundle',
    description: 'Read the final structured verification bundle for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-session-manifest',
    name: 'verification_session_manifest',
    template: 'openreverse://session/{sessionId}/final/session-manifest',
    title: 'Verification Session Manifest',
    description: 'Read the final session manifest for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-disposition',
    name: 'verification_disposition',
    template: 'openreverse://session/{sessionId}/disposition',
    title: 'Verification Disposition',
    description: 'Read the final disposition for a verification session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-summary',
    name: 'verification_summary',
    template: 'openreverse://session/{sessionId}/summary',
    title: 'Verification Summary',
    description: 'Read the human-readable verification summary for a session.',
    mimeType: 'text/markdown',
    renderText: (contents) => String(contents),
  })
  registerJsonResource(server, registry, {
    id: 'verification-route-gaps',
    name: 'verification_route_gaps',
    template: 'openreverse://session/{sessionId}/checkpoints/route-gaps',
    title: 'Verification Route Gaps',
    description: 'Read route-gap artifacts when proposal mode was entered.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-route-diagnostics',
    name: 'verification_route_diagnostics',
    template: 'openreverse://session/{sessionId}/checkpoints/route-diagnostics',
    title: 'Verification Route Diagnostics',
    description: 'Read diagnostic envelopes for provider fallback and lane switching.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-run-contract',
    name: 'verification_run_contract',
    template: 'openreverse://session/{sessionId}/checkpoints/run-contract',
    title: 'Verification Run Contract',
    description: 'Read the runtime-owned run contract for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-pack-snapshot',
    name: 'verification_pack_snapshot',
    template: 'openreverse://session/{sessionId}/checkpoints/pack-contract.snapshot',
    title: 'Verification Pack Snapshot',
    description: 'Read the pinned session-local pack snapshot for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-pinned-verification-surface-view',
    name: 'verification_pinned_verification_surface_view',
    template: 'openreverse://session/{sessionId}/checkpoints/verification-surface-catalog.snapshot',
    title: 'Pinned Verification Surface View',
    description: 'Read the pinned session-local verification surface snapshot for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-workflow-family-snapshot',
    name: 'verification_workflow_family_snapshot',
    template: 'openreverse://session/{sessionId}/checkpoints/workflow-family-contract.snapshot',
    title: 'Workflow Family Snapshot',
    description: 'Read the pinned session-local workflow family snapshot for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-pinned-knowledge-snapshot-view',
    name: 'verification_pinned_knowledge_snapshot_view',
    template: 'openreverse://session/{sessionId}/checkpoints/knowledge-snapshot',
    title: 'Pinned Knowledge Snapshot View',
    description: 'Read the pinned session-local target knowledge snapshot for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-preflight',
    name: 'verification_preflight',
    template: 'openreverse://session/{sessionId}/checkpoints/preflight',
    title: 'Verification Preflight',
    description: 'Read the runtime-owned preflight result for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-prehook-decisions',
    name: 'verification_prehook_decisions',
    template: 'openreverse://session/{sessionId}/checkpoints/prehook-decisions',
    title: 'Verification Pre-hook Decisions',
    description: 'Read the persisted runtime-owned pre-hook decision ledger for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-secret-ingress',
    name: 'verification_secret_ingress',
    template: 'openreverse://session/{sessionId}/checkpoints/secret-ingress',
    title: 'Verification Secret Ingress',
    description: 'Read the persisted runtime-owned secret ingress ledger for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-session-state',
    name: 'verification_session_state',
    template: 'openreverse://session/{sessionId}/runtime/session-state',
    title: 'Verification Session State',
    description: 'Read the runtime-owned session state summary for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-state-registry',
    name: 'verification_state_registry',
    template: 'openreverse://session/{sessionId}/checkpoints/state-registry',
    title: 'Verification State Registry',
    description: 'Read the runtime-owned state registry for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-transition-ledger',
    name: 'verification_transition_ledger',
    template: 'openreverse://session/{sessionId}/checkpoints/transition-ledger',
    title: 'Verification Transition Ledger',
    description: 'Read the runtime-owned transition ledger for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-ledger',
    name: 'verification_ledger',
    template: 'openreverse://session/{sessionId}/checkpoints/verification-ledger',
    title: 'Verification Ledger',
    description: 'Read the persisted verification ledger for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-discovery-finding-ledger',
    name: 'verification_discovery_finding_ledger',
    template: 'openreverse://session/{sessionId}/checkpoints/discovery-finding-ledger',
    title: 'Discovery Finding Ledger',
    description: 'Read the persisted discovery finding ledger for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-capability-coverage',
    name: 'verification_capability_coverage',
    template: 'openreverse://session/{sessionId}/checkpoints/capability-coverage',
    title: 'Capability Coverage Ledger',
    description: 'Read the persisted capability coverage ledger for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-session-discovery-model',
    name: 'verification_session_discovery_model',
    template: 'openreverse://session/{sessionId}/checkpoints/session-discovery-model',
    title: 'Session Discovery Model',
    description: 'Read the unified session discovery model for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-current-runtime-observation',
    name: 'verification_current_runtime_observation',
    template: 'openreverse://session/{sessionId}/checkpoints/current-runtime-observation',
    title: 'Current Runtime Observation',
    description: 'Read the latest persisted runtime observation continuation anchor for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-current-phase',
    name: 'verification_current_phase',
    template: 'openreverse://session/{sessionId}/checkpoints/current-phase',
    title: 'Current Phase',
    description: 'Read the current discovery phase checkpoint for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-current-turn-context',
    name: 'verification_current_turn_context',
    template: 'openreverse://session/{sessionId}/checkpoints/current-turn-context',
    title: 'Current Turn Context',
    description: 'Read the current discovery turn context checkpoint for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-current-turn-packet',
    name: 'verification_current_turn_packet',
    template: 'openreverse://session/{sessionId}/checkpoints/current-turn-packet',
    title: 'Current Turn Packet',
    description: 'Read the current turn packet for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-current-session-packet',
    name: 'verification_current_session_packet',
    template: 'openreverse://session/{sessionId}/checkpoints/current-session-packet',
    title: 'Current Session Packet',
    description: 'Read the current session packet for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-current-verification-view',
    name: 'verification_current_verification_view',
    template: 'openreverse://session/{sessionId}/checkpoints/current-verification-view',
    title: 'Current Verification View',
    description: 'Read the compact current verification view for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-current-discovery-findings-view',
    name: 'verification_current_discovery_findings_view',
    template: 'openreverse://session/{sessionId}/checkpoints/current-discovery-findings-view',
    title: 'Current Discovery Findings View',
    description: 'Read the compact current discovery findings view for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-current-coverage-view',
    name: 'verification_current_coverage_view',
    template: 'openreverse://session/{sessionId}/checkpoints/current-coverage-view',
    title: 'Current Coverage View',
    description: 'Read the compact current coverage view for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-read-before-act-snapshot',
    name: 'verification_read_before_act_snapshot',
    template: 'openreverse://session/{sessionId}/checkpoints/read-before-act-snapshot',
    title: 'Read Before Act Snapshot',
    description: 'Read the runtime-owned read-before-act control-plane snapshot for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-proxy-ingress-status',
    name: 'verification_proxy_ingress_status',
    template: 'openreverse://session/{sessionId}/checkpoints/proxy-ingress-status',
    title: 'Proxy Ingress Status',
    description: 'Read the runtime-owned proxy ingress prerequisite checkpoint for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-network-ingress-state',
    name: 'verification_network_ingress_state',
    template: 'openreverse://session/{sessionId}/checkpoints/network-ingress-state',
    title: 'Network Ingress State',
    description: 'Read the canonical runtime-owned network ingress state for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-ingress-provider-probe',
    name: 'verification_ingress_provider_probe',
    template: 'openreverse://session/{sessionId}/checkpoints/ingress-provider-probe',
    title: 'Ingress Provider Probe',
    description: 'Read the runtime-owned ingress provider probe artifact for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-bounded-overlay-graph-snapshot',
    name: 'verification_bounded_overlay_graph_snapshot',
    template: 'openreverse://session/{sessionId}/checkpoints/bounded-overlay-graph-snapshot',
    title: 'Bounded Overlay Graph Snapshot',
    description: 'Read the runtime-owned bounded overlay graph snapshot support probe for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-state-families',
    name: 'verification_state_families',
    template: 'openreverse://session/{sessionId}/checkpoints/state-families',
    title: 'State Families',
    description: 'Read the runtime-owned state family intermediates for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-transition-motifs',
    name: 'verification_transition_motifs',
    template: 'openreverse://session/{sessionId}/checkpoints/transition-motifs',
    title: 'Transition Motifs',
    description: 'Read the runtime-owned transition motif intermediates for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-workflow-skeleton',
    name: 'verification_workflow_skeleton',
    template: 'openreverse://session/{sessionId}/checkpoints/workflow-skeleton',
    title: 'Workflow Skeleton',
    description: 'Read the runtime-owned workflow skeleton intermediate for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-protocol-clusters',
    name: 'verification_protocol_clusters',
    template: 'openreverse://session/{sessionId}/checkpoints/protocol-clusters',
    title: 'Protocol Clusters',
    description: 'Read the runtime-owned protocol cluster intermediates for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-hypothesis-set',
    name: 'verification_hypothesis_set',
    template: 'openreverse://session/{sessionId}/checkpoints/hypothesis-set',
    title: 'Hypothesis Set',
    description: 'Read the runtime-owned hypothesis set for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-contradiction-set',
    name: 'verification_contradiction_set',
    template: 'openreverse://session/{sessionId}/checkpoints/contradiction-set',
    title: 'Contradiction Set',
    description: 'Read the runtime-owned contradiction set for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-open-question-set',
    name: 'verification_open_question_set',
    template: 'openreverse://session/{sessionId}/checkpoints/open-question-set',
    title: 'Open Question Set',
    description: 'Read the runtime-owned open question set for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-current-graph-delta',
    name: 'verification_current_graph_delta',
    template: 'openreverse://session/{sessionId}/checkpoints/current-graph-delta-view',
    title: 'Current Graph Delta View',
    description: 'Read the compact current graph delta view for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-discovery-summary',
    name: 'verification_discovery_summary',
    template: 'openreverse://session/{sessionId}/checkpoints/discovery-summary',
    title: 'Discovery Summary',
    description: 'Read the bounded discovery session summary for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-discovery-registry',
    name: 'verification_discovery_registry',
    template: 'openreverse://session/{sessionId}/checkpoints/discovery-state-registry',
    title: 'Discovery State Registry',
    description: 'Read the persisted global discovery state registry for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-discovery-frontier',
    name: 'verification_discovery_frontier',
    template: 'openreverse://session/{sessionId}/checkpoints/discovery-frontier',
    title: 'Discovery Frontier',
    description: 'Read the remaining discovery frontier queue for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-discovery-transitions',
    name: 'verification_discovery_transitions',
    template: 'openreverse://session/{sessionId}/checkpoints/discovery-transitions',
    title: 'Discovery Transitions',
    description: 'Read the discovery transition graph for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-turn-index',
    name: 'verification_turn_index',
    template: 'openreverse://session/{sessionId}/turns/index',
    title: 'Turn Index',
    description: 'Read the canonical turn index for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-turn-manifest',
    name: 'verification_turn_manifest',
    template: 'openreverse://session/{sessionId}/turns/{turnId}/manifest',
    title: 'Turn Manifest',
    description: 'Read one canonical turn manifest artifact for a session and turn ID.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-turn-observation',
    name: 'verification_turn_observation',
    template: 'openreverse://session/{sessionId}/turns/{turnId}/observation',
    title: 'Turn Observation',
    description: 'Read one canonical turn observation artifact for a session and turn ID.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-turn-proposal',
    name: 'verification_turn_proposal',
    template: 'openreverse://session/{sessionId}/turns/{turnId}/proposal',
    title: 'Turn Proposal',
    description: 'Read one canonical turn proposal artifact for a session and turn ID.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-turn-prehook',
    name: 'verification_turn_prehook',
    template: 'openreverse://session/{sessionId}/turns/{turnId}/prehook',
    title: 'Turn Pre-hook',
    description: 'Read one canonical turn pre-hook artifact for a session and turn ID.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-turn-execution',
    name: 'verification_turn_execution',
    template: 'openreverse://session/{sessionId}/turns/{turnId}/execution',
    title: 'Turn Execution',
    description: 'Read one canonical turn execution artifact for a session and turn ID.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-turn-refusal',
    name: 'verification_turn_refusal',
    template: 'openreverse://session/{sessionId}/turns/{turnId}/refusal',
    title: 'Turn Refusal',
    description: 'Read one canonical turn refusal artifact for a session and turn ID.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-turn-verification',
    name: 'verification_turn_verification',
    template: 'openreverse://session/{sessionId}/turns/{turnId}/verification',
    title: 'Turn Verification',
    description: 'Read one canonical turn verification artifact for a session and turn ID.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-turn-findings',
    name: 'verification_turn_findings',
    template: 'openreverse://session/{sessionId}/turns/{turnId}/findings',
    title: 'Turn Findings',
    description: 'Read one canonical turn findings artifact for a session and turn ID.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-turn-transition',
    name: 'verification_turn_transition',
    template: 'openreverse://session/{sessionId}/turns/{turnId}/transition',
    title: 'Turn Transition',
    description: 'Read one canonical turn transition artifact for a session and turn ID.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-turn-outcome',
    name: 'verification_turn_outcome',
    template: 'openreverse://session/{sessionId}/turns/{turnId}/outcome',
    title: 'Turn Outcome',
    description: 'Read one canonical turn outcome artifact for a session and turn ID.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-reconciliation-summary',
    name: 'verification_reconciliation_summary',
    template: 'openreverse://session/{sessionId}/final/reconciliation-summary',
    title: 'Reconciliation Summary',
    description: 'Read the post-run reconciliation summary for a closed session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'verification-reconciliation-status',
    name: 'verification_reconciliation_status',
    template: 'openreverse://session/{sessionId}/checkpoints/reconciliation-status',
    title: 'Reconciliation Status',
    description: 'Read the current reconciliation status checkpoint for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'target-knowledge-summary',
    name: 'target_knowledge_summary',
    template: 'openreverse://knowledge/{targetClass}/{targetIdentity}/{targetVersion}/summary',
    title: 'Target Knowledge Summary',
    description: 'Read a condensed cross-run target knowledge summary for one target identity and version.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'target-workflow-model',
    name: 'target_workflow_model',
    template: 'openreverse://knowledge/{targetClass}/{targetIdentity}/{targetVersion}/workflow-model',
    title: 'Target Workflow Model',
    description: 'Read the runtime-owned Layer C target workflow companion for one target identity and version.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'target-design-hypotheses',
    name: 'target_design_hypotheses',
    template: 'openreverse://knowledge/{targetClass}/{targetIdentity}/{targetVersion}/design-hypotheses',
    title: 'Target Design Hypotheses',
    description: 'Read the runtime-owned Layer C target design hypothesis companion for one target identity and version.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'campaign-synthesis-output',
    name: 'campaign_synthesis_output',
    template: 'openreverse://campaign/{targetClass}/{targetIdentity}/{targetVersion}/synthesis-output',
    title: 'Campaign Synthesis Output',
    description: 'Read the persisted top-level campaign synthesis output for one target.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'campaign-synthesis-summary',
    name: 'campaign_synthesis_summary',
    template: 'openreverse://campaign/{targetClass}/{targetIdentity}/{targetVersion}/reverse-engineering-summary',
    title: 'Campaign Synthesis Summary',
    description: 'Read the persisted campaign-level reverse engineering summary for one target.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'campaign-workflow-model',
    name: 'campaign_workflow_model',
    template: 'openreverse://campaign/{targetClass}/{targetIdentity}/{targetVersion}/workflow-model',
    title: 'Campaign Workflow Model',
    description: 'Read the persisted campaign-level workflow model for one target.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'campaign-state-model',
    name: 'campaign_state_model',
    template: 'openreverse://campaign/{targetClass}/{targetIdentity}/{targetVersion}/state-model',
    title: 'Campaign State Model',
    description: 'Read the persisted campaign-level state model for one target.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'campaign-design-hypotheses',
    name: 'campaign_design_hypotheses',
    template: 'openreverse://campaign/{targetClass}/{targetIdentity}/{targetVersion}/design-hypotheses',
    title: 'Campaign Design Hypotheses',
    description: 'Read the persisted campaign-level design hypotheses for one target.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'surface-catalog-candidate-queue',
    name: 'surface_catalog_candidate_queue',
    template: 'openreverse://knowledge/{targetClass}/{targetIdentity}/{targetVersion}/surface-catalog-candidate-queue',
    title: 'Surface Catalog Candidate Queue',
    description: 'Read the runtime-owned cross-run surface catalog candidate queue for one target identity and version.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'current-surface-catalog-candidates',
    name: 'current_surface_catalog_candidates',
    template: 'openreverse://knowledge/{targetClass}/{targetIdentity}/{targetVersion}/current-surface-catalog-candidates',
    title: 'Current Surface Catalog Candidates',
    description: 'Read the active subset of the runtime-owned surface catalog candidate queue for one target identity and version.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'surface-catalog-candidate-review-history',
    name: 'surface_catalog_candidate_review_history',
    template: 'openreverse://knowledge/{targetClass}/{targetIdentity}/{targetVersion}/surface-catalog-candidate-review-history',
    title: 'Surface Catalog Candidate Review History',
    description: 'Read the persisted review history for surface catalog candidates for one target identity and version.',
    mimeType: 'application/json',
  })
}

export function registerCuaResources(server, registry) {
  registerStaticJsonResource(server, registry, {
    id: 'cua-runtime-config',
    name: 'cua_runtime_config',
    uri: 'openreverse://server/cua/runtime-config',
    title: 'CUA Runtime Config',
    description: 'Read the effective CUA runtime repo path, broker endpoint, and default transport contract for this server instance.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'cua-report',
    name: 'cua_report',
    template: 'openreverse://session/{sessionId}/cua/report/{runId}',
    title: 'CUA Report',
    description: 'Read one persisted CUA run report for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'cua-snapshot',
    name: 'cua_snapshot',
    template: 'openreverse://session/{sessionId}/cua/snapshots/{snapshotId}',
    title: 'CUA Snapshot',
    description: 'Read one persisted CUA snapshot observation for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'cua-replay',
    name: 'cua_replay',
    template: 'openreverse://session/{sessionId}/cua/replay/{runId}',
    title: 'CUA Replay',
    description: 'Read one persisted CUA replay trace for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'cua-verifier',
    name: 'cua_verifier',
    template: 'openreverse://session/{sessionId}/cua/verifier/{runId}',
    title: 'CUA Verifier',
    description: 'Read one persisted CUA verifier trace for a session.',
    mimeType: 'application/json',
  })
}

export function registerNetworkResources(server, registry) {
  registerStaticJsonResource(server, registry, {
    id: 'network-runtime-config',
    name: 'network_runtime_config',
    uri: 'openreverse://server/network/runtime-config',
    title: 'Network Runtime Config',
    description: 'Read the effective network runtime topology, host ownership, and local-lane readiness for this server instance.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'network-report',
    name: 'network_report',
    template: 'openreverse://session/{sessionId}/network/report/{captureId}',
    title: 'Network Report',
    description: 'Read one persisted normalized network capture report for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'network-summary',
    name: 'network_summary',
    template: 'openreverse://session/{sessionId}/network/summary/{captureId}',
    title: 'Network Summary',
    description: 'Read one persisted network capture summary for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'network-requests',
    name: 'network_requests',
    template: 'openreverse://session/{sessionId}/network/requests/{captureId}',
    title: 'Network Requests',
    description: 'Read one persisted network request index for a capture.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'network-request',
    name: 'network_request',
    template: 'openreverse://session/{sessionId}/network/request/{captureId}/{requestId}',
    title: 'Network Request',
    description: 'Read one persisted network request detail for a capture.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'network-har',
    name: 'network_har',
    template: 'openreverse://session/{sessionId}/network/har/{captureId}',
    title: 'Network HAR',
    description: 'Read one persisted HAR artifact for a capture.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'network-flow-report',
    name: 'network_flow_report',
    template: 'openreverse://session/{sessionId}/network/flow-report/{captureId}',
    title: 'Network Flow Report',
    description: 'Read one persisted normalized network flow report for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'network-flow-summary',
    name: 'network_flow_summary',
    template: 'openreverse://session/{sessionId}/network/flow-summary/{captureId}',
    title: 'Network Flow Summary',
    description: 'Read one persisted network flow summary for a session.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'network-flows',
    name: 'network_flows',
    template: 'openreverse://session/{sessionId}/network/flows/{captureId}',
    title: 'Network Flows',
    description: 'Read one persisted network flow index for a capture.',
    mimeType: 'application/json',
  })
  registerJsonResource(server, registry, {
    id: 'network-flow',
    name: 'network_flow',
    template: 'openreverse://session/{sessionId}/network/flow/{captureId}/{flowId}',
    title: 'Network Flow',
    description: 'Read one persisted network flow detail for a capture.',
    mimeType: 'application/json',
  })
}

export function registerResources(server, registry, options = {}) {
  const scopes = new Set(options.resourceScopes ?? ['core', 'cua'])
  if (scopes.has('core')) {
    registerCoreResources(server, registry)
  }
  if (scopes.has('cua')) {
    registerCuaResources(server, registry)
  }
  if (scopes.has('network')) {
    registerNetworkResources(server, registry)
  }
}

export function createServerApi({
  server,
  toolRegistry,
  resourceRegistry,
  brokerManager,
  endpointResolver = () => undefined,
  stopHandlers = [],
  teardownHandlers = [],
}) {
  async function runBrokerStop() {
    await brokerManager?.stop?.()
  }

  async function runHandlers(handlers = []) {
    let firstError

    for (const handler of handlers) {
      if (typeof handler !== 'function') {
        continue
      }
      try {
        await handler()
      } catch (error) {
        if (!firstError) {
          firstError = error
        }
      }
    }

    if (firstError) {
      throw firstError
    }
  }

  return {
    server,
    listTools() {
      return toolRegistry.listTools()
    },
    listResources() {
      return resourceRegistry?.listResources?.() ?? []
    },
    async callTool(name, input = {}) {
      return toolRegistry.callTool(name, validateToolInput(server, name, input))
    },
    readResource(name, input) {
      if (!resourceRegistry) {
        throw new Error('This server does not expose MCP resources.')
      }
      return resourceRegistry.readResource(name, input)
    },
    async ensureBroker(input = {}) {
      if (!brokerManager) {
        return undefined
      }
      return brokerManager.start({
        endpoint: endpointResolver(input),
      })
    },
    brokerStatus() {
      return brokerManager?.status?.() ?? 'stopped'
    },
    async connectStdio(transport = new StdioServerTransport()) {
      await server.connect(transport)
      return transport
    },
    async start(options = {}) {
      if (options?.ensureBroker) {
        await this.ensureBroker(options.input ?? {})
      }
      return this.connectStdio(options?.transport ?? new StdioServerTransport())
    },
    async stop() {
      let firstError
      try {
        await runBrokerStop()
      } catch (error) {
        firstError = error
      }

      try {
        await runHandlers(stopHandlers)
      } catch (error) {
        if (!firstError) {
          firstError = error
        }
      }

      if (firstError) {
        throw firstError
      }
    },
    async teardown() {
      let firstError
      try {
        await runBrokerStop()
      } catch (error) {
        firstError = error
      }

      try {
        await runHandlers(teardownHandlers)
      } catch (error) {
        if (!firstError) {
          firstError = error
        }
      }

      try {
        await runHandlers(stopHandlers)
      } catch (error) {
        if (!firstError) {
          firstError = error
        }
      }

      if (firstError) {
        throw firstError
      }
    },
  }
}
