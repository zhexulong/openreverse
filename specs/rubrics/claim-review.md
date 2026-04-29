---
title: Claim Review Rubric
status: draft
version: 0.1.0
---

# Claim Review Rubric

Use this rubric when reviewing a claim result.

## What to Check

| Category | What to look for |
| --- | --- |
| Evidence Sufficiency | Required evidence present and tied to the claim |
| Contradiction | Signals that directly weaken or refute the claim |
| Overclaim | `Verified` assigned when evidence only supports `Observed` or `Unknown` |
| Provenance | Evidence comes from the current session and is clearly referenced |
| Escalation | Cases that should be marked for human review rather than forced to a binary outcome |

## Reviewer Output

The reviewer should produce structured output with:

- status
- issues
- confidence
- evidence refs
- escalation recommendation if needed

## Rule

Reviewer output is pressure-testing input, not free-form replacement policy.
