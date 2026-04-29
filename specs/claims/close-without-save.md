---
title: Close Without Save Claim
status: draft
version: 0.1.0
claim_id: close-without-save
capability_id: document.close_without_save
verification_level: Verified
risk_level: medium
---

# Close Without Save Claim

## Requirement

After post-save unsaved edits, the workflow can explicitly branch through a close-without-save path and return to a blank or equivalent unsaved-document reset state.

## Positive Signals

- close confirmation appears after unsaved edits
- explicit no-save action is recorded
- UI returns to blank document or equivalent reset state

## Negative Signals

- no close confirmation after unsaved edits
- save is implicitly forced instead of exposing a branch
- post-close state does not match expected reset behavior

## Minimum Evidence Expectations

- action trace for close request and dismissal path
- visual or structural evidence of the confirmation branch
- post-close evidence for reset state

## Review Questions

1. Did the workflow genuinely return to a blank/reset document state?
2. Is the close-without-save branch explicitly evidenced rather than implied?
3. Is there any evidence that the document was actually saved instead of discarded?

## Allowed Claim Levels

- `Observed`
- `Verified`
- `Unknown`

## Allowed Dispositions

- satisfied
- contradicted
- insufficient-evidence
- escalate
