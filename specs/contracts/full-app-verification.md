---
title: Full App Verification Contract
status: draft
version: 0.1.0
---

# Full App Verification Contract

## Purpose

This contract defines the acceptance shape for an OpenReverse full-app verification session.

The session exists to determine whether the system has collected enough evidence to produce a structured result about a target application's behavior.

## Session Outcomes

Allowed top-level outcomes:

- `pass`
- `fail`
- `inconclusive`
- `escalate`

## Contract Shape

A verification session should:

1. identify the target and session scope,
2. load relevant claim and probe specs,
3. collect bounded real-world evidence,
4. produce structured claim results,
5. produce structured review assessments,
6. derive a final disposition,
7. emit a stable artifact bundle.

## Minimum Requirements

For a session to produce `pass`:

- all required claims must be satisfied,
- no blocking contradiction may remain unresolved,
- evidence references must be present for all satisfied required claims,
- and at least one review assessment must confirm there is no unresolved overclaim.

For a session to produce `fail`:

- one or more required claims must be decisively contradicted,
- or a contract-level blocking condition must be triggered.

For a session to produce `inconclusive`:

- required evidence is incomplete,
- or required claims remain unresolved without decisive contradiction.

For a session to produce `escalate`:

- the system detects contradictory high-signal evidence,
- repeated reviewer disagreement,
- malformed structured outputs,
- or a policy-defined need for human decision.

## Required Artifacts

- evidence index
- claim results
- review assessments
- final disposition
- human-readable summary

## Notes

This contract is intentionally product-level. Claim-specific correctness lives in `specs/claims/`. Bounded step expectations live in `specs/probes/`.
