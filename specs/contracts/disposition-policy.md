---
title: Disposition Policy
status: draft
version: 0.1.0
---

# Disposition Policy

## Purpose

This policy defines the allowed final dispositions for a verification run.

## Dispositions

### pass

Use when all required claims are satisfied to the standard defined by their specs and no unresolved blocking contradiction remains.

### fail

Use when required claims are decisively refuted or a hard blocking condition is triggered.

### inconclusive

Use when the session cannot honestly produce pass or fail because evidence is incomplete, contradictory without resolution, or insufficient for required claims.

### escalate

Use when a human or stronger adjudication lane is required.

## Escalation Triggers

- persistent reviewer disagreement on a required claim
- contradictory high-signal evidence
- malformed structured skill output
- safety/policy boundaries requiring human approval

## Rule

Do not compress `inconclusive` or `escalate` into `fail` merely to make the workflow simpler.
