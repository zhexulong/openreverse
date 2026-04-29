import { persistNetworkCapabilityAdvice } from '../evidence/checkpoints/network-capability-advice-state.mjs'
import {
  buildNetworkCapabilityAdviceId,
  validateNetworkCapabilityAdvice,
} from '../orchestration/runtime/network-capability-advice-contract.mjs'

const defaultBundledBootstrapAdvice = Object.freeze([
  Object.freeze({
    targetClass: 'desktop_api_client',
    endpointClass: 'same_host_http',
    advice: Object.freeze({
      advice_id: buildNetworkCapabilityAdviceId('desktop_api_client', 'same_host_http'),
      target_class: 'desktop_api_client',
      endpoint_class: 'same_host_http',
      recommended_lane: 'proxy',
      evidence_scope: 'target_class',
      instance_count: 0,
      source_targets: [],
      source_session_ids: [],
      lane_advice: {
        proxy: {
          status: 'best_effort',
          reason_codes: ['bootstrap_proxy_recommended_for_desktop_api_client_same_host_http'],
        },
        local: {
          status: 'unsupported_or_unverified',
          reason_codes: ['bootstrap_local_same_host_http_unverified_for_desktop_api_client'],
        },
      },
      evidence_refs: [],
      source_kind: 'bundled_bootstrap_advice',
      generated_at: null,
      notes: 'Bundled bootstrap advice. Replace with harness calibration when canonical evidence becomes available.',
    }),
  }),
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

function chooseRecommendedLane(laneAdvice = {}) {
  const proxyRank = laneAdvice.proxy ? rankLaneStatus(laneAdvice.proxy.status) : 0
  const localRank = laneAdvice.local ? rankLaneStatus(laneAdvice.local.status) : 0

  if (proxyRank === 0 && localRank === 0) {
    return null
  }
  if (proxyRank <= 1 && localRank <= 1) {
    return null
  }
  if (proxyRank === localRank) {
    return null
  }
  return proxyRank > localRank ? 'proxy' : 'local'
}

function classifyLaneStatus(entries, group) {
  if (entries.some((entry) => entry.status === 'observed')) {
    if (group.evidenceScope === 'target_class' && group.instanceCount > 1) {
      return 'authoritative'
    }
    return 'best_effort'
  }
  if (entries.some((entry) => entry.status === 'partial')) {
    return 'best_effort'
  }
  return 'unsupported_or_unverified'
}

function synthesizeAdviceEntries(cases = []) {
  const grouped = new Map()

  for (const entry of cases) {
    const key = `${entry.targetClass}::${entry.endpointClass}`
    const group = grouped.get(key) ?? {
      targetClass: entry.targetClass,
      endpointClass: entry.endpointClass,
      laneEntries: new Map(),
      evidenceRefs: [],
      sourceTargets: new Set(),
      sourceSessionIds: new Set(),
      evidenceScope: 'single_target_instance',
    }
    const laneEntries = group.laneEntries.get(entry.lane) ?? []
    laneEntries.push(entry)
    group.laneEntries.set(entry.lane, laneEntries)
    group.evidenceRefs.push(...(entry.evidenceRefs ?? []))
    if (typeof entry.sourceTarget === 'string' && entry.sourceTarget.trim().length > 0) {
      group.sourceTargets.add(entry.sourceTarget)
    }
    if (typeof entry.sourceSessionId === 'string' && entry.sourceSessionId.trim().length > 0) {
      group.sourceSessionIds.add(entry.sourceSessionId)
    }
    if (entry.evidenceScope === 'target_class') {
      group.evidenceScope = 'target_class'
    }
    grouped.set(key, group)
  }

  return [...grouped.values()].map((group) => {
    const instanceCount = group.sourceTargets.size > 0
      ? group.sourceTargets.size
      : Math.max(group.sourceSessionIds.size, 1)
    const laneAdvice = Object.fromEntries(
      [...group.laneEntries.entries()].map(([lane, laneEntries]) => [
        lane,
        {
          status: classifyLaneStatus(laneEntries, {
            evidenceScope: group.evidenceScope,
            instanceCount,
          }),
          reason_codes: [...new Set(laneEntries.flatMap((entry) => entry.reasonCodes ?? []))],
        },
      ]),
    )
    const recommendedLane = chooseRecommendedLane(laneAdvice)

    return validateNetworkCapabilityAdvice({
      advice_id: buildNetworkCapabilityAdviceId(group.targetClass, group.endpointClass),
      target_class: group.targetClass,
      endpoint_class: group.endpointClass,
      recommended_lane: recommendedLane,
      evidence_scope: group.evidenceScope,
      instance_count: instanceCount,
      source_targets: [...group.sourceTargets],
      source_session_ids: [...group.sourceSessionIds],
      lane_advice: laneAdvice,
      evidence_refs: [...new Set(group.evidenceRefs)],
      source_kind: 'harness_calibration',
      generated_at: new Date().toISOString(),
    })
  })
}

export function getBundledNetworkCapabilityBootstrapAdvice() {
  return defaultBundledBootstrapAdvice.map((entry) => ({
    targetClass: entry.targetClass,
    endpointClass: entry.endpointClass,
    advice: {
      ...entry.advice,
      lane_advice: {
        ...(entry.advice.lane_advice.proxy ? {
          proxy: {
            ...entry.advice.lane_advice.proxy,
            reason_codes: [...entry.advice.lane_advice.proxy.reason_codes],
          },
        } : {}),
        ...(entry.advice.lane_advice.local ? {
          local: {
            ...entry.advice.lane_advice.local,
            reason_codes: [...entry.advice.lane_advice.local.reason_codes],
          },
        } : {}),
      },
      evidence_refs: [...entry.advice.evidence_refs],
      source_targets: [...entry.advice.source_targets],
      source_session_ids: [...entry.advice.source_session_ids],
    },
  }))
}

export async function runNetworkCapabilityAdviceHarness(options = {}) {
  const advice = synthesizeAdviceEntries(options.cases ?? [])
  const persisted = []

  for (const entry of advice) {
    persisted.push(await persistNetworkCapabilityAdvice({
      artifactsRoot: options.artifactsRoot,
      advice: entry,
    }))
  }

  return { advice, persisted }
}

export async function materializeBundledNetworkCapabilityAdvice(options = {}) {
  const targetClass = options.targetClass ?? null
  const endpointClass = options.endpointClass ?? null
  const adviceEntries = getBundledNetworkCapabilityBootstrapAdvice().filter((entry) =>
    (targetClass == null || entry.targetClass === targetClass)
    && (endpointClass == null || entry.endpointClass === endpointClass),
  )
  if (adviceEntries.length === 0) {
    return { advice: [], persisted: [] }
  }
  const persisted = []
  const advice = []

  for (const entry of adviceEntries) {
    const normalizedAdvice = validateNetworkCapabilityAdvice({
      ...entry.advice,
      generated_at: new Date().toISOString(),
    })
    advice.push(normalizedAdvice)
    persisted.push(await persistNetworkCapabilityAdvice({
      artifactsRoot: options.artifactsRoot,
      advice: normalizedAdvice,
    }))
  }

  return { advice, persisted }
}
