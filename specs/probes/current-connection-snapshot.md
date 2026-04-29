---
title: Current Connection Snapshot Probe
status: draft
version: 0.1.0
probe_id: current-connection-snapshot
supported_lanes:
  - network
produced_evidence_shapes:
  - session.entry.network_correlated
default_artifact_kinds:
  - network_capture
  - network_summary
---

# Current Connection Snapshot Probe

## Purpose

Check that the current network view exposes connection evidence that can be correlated with the bounded target workflow window.

## Expected Positive Signals

- current connection snapshot identifies outbound activity for the target process
- protocol or destination evidence aligns with the intended target class
- timing remains compatible with the bounded workflow step window

## Failure Signals

- no target-owned connection evidence exists
- only unrelated background traffic is visible
- the connection evidence cannot be tied to the bounded workflow window

## Output Expectation

Return a structured snapshot result with capture refs or summary refs and an explicit correlation verdict.
