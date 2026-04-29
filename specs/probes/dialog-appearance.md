---
title: Dialog Appearance Probe
status: draft
version: 0.1.0
probe_id: dialog-appearance
supported_lanes:
  - uia
produced_evidence_shapes:
  - ui.dialog_appearance
default_artifact_kinds:
  - uia_snapshot
  - screenshot
---

# Dialog Appearance Probe

## Purpose

This probe checks whether a bounded action caused the expected dialog or modal surface to appear.

## Expected Positive Signals

- new dialog window
- changed accessibility structure indicating modal presence
- OCR or visible text matching expected dialog intent

## Failure Signals

- no structural or visual change
- contradictory window transition
- explicit error surface instead of expected dialog

## Output Expectation

The probe should produce a structured step-level result with evidence refs and an explicit outcome.
