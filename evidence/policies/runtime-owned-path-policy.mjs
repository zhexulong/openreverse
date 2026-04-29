function normalizeRelativePath(value) {
  return String(value)
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
}

function exactPolicy(pattern, suggestedMutationApis, reason) {
  return {
    pattern,
    suggestedMutationApis,
    reason,
    matches(normalizedPath) {
      return normalizedPath === pattern
    },
  }
}

function regexPolicy(pattern, regex, suggestedMutationApis, reason) {
  return {
    pattern,
    suggestedMutationApis,
    reason,
    matches(normalizedPath) {
      return regex.test(normalizedPath)
    },
  }
}

const runtimeOwnedPolicies = [
  exactPolicy(
    'runtime/session-state.json',
    ['openreverse_start_session(...)'],
    'Session state is runtime-owned canonical truth.',
  ),
  exactPolicy(
    'checkpoints/run-contract.json',
    ['openreverse_start_session(...)'],
    'Run contract is runtime-owned canonical truth.',
  ),
  exactPolicy(
    'checkpoints/preflight.json',
    ['openreverse_record_preflight(...)'],
    'Preflight state is runtime-owned canonical truth.',
  ),
  exactPolicy(
    'checkpoints/state-registry.json',
    ['openreverse_record_observation(...)', 'openreverse_record_verified_transition(...)'],
    'State registry is runtime-owned canonical truth.',
  ),
  exactPolicy(
    'checkpoints/transition-ledger.json',
    ['openreverse_record_verified_transition(...)'],
    'Transition ledger is runtime-owned canonical truth.',
  ),
  exactPolicy(
    'checkpoints/verification-ledger.json',
    [
      'openreverse_record_verified_transition(...)',
      'openreverse_record_claim_assessment(...)',
    ],
    'Verification ledger is runtime-owned canonical truth.',
  ),
  exactPolicy(
    'checkpoints/discovery-finding-ledger.json',
    ['openreverse_record_discovery_finding(...)'],
    'Discovery finding ledger is runtime-owned canonical truth.',
  ),
  exactPolicy(
    'checkpoints/capability-coverage.json',
    [
      'openreverse_record_verified_transition(...)',
      'openreverse_record_claim_assessment(...)',
      'openreverse_record_discovery_finding(...)',
    ],
    'Capability coverage is derived runtime-owned canonical truth.',
  ),
  exactPolicy(
    'checkpoints/discovery-summary.json',
    ['openreverse_finalize_session(...)'],
    'Discovery summary is runtime-owned canonical truth.',
  ),
  exactPolicy(
    'checkpoints/current-phase.json',
    [
      'start_discovery_session(...)',
      'submit_discovery_proposal(...)',
      'finalize_discovery_session(...)',
      'reconcile_session_findings(...)',
      'run_campaign_synthesis(...)',
    ],
    'Current phase is runtime-owned canonical control-plane truth.',
  ),
  exactPolicy(
    'checkpoints/current-turn-context.json',
    [
      'start_discovery_session(...)',
      'submit_discovery_proposal(...)',
      'finalize_discovery_session(...)',
      'reconcile_session_findings(...)',
      'run_campaign_synthesis(...)',
    ],
    'Current turn context is runtime-owned canonical control-plane truth.',
  ),
  exactPolicy(
    'checkpoints/current-turn-packet.json',
    [
      'start_discovery_session(...)',
      'submit_discovery_proposal(...)',
      'finalize_discovery_session(...)',
      'reconcile_session_findings(...)',
      'run_campaign_synthesis(...)',
    ],
    'Current turn packet is a runtime-owned condensed read model.',
  ),
  exactPolicy(
    'checkpoints/current-session-packet.json',
    [
      'start_discovery_session(...)',
      'submit_discovery_proposal(...)',
      'finalize_discovery_session(...)',
      'reconcile_session_findings(...)',
      'run_campaign_synthesis(...)',
    ],
    'Current session packet is a runtime-owned condensed read model.',
  ),
  exactPolicy(
    'checkpoints/reconciliation-status.json',
    ['reconcile_session_findings(...)'],
    'Reconciliation status is runtime-owned canonical truth.',
  ),
  exactPolicy(
    'checkpoints/campaign-synthesis-status.json',
    ['run_campaign_synthesis(...)'],
    'Campaign synthesis status is runtime-owned canonical truth.',
  ),
  regexPolicy(
    'claims/*.json',
    /^claims\/[^/]+\.json$/,
    ['openreverse_record_claim_assessment(...)'],
    'Claim artifacts are runtime-owned canonical truth.',
  ),
  regexPolicy(
    'reviews/*.json',
    /^reviews\/[^/]+\.json$/,
    ['openreverse_finalize_review(...)'],
    'Review artifacts are runtime-owned canonical truth.',
  ),
  regexPolicy(
    'knowledge/*/*/*/target-knowledge-index.json',
    /^knowledge\/[^/]+\/[^/]+\/[^/]+\/target-knowledge-index\.json$/,
    [
      'openreverse_review_discovery_finding(...)',
      'openreverse_upsert_target_workflow(...)',
      'openreverse_upsert_target_design_hypothesis(...)',
      'openreverse_finalize_session(...)',
    ],
    'Cross-run target knowledge is runtime-owned canonical truth.',
  ),
  regexPolicy(
    'knowledge/*/*/*/target-workflow-model.json',
    /^knowledge\/[^/]+\/[^/]+\/[^/]+\/target-workflow-model\.json$/,
    [
      'openreverse_upsert_target_workflow(...)',
      'openreverse_finalize_session(...)',
    ],
    'Cross-run workflow knowledge is runtime-owned canonical truth.',
  ),
  regexPolicy(
    'knowledge/*/*/*/target-design-hypotheses.json',
    /^knowledge\/[^/]+\/[^/]+\/[^/]+\/target-design-hypotheses\.json$/,
    [
      'openreverse_upsert_target_design_hypothesis(...)',
      'openreverse_finalize_session(...)',
    ],
    'Cross-run design hypotheses are runtime-owned canonical truth.',
  ),
  regexPolicy(
    'knowledge/*/*/*/campaign-synthesis-output.json',
    /^knowledge\/[^/]+\/[^/]+\/[^/]+\/campaign-synthesis-output\.json$/,
    ['run_campaign_synthesis(...)'],
    'Campaign synthesis output is runtime-owned canonical truth.',
  ),
  regexPolicy(
    'knowledge/*/*/*/reverse-engineering-summary.json',
    /^knowledge\/[^/]+\/[^/]+\/[^/]+\/reverse-engineering-summary\.json$/,
    ['run_campaign_synthesis(...)'],
    'Campaign synthesis summary is runtime-owned canonical truth.',
  ),
  regexPolicy(
    'knowledge/*/*/*/promotion-decisions/*.json',
    /^knowledge\/[^/]+\/[^/]+\/[^/]+\/promotion-decisions\/[^/]+\.json$/,
    [
      'openreverse_review_discovery_finding(...)',
      'openreverse_finalize_session(...)',
    ],
    'Promotion decisions are runtime-owned canonical truth.',
  ),
  exactPolicy(
    'final/reconciliation-summary.json',
    ['reconcile_session_findings(...)'],
    'Reconciliation summary is runtime-owned canonical truth.',
  ),
  exactPolicy(
    'final/disposition.json',
    ['openreverse_finalize_session(...)'],
    'Final disposition is runtime-owned canonical truth.',
  ),
  exactPolicy(
    'final/bundle.json',
    ['openreverse_finalize_session(...)'],
    'Final bundle is runtime-owned canonical truth.',
  ),
  exactPolicy(
    'index.json',
    ['openreverse_finalize_session(...)'],
    'Artifact index is runtime-owned canonical truth.',
  ),
]

