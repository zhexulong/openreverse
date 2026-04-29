---
title: Filesystem Side Effect Probe
status: draft
version: 0.1.0
probe_id: filesystem-side-effect
supported_lanes:
  - filesystem
produced_evidence_shapes:
  - filesystem.persistence_side_effect
  - document.overwrite_confirmation_branch
default_artifact_kinds:
  - filesystem_observation
  - action_trace
---

# Filesystem Side Effect Probe

## Purpose

This probe checks whether a bounded action produced the expected filesystem effect.

## Expected Positive Signals

- file created
- file modified
- path aligns with chosen target

## Failure Signals

- no file change
- unexpected path
- evidence that the action was canceled or failed

## Output Expectation

The probe should return structured evidence references and a clear step result rather than prose-only judgment.
