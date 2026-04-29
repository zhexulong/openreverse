# OpenReverse MCP Layer

This directory is the local home for all MCP-related code actively used by OpenReverse.

## Purpose

OpenReverse now assumes that product-used MCP code should live inside this repository.

This does **not** mean OpenReverse should fork or reinvent a brand-new broker runtime when an accepted bounded broker already exists. The intended model is:

- reuse the accepted broker/runtime lane where possible,
- keep OpenReverse's product-facing transport/client/adapter and MCP-specific compatibility code local,
- and avoid coupling OpenReverse directly to legacy runner semantics.

This directory should contain only the MCP layer that OpenReverse actually owns or depends on directly, such as:

- local MCP-facing contracts,
- provider wrappers/adapters,
- tool-facing capability exposure,
- resource projection / read-surface glue,
- transport/runtime helpers that exist specifically to expose MCP lanes safely,
- and generic compatibility helpers that preserve stable imports while canonical runtime/evidence ownership lives outside `mcp/`.

## Non-Goal

This directory is **not** intended to become a giant generic desktop automation platform.

The goal is local product ownership and clarity, not infrastructure sprawl.

## Initial Layout

```text
mcp/
├── contracts/
├── providers/
├── adapters/
├── tools/
├── resources/
├── server/
├── runtime/
└── session/   # compatibility shims only
```

## Current Status

This directory is no longer empty scaffolding.

It now contains the local MCP-facing implementation layers for the generic OpenReverse protocol edge:

- contract validators,
- MCP resources that project persisted evidence,
- lane-specific server registration,
- and generic compatibility helpers under `mcp/session/*`.

It also now contains the first MCP-facing tool layer for reusable capability exposure:

- CUA probe tool
- network evidence capture tool
- local tool registry

And it now includes an SDK-backed server registration layer under `mcp/server/` for stdio-based MCP exposure.

For the network lane specifically, MCP-facing consumers should now treat the canonical flow contract as:

- `protocol_family`
- `transport`
- `endpoint`
- `started_at`
- `finished_at`
- `facets`

Legacy flow fields that may still appear in persisted artifacts or transitional provider results, such as `protocol`, `host`, `port`, `first_seen_at`, `last_seen_at`, `request_ref`, or `tls`, are compatibility-only and should not be used as the preferred read shape in new MCP consumers.

That server layer is no longer a single flat surface:

- `openreverse-uia` owns UIA-grounded tools
- `openreverse-cua` owns visual CUA probe tools
- `openreverse` remains as a compatibility facade

Canonical runtime ownership now lives under `orchestration/`, and canonical evidence ownership under `evidence/`. Target-specific proof assets used for internal validation are intentionally outside this public surface.

`mcp/` remains the stable protocol edge and compatibility layer, not the long-term home for workflow/evidence truth.
