---
title: Session Entry Claim
status: draft
version: 0.1.0
claim_id: session-entry
capability_id: session.entry
verification_level: Verified
risk_level: medium
---

# Session Entry Claim

## Requirement

The target application can be entered into its main usable session surface through a bounded interaction sequence.

## Positive Signals

- transition to the expected main surface
- stable post-entry UI state
- expected window or structure change
- workflow-specific success signals captured in evidence

## Negative Signals

- explicit authentication failure
- crash or forced close
- repeated loop back to entry surface without success evidence
- contradictory evidence showing no meaningful progression

## Minimum Evidence Expectations

- before/after screenshots or equivalent visual evidence
- action trace for the bounded sequence
- transition summary or equivalent state-change description

## Review Questions

1. Did the evidence show a real transition into the usable session surface?
2. Is the claim over-relying on weak visual similarity or narrative interpretation?
3. Is there contrary evidence suggesting the entry sequence failed or stayed incomplete?

## Allowed Claim Levels

- `Observed`
- `Verified`
- `Unknown`

## Allowed Dispositions

- satisfied
- contradicted
- insufficient-evidence
- escalate
