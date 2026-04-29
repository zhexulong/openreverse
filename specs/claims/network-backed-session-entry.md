---
title: Network-Backed Session Entry Claim
status: draft
version: 0.1.0
claim_id: network-backed-session-entry
capability_id: session.entry.network_backed
verification_level: Observed
risk_level: high
---

# Network-Backed Session Entry Claim

## Requirement

The session appears to enter a real remote host workflow with supporting network side effects, but only when network evidence is joined with bounded UI/workflow evidence.

## Positive Signals

- UI evidence suggests host workflow entry or host-session focus
- outbound network effects align with the expected protocol and destination class
- both signals are tied to the same bounded interaction window

## Negative Signals

- network effects exist without bounded UI grounding
- UI suggests host focus but no corroborating network evidence exists
- only inferred telemetry exists and no stronger session-entry evidence is present

## Minimum Evidence Expectations

- one bounded UI/CUA probe artifact
- one network evidence capture result
- explicit review of whether the combined evidence reaches only `Observed` or stronger

## Review Questions

1. Does the evidence jointly support a host-session transition, or only a weaker host-focused state?
2. Is network evidence merely corroborating, or is the claim over-relying on it as the sole proof?
3. Should this run remain `Observed` or `inconclusive` rather than `Verified`?

## Allowed Claim Levels

- `Observed`
- `Inferred`
- `Unknown`

## Allowed Dispositions

- satisfied
- contradicted
- insufficient-evidence
- escalate
