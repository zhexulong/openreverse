---
title: Termius Connect Session Workflow Family
status: draft
version: 0.1.0
workflow_family_id: termius-connect-session
entry_lane: cua
allowed_lanes:
  - cua
  - network
default_probe_ids:
  - bounded-cua-task
required_claim_ids:
  - network-backed-session-entry
high_priority_finding_kinds:
  - emergent_protocol_feature
  - security_anomaly
review_trigger_policy:
  trigger_on_blast_radius: medium
  trigger_on_status:
    - reproduced
    - verified
network_prerequisites:
  requires_proxy_request_send_surface: true
accepted_ingress_families:
  - explicit_proxy_ingress
  - external_managed_ingress
preferred_ingress_family: explicit_proxy_ingress
external_managed_provider_hints:
  provider_kinds:
    - mihomo
stop_conditions:
  - stop-max-steps
  - stop-time-budget-exhausted
finalize_conditions:
  - finalize-required-claims-satisfied
deferred_conditions:
  - deferred-route-gap
  - deferred-human-review-required
---

# Termius Connect Session Workflow Family

This workflow family captures a CUA-first, network-correlated session entry lane for bounded Termius verification.
