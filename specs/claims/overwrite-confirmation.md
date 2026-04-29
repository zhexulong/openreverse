---
title: Overwrite Confirmation Claim
status: draft
version: 0.1.0
claim_id: overwrite-confirmation
capability_id: document.overwrite_confirmation
verification_level: Verified
risk_level: medium
---

# Overwrite Confirmation Claim

## Requirement

When a save target already exists, the workflow exposes an explicit overwrite confirmation branch rather than silently replacing the file without observable branch evidence.

## Positive Signals

- overwrite confirmation dialog or equivalent branch surface appears
- explicit confirmation action is recorded
- subsequent filesystem evidence is consistent with an overwrite outcome

## Negative Signals

- overwrite occurs with no observable branch evidence where a branch is expected
- no overwrite branch appears despite evidence that the target already existed
- contradictory evidence indicates save did not progress through overwrite handling

## Minimum Evidence Expectations

- branch-visible UI evidence
- action trace for overwrite confirmation
- filesystem effect after confirmation

## Review Questions

1. Was the overwrite branch explicitly observed, or only inferred from the final file state?
2. Is the filesystem effect actually tied to the overwrite branch?
3. Is there a simpler explanation, such as a first-time save rather than an overwrite?

## Allowed Claim Levels

- `Observed`
- `Verified`
- `Unknown`

## Allowed Dispositions

- satisfied
- contradicted
- insufficient-evidence
- escalate
