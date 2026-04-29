---
title: Reset To Blank Document Probe
status: draft
version: 0.1.0
probe_id: reset-to-blank-document
supported_lanes:
  - uia
produced_evidence_shapes:
  - document.close_without_save_reset
default_artifact_kinds:
  - uia_snapshot
  - screenshot
---

# Reset To Blank Document Probe

## Purpose

Check that the application returns to a blank or equivalent reset document state after the close-without-save branch.

## Expected Positive Signals

- blank document surface
- title or structural reset
- no retained unsaved content from the discarded edit path

## Failure Signals

- content remains from the discarded edit path
- save branch executed instead of discard branch
- state remains ambiguous

## Output Expectation

Return a structured step result with post-close evidence refs.
