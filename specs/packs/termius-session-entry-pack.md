---
title: Termius Session Entry Pack
status: draft
version: 0.1.0
pack_id: termius-session-entry
target_class: terminal-client
target_process_names:
  - termius.exe
workflow_family: termius-connect-session
probe_ids:
  - bounded-cua-task
  - current-connection-snapshot
claim_bindings:
  - claim_id: network-backed-session-entry
    required_evidence_shape: session.entry.network_correlated
    required_lanes:
      - cua
      - network
    default_applicability: workflow:termius-connect-session
    required_probe_ids:
      - bounded-cua-task
      - current-connection-snapshot
---

# Termius Session Entry Pack

## Purpose

This is the first bounded Termius-oriented OpenReverse lane.

It is intentionally narrower than full verification. The goal is to test whether OpenReverse can combine a bounded UI/CUA task with current outbound connection evidence through the orchestration workflow runtime.

## Contract

- `network-backed-session-entry`

## Probes

- `bounded-cua-task`
- `current-connection-snapshot`

## Target

- process: `termius.exe`
- workflow family: `termius-connect-session`

## Rule

This pack does not treat network telemetry alone as sufficient proof of verified session entry.
