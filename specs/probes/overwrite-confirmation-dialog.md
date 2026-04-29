---
title: Overwrite Confirmation Dialog Probe
status: draft
version: 0.1.0
probe_id: overwrite-confirmation-dialog
supported_lanes:
  - uia
produced_evidence_shapes:
  - document.overwrite_confirmation_branch
default_artifact_kinds:
  - uia_snapshot
  - screenshot
---

# Overwrite Confirmation Dialog Probe

## Purpose

Check that an explicit overwrite confirmation branch appears when the save target already exists.

## Expected Positive Signals

- overwrite dialog or equivalent confirmation surface
- explicit confirm action target visible

## Failure Signals

- overwrite branch absent when expected
- workflow proceeds without explicit branch evidence

## Output Expectation

Return a structured step result with evidence refs for branch visibility and confirmation action.
