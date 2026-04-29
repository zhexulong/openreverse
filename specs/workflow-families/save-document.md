---
title: Save Document Workflow Family
status: draft
version: 0.1.0
workflow_family_id: save-document
entry_lane: uia
allowed_lanes:
  - uia
  - filesystem
default_probe_ids:
  - usable-session-surface
required_claim_ids:
  - session-entry
  - file-persistence
high_priority_finding_kinds:
  - security_anomaly
  - unexpected_side_effect
review_trigger_policy:
  trigger_on_blast_radius: high
  trigger_on_status:
    - reproduced
    - verified
network_prerequisites:
  requires_proxy_request_send_surface: false
accepted_ingress_families:
  - explicit_proxy_ingress
preferred_ingress_family: explicit_proxy_ingress
external_managed_provider_hints:
  provider_kinds: []
stop_conditions:
  - stop-max-steps
  - stop-time-budget-exhausted
finalize_conditions:
  - finalize-required-claims-satisfied
deferred_conditions:
  - deferred-route-gap
  - deferred-bounded-blindspot
---

# Save Document Workflow Family

This workflow family captures bounded document-save verification with a UIA-first entry lane and optional filesystem corroboration.