const canonicalPostRunClosureOrder = [
  {
    step_id: 'finalize_session',
    mutation_api: 'finalize_discovery_session(...)',
    resource_names: [
      'verification_current_phase',
      'verification_current_turn_context',
    ],
    description: 'Close the online discovery loop and persist the canonical closed-session boundary.',
  },
  {
    step_id: 'inspect_session_outputs',
    mutation_api: null,
    resource_names: [
      'verification_bundle',
      'verification_summary',
      'verification_session_discovery_model',
    ],
    description: 'Inspect the finalized session bundle, summary, and session discovery model before post-run mutation.',
  },
  {
    step_id: 'reconcile_session_findings',
    mutation_api: 'reconcile_session_findings(...)',
    resource_names: [
      'verification_reconciliation_status',
      'verification_reconciliation_summary',
    ],
    description: 'Promote or hold session findings through the formal per-session reconciliation surface.',
  },
  {
    step_id: 'inspect_reconciliation_outputs',
    mutation_api: null,
    resource_names: [
      'verification_reconciliation_status',
      'verification_reconciliation_summary',
      'target_knowledge_summary',
    ],
    description: 'Read reconciliation results and the condensed Layer C target knowledge summary before campaign-level synthesis.',
  },
]

export function listRuntimeOwnedCanonicalPathPatterns() {
  return runtimeOwnedPolicies.map((entry) => entry.pattern)
}

export function getCanonicalPostRunClosureOrder({ includeCampaignSynthesis = false } = {}) {
  const steps = canonicalPostRunClosureOrder.map((entry) => ({
    step_id: entry.step_id,
    mutation_api: entry.mutation_api,
    resource_names: [...entry.resource_names],
    description: entry.description,
  }))

  if (includeCampaignSynthesis) {
    steps.push({
      step_id: 'run_campaign_synthesis',
      mutation_api: 'run_campaign_synthesis(...)',
      resource_names: [
        'campaign_synthesis_output',
        'campaign_synthesis_summary',
        'target_knowledge_summary',
      ],
      description: 'Run campaign-level synthesis after reconciliation when campaign context or enough promoted knowledge exists.',
    })
  }

  return steps
}

export function getRuntimeOwnedPathPolicy(relativePath) {
  const normalizedPath = normalizeRelativePath(relativePath)
  const matchedPolicy = runtimeOwnedPolicies.find((entry) => entry.matches(normalizedPath))
  if (matchedPolicy) {
    return {
      path: normalizedPath,
      blocked: true,
      ownership: 'runtime-owned',
      suggestedMutationApis: [...matchedPolicy.suggestedMutationApis],
      reason: matchedPolicy.reason,
    }
  }

  return {
    path: normalizedPath,
    blocked: false,
    ownership: 'agent-writable',
    suggestedMutationApis: [],
    reason: 'Path is not classified as runtime-owned canonical truth.',
  }
}

export function isRuntimeOwnedCanonicalPath(relativePath) {
  return getRuntimeOwnedPathPolicy(relativePath).blocked
}

export function createRuntimeOwnedPathError(relativePath) {
  const policy = getRuntimeOwnedPathPolicy(relativePath)
  const error = new Error(
    policy.blocked
      ? `Direct writes to runtime-owned canonical path are blocked: ${policy.path}. Use ${policy.suggestedMutationApis.join(', ')}`
      : `Path is not runtime-owned canonical truth: ${policy.path}`,
  )
  error.code = 'RUNTIME_OWNED_PATH'
  error.path = policy.path
  error.suggestedMutationApis = [...policy.suggestedMutationApis]
  return error
}
