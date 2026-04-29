# Workflow Family Source Contract

This contract defines the repo-owned source-of-truth shape for workflow family constraints that feed the OpenReverse operating model.

## Source Roots

Workflow family metadata is authored under:

- `specs/workflow-families/*.md`

Pack binding remains repo-owned under:

- `specs/packs/*.md`

`workflows/*.md` may still hold recipe prose and implementation guidance, but it is not the authoritative machine-readable contract.

## Required Frontmatter Fields

Each workflow family source file must define:

- `workflow_family_id`
- `entry_lane`
- `allowed_lanes`
- `default_probe_ids`
- `required_claim_ids`
- `high_priority_finding_kinds`
- `review_trigger_policy`
  - `trigger_on_blast_radius`
  - `trigger_on_status`
- `network_prerequisites`
  - `requires_proxy_request_send_surface`
- `accepted_ingress_families`
- `preferred_ingress_family`
- `external_managed_provider_hints`
  - `provider_kinds` (optional)
- `stop_conditions`
- `finalize_conditions`
- `deferred_conditions`

## Compile Rule

`WorkflowFamilyContract` is compiled by:

1. loading one workflow family source spec
2. loading one pack spec that references `workflow_family`
3. validating probe and claim references against repo-owned specs
4. merging family-level defaults with pack-level probe and claim bindings
5. emitting one compiled contract projection for that pack

## Authoring Validation

Compilation must reject:

- missing `workflow_family_id`
- `entry_lane` not present in `allowed_lanes`
- `default_probe_ids` that reference missing probe specs
- `required_claim_ids` that reference missing claim specs
- conflicting condition strings across `stop_conditions`, `finalize_conditions`, and `deferred_conditions`
