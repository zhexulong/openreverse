import { surfaceClassifications } from './v1-closure-contracts.mjs'

const inScopeClassifications = new Set([
  'target_main_window',
  'target_owned_popup_or_child',
])

export function classifySurfacePolicy(observation = {}) {
  const classification = surfaceClassifications.includes(observation.surface_classification)
    ? observation.surface_classification
    : 'external_surface'

  if (inScopeClassifications.has(classification)) {
    return {
      surface_classification: classification,
      scope: 'in_scope',
      reason_code: 'target_surface',
    }
  }

  if (classification === 'target_spawned_system_dialog') {
    if (observation.caused_by_target_action === true && observation.policy_allows_system_dialog === true) {
      return {
        surface_classification: classification,
        scope: 'in_scope',
        reason_code: 'spawned_system_dialog_allowed',
      }
    }
    return {
      surface_classification: classification,
      scope: 'conditional_scope',
      reason_code: 'spawned_system_dialog_requires_policy_check',
    }
  }

  return {
    surface_classification: 'external_surface',
    scope: 'out_of_scope',
    reason_code: 'untrusted_external_surface',
  }
}

export function shouldStopForBoundaryDrift({ previousBoundary, nextBoundary } = {}) {
  if (!previousBoundary || !nextBoundary) {
    return false
  }
  return nextBoundary === 'external_surface'
}
