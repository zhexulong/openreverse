# MCP Server

This directory contains the SDK-backed server layer for OpenReverse.

## Purpose

OpenReverse already has:

- internal capability layers under `mcp/contracts`, `mcp/providers`, `mcp/adapters`, and `mcp/session`,
- MCP-facing tools under `mcp/tools`,
- and MCP-facing resources under `mcp/resources`.

This directory is the thin registration layer that turns those surfaces into real SDK-backed MCP servers.

## Current Shape

OpenReverse now uses three server factories:

- `create-openreverse-uia-server.mjs`
- `create-openreverse-cua-server.mjs`
- `create-openreverse-server.mjs`

The first two are the real lane boundaries.

The third is a compatibility facade that composes both lane registries plus product-level tools/resources.

## Rule

This layer should stay small:

- register tools,
- register resources,
- choose transport,
- and avoid embedding product semantics or duplicate execution logic.
