---
title: Surface Catalog Candidate Review Lifecycle Contract
status: draft
version: 0.1.0
---

# Surface Catalog Candidate Review Lifecycle Contract

## Purpose

This contract defines the canonical runtime-owned lifecycle for `surface_catalog_candidate`.

It exists to prevent three common implementation drifts:

- treating discovery-finding promotion and queue review as the same event
- letting terminal queue outcomes silently overwrite active queue semantics
- forcing callers to scan `knowledge/.../surface-catalog-candidate-reviews/*.json` directly

## Canonical Objects

This path is owned by three different runtime objects:

1. `DiscoveryPromotionDecision`
2. `SurfaceCatalogCandidateQueue`
3. `SurfaceCatalogCandidateReview`

Their responsibilities are distinct.

### DiscoveryPromotionDecision

`DiscoveryPromotionDecision` records whether a `DiscoveryFinding` is being sent into the candidate path at all.

Relevant fields:

- `finding_id`
- `source_session_id`
- `requested_target`
- `decision`
- `target_ref`
- `reviewed_at`
- `reviewer_kind`

For `requested_target=surface_catalog_candidate`:

- `decision=accepted` means the finding was accepted into the candidate review path
- it does **not** mean queue review is already complete

### SurfaceCatalogCandidateQueue

`SurfaceCatalogCandidateQueue` is the canonical queue projection / working set.

It answers:

- which candidates exist for this target/version
- what their current queue state is
- whether they are still active

Its queue item fields must include:

- `candidate_id`
- `finding_id`
- `source_session_id`
- `source_decision_id`
- `queue_status`
- `target_ref`
- `candidate_capability_ids`
- `candidate_claim_shape`
- `supporting_evidence_refs`
- `supporting_transition_refs`
- `review_notes`
- `updated_at`

### SurfaceCatalogCandidateReview

`SurfaceCatalogCandidateReview` records queue-internal review events.

It is required so terminal review outcomes do not get conflated with discovery-finding promotion.

Required fields:

- `review_id`
- `candidate_id`
- `previous_queue_status`
- `queue_status`
- `target_ref`
- `rationale`
- `supporting_evidence_refs`
- `supporting_transition_refs`
- `reviewed_at`
- `reviewer_kind`

## Persisted Homes

For one `target_ref = <target_class>/<target_identity>/<target_version>`:

- promotion decisions:
  - `knowledge/<target_class>/<target_identity>/<target_version>/promotion-decisions/<decision_id>.json`
- queue projection:
  - `knowledge/<target_class>/<target_identity>/<target_version>/surface-catalog-candidate-queue.json`
- queue review events:
  - `knowledge/<target_class>/<target_identity>/<target_version>/surface-catalog-candidate-reviews/<review_id>.json`

## Queue Status Vocabulary

Allowed `queue_status` values are:

- `queued`
- `in_review`
- `accepted`
- `rejected`
- `deferred`

The meaning is:

- `queued`: accepted into the candidate path, waiting for active review
- `in_review`: currently under active Layer A review
- `accepted`: terminal review outcome, accepted by the queue review path
- `rejected`: terminal review outcome, rejected by the queue review path
- `deferred`: terminal review outcome, review was deferred

## Active Versus Terminal States

Only these are active queue states:

- `queued`
- `in_review`

These are terminal queue states:

- `accepted`
- `rejected`
- `deferred`

Terminal items may remain in the canonical queue projection for provenance, but they must not appear in the active queue view.

## Mutation Contract

### Candidate-Path Promotion Mutation

`openreverse_review_discovery_finding(...)` owns entry into the candidate path.

When:

- `requested_target=surface_catalog_candidate`

then:

- a `DiscoveryPromotionDecision` must be persisted
- the queue projection must be updated atomically

State mapping:

- `decision=accepted` -> queue item `queue_status=queued`
- `decision=rejected` -> queue item `queue_status=rejected`
- `decision=deferred` -> queue item `queue_status=deferred`

This is the only mutation that is allowed to create a candidate queue item from a discovery finding.

### Queue Lifecycle Mutation

`openreverse_update_surface_catalog_candidate(...)` owns queue-internal lifecycle transitions.

It must:

- persist one `SurfaceCatalogCandidateReview`
- update the queue projection atomically
- enforce legal transitions

## Legal Transitions

Allowed transitions are:

- `queued -> in_review`
- `queued -> accepted`
- `queued -> rejected`
- `queued -> deferred`
- `in_review -> accepted`
- `in_review -> rejected`
- `in_review -> deferred`

The runtime must reject:

- `accepted -> queued`
- `accepted -> in_review`
- `rejected -> queued`
- `rejected -> in_review`
- `deferred -> queued`
- `deferred -> in_review`
- any unlisted transition

Idempotent same-state writes may be tolerated only if the runtime explicitly chooses to allow them. If allowed, they must still be recorded as review events deliberately, not as accidental no-op drift.

## Read Surface Contract

Callers must not need to scan knowledge directories directly.

The formal read surface must include:

- `surface_catalog_candidate_queue`
- `current_surface_catalog_candidates`
- `surface_catalog_candidate_review_history`

Expected meanings:

- `surface_catalog_candidate_queue`:
  full canonical queue projection, including terminal items
- `current_surface_catalog_candidates`:
  active queue subset only
- `surface_catalog_candidate_review_history`:
  persisted queue review events for one target/version, optionally filtered by `candidate_id`

## Hard Rules

1. `DiscoveryPromotionDecision(requested_target=surface_catalog_candidate, decision=accepted)` does not mean final queue acceptance.
2. Final queue outcomes must come from `SurfaceCatalogCandidateReview`, not from reinterpreting the discovery-finding promotion decision.
3. Active queue views must not include terminal items.
4. Agent code must not write queue files or review-history files directly.
5. Review history must be available through a formal read model, not only by directory scanning.
