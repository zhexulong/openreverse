---
title: File Persistence Claim
status: draft
version: 0.1.0
claim_id: file-persistence
capability_id: document.file_persistence
verification_level: Verified
risk_level: medium
---

# File Persistence Claim

## Requirement

The target workflow produced a persistent filesystem-side effect consistent with the claimed save/export behavior.

## Positive Signals

- expected file created or updated
- file metadata change after action
- path and timestamp align with bounded action

## Negative Signals

- no file-system change after claimed persistence action
- file created outside permitted or expected location
- contradictory evidence showing operation cancellation or failure

## Minimum Evidence Expectations

- filesystem evidence or equivalent external side-effect observation
- action trace tying the effect to the bounded workflow
- if relevant, dialog/path evidence

## Review Questions

1. Is the file-system evidence directly tied to the claimed action?
2. Is the side effect strong enough for `Verified`, or does it only support `Observed`?
3. Is there any alternative explanation for the observed file change?

## Allowed Claim Levels

- `Observed`
- `Verified`
- `Unknown`

## Allowed Dispositions

- satisfied
- contradicted
- insufficient-evidence
- escalate
