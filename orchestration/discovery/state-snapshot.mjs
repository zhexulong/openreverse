import { assessUiaAvailability } from './uia-availability.mjs'

function asArray(value) {
  return Array.isArray(value) ? value : []
}

export function createStateSnapshot(input = {}) {
  const uia = input.uia ?? {}
  const visual = input.visual ?? {}
  const nodes = asArray(uia.nodes)
  const availability = assessUiaAvailability(uia)

  return {
    session_id: input.sessionId ?? input.session_id ?? 'unknown-session',
    timestamp: input.timestamp ?? new Date().toISOString(),
    window_ref: input.windowRef ?? visual.screenshotRef ?? uia.raw_artifact_id,
    target_window: input.targetWindow ?? input.target_window ?? null,
    surface_classification: input.surface_classification ?? 'target_main_window',
    caused_by_target_action: input.caused_by_target_action ?? false,
    policy_allows_system_dialog: input.policy_allows_system_dialog ?? false,
    has_uia: availability.has_uia,
    uia_snapshot: {
      window: uia.window ?? {},
      nodes,
      tree_confidence: uia.tree_confidence,
      raw_artifact_id: uia.raw_artifact_id,
    },
    uia_summary: {
      node_count: nodes.length,
      actionable_node_count: availability.actionable_node_count,
      availability_mode: availability.availability_mode,
      reason_codes: availability.reason_codes,
      tree_confidence: uia.tree_confidence ?? null,
      raw_artifact_id: uia.raw_artifact_id ?? null,
    },
    visual_snapshot: {
      screenshot_ref: visual.screenshotRef ?? null,
      viewport: visual.viewport ?? null,
      fingerprint: visual.fingerprint ?? null,
      hints: asArray(visual.hints),
      candidates: asArray(visual.candidates),
      change_confidence: visual.changeConfidence ?? null,
    },
    visual_summary: {
      screenshot_ref: visual.screenshotRef ?? null,
      viewport: visual.viewport ?? null,
      fingerprint: visual.fingerprint ?? null,
      hints: asArray(visual.hints),
      candidates: asArray(visual.candidates),
      change_confidence: visual.changeConfidence ?? null,
    },
    route_diagnostics: asArray(input.routeDiagnostics ?? input.route_diagnostics),
    observation_quality:
      input.observationQuality
      ?? input.observation_quality
      ?? (availability.has_uia ? 'uia-plus-visual' : 'visual-preferred'),
  }
}
