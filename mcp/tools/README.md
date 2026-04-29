# MCP Tools

This directory contains the MCP-facing tool layer for OpenReverse.

## Why this layer exists

OpenReverse already has an internal capability structure under:

- `mcp/contracts/`
- `mcp/providers/`
- `mcp/adapters/`
- `mcp/session/`

That internal layering is useful for product-owned execution, evidence shaping, and session glue.

However, real MCP repositories commonly expose a **tool-oriented surface** at the boundary. This directory is that boundary layer.

## Rule

Tools in this directory should:

- expose stable capability calls,
- return structured outputs,
- stay generic enough for more than one workflow,
- and avoid embedding verification truth semantics.

They should not declare final pass/fail meaning.
