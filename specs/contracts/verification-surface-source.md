---
title: Verification Surface Source Contract
status: draft
version: 0.1.0
---

# Verification Surface Source Contract

## Purpose

This contract defines the repo-owned source-of-truth shape for Layer A verification surface metadata.

It exists to prevent `VerificationSurfaceCatalog` from being reconstructed by ad-hoc prose parsing or runtime inference.

## Source Files

The authoritative source is split across:

- `specs/claims/*.md`
- `specs/probes/*.md`
- `specs/packs/*.md`

An optional machine-readable materialization may exist at:

- `specs/catalogs/verification-surface-catalog.json`

If present, that JSON file is a generated projection of the markdown source above, not an independent hand-maintained truth source.

## Claim Source Contract

Every claim spec frontmatter must include:

- `claim_id`
- `capability_id`
- `verification_level`
- `risk_level`

These fields own stable claim semantics.

`verification_level` must reuse the canonical vocabulary from `specs/contracts/claim-levels.md`, rather than introducing a second lowercase or pack-local variant.

They do not own pack-specific grounding requirements such as:

- `required_evidence_shape`
- `required_lanes`
- `default_applicability`

Those belong to pack claim bindings.

## Probe Source Contract

Every probe spec frontmatter must include:

- `probe_id`
- `supported_lanes`
- `produced_evidence_shapes`
- `default_artifact_kinds`

`supported_lanes` should use stable lane ids. Current repo examples include:

- `uia`
- `cua`
- `network`
- `filesystem`

`produced_evidence_shapes` must use stable ids rather than prose sentences. Example forms:

- `ui.session_entry_surface`
- `filesystem.persistence_side_effect`
- `session.entry.network_correlated`

## Pack Source Contract

Every pack spec frontmatter must include:

- `pack_id`
- `target_class`
- `target_process_names`
- `workflow_family`
- `probe_ids`
- `claim_bindings`

Each `claim_binding` must include:

- `claim_id`
- `required_evidence_shape`
- `required_lanes`
- `default_applicability`
- `required_probe_ids`

Branch-specific claims do not need a second schema shape.
They stay in the same `claim_bindings` list and are distinguished by `default_applicability`, for example:

- `branch:overwrite-confirmation`
- `branch:close-without-save`

`default_applicability` should be a stable selector string, not a prose sentence. Current accepted forms are:

- `workflow:<workflow_family>`
- `branch:<branch_name>`
- `pack:<pack_id>`

## Compilation Rule

`VerificationSurfaceCatalog` is compiled from `pack.claim_bindings`, joined with claim-level semantics:

1. take one `claim_binding`
2. resolve `claim_id` into a claim spec
3. emit one catalog entry
4. copy:
   - `claim_id` from the binding
   - `capability_id`, `verification_level`, `risk_level` from the claim spec
   - `required_evidence_shape`, `required_lanes`, `default_applicability` from the binding
   - `target_class` from the pack spec

Recommended `catalog_id` shape:

- `pack:<pack_id>@<version>`

## Validation Rule

Source validation must fail if:

- a referenced claim does not exist
- a referenced probe does not exist
- `required_probe_ids` is empty
- any required lane is unsupported by all referenced probes
- `required_evidence_shape` is absent from the union of referenced probes' `produced_evidence_shapes`

This validation happens at spec/source compilation time, not during session execution.

## Hard Rule

Layer A fields must never be inferred from prose-only sections like:

- `## Requirement`
- `## Positive Signals`
- `## Intended Flow`

Those sections remain human-readable explanation, not machine-owned field authority.
