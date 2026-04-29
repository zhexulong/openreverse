---
title: Sandbox Path Entry Probe
status: draft
version: 0.1.0
probe_id: sandbox-path-entry
supported_lanes:
  - uia
produced_evidence_shapes:
  - filesystem.persistence_side_effect
default_artifact_kinds:
  - uia_snapshot
  - action_trace
---

# Sandbox Path Entry Probe

## Purpose

Check that the save workflow enters a path under the allowed sandbox root instead of drifting into arbitrary user paths.

## Expected Positive Signals

- file path text entered into the Save As path field
- path is under the declared sandbox root

## Failure Signals

- path is absent or unreadable
- path points outside sandbox
- evidence suggests the workflow attempted a blocked target path

## Output Expectation

Return a step-level result with the captured path value or path evidence reference.
