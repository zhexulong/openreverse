---
title: Bounded CUA Task Probe
status: draft
version: 0.1.0
probe_id: bounded-cua-task
supported_lanes:
  - cua
produced_evidence_shapes:
  - session.entry.network_correlated
default_artifact_kinds:
  - cua_report
  - action_trace
---

# Bounded CUA Task Probe

## Purpose

Check that a bounded CUA execution reached the intended target workflow surface strongly enough to be joined with other evidence.

## Expected Positive Signals

- bounded task completes without contradiction
- observation or verifier output points to the intended session surface
- replay or action trace remains within the intended workflow window

## Failure Signals

- bounded task refuses or drifts away from the intended surface
- the result remains ungrounded or contradictory
- only a planner narrative exists with no structured report

## Output Expectation

Return a structured task result with report refs, replay/verifier refs when available, and an explicit outcome.
