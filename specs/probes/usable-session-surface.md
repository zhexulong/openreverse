---
title: Usable Session Surface Probe
status: draft
version: 0.1.0
probe_id: usable-session-surface
supported_lanes:
  - uia
produced_evidence_shapes:
  - ui.session_entry_surface
default_artifact_kinds:
  - uia_snapshot
  - screenshot
---

# Usable Session Surface Probe

## Purpose

Check that the target has reached its bounded main usable surface rather than remaining in a launcher, splash, or pre-entry state.

## Expected Positive Signals

- expected main surface is foregrounded or structurally present
- focusable controls or document/session surface is available
- the workflow can begin bounded interaction from this surface

## Failure Signals

- entry surface remains blocked or incomplete
- only a transient splash or loading surface is visible
- no stable usable surface can be grounded

## Output Expectation

Return a structured step result with evidence refs for the bounded usable surface.
