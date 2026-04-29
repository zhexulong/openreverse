export const preHookDecisions = ['approve', 'confirm', 'redact', 'block']

export const surfaceClassifications = [
  'target_main_window',
  'target_owned_popup_or_child',
  'target_spawned_system_dialog',
  'external_surface',
]

export const sessionLifecycleStates = [
  'session_created',
  'preflight_complete',
  'online_discovery_running',
  'online_discovery_closed',
  'reconciliation_pending',
  'reconciliation_completed',
  'campaign_synthesis_pending',
  'campaign_synthesis_completed',
]

export const artifactHomes = {
  sessionBundle: 'final/bundle.json',
  reconciliationSummary: 'final/reconciliation-summary.json',
  campaignSynthesisSummary: 'knowledge/campaign-synthesis-summary.json',
  preHookLedger: 'checkpoints/prehook-decisions.json',
  secretIngressLedger: 'checkpoints/secret-ingress.json',
}
