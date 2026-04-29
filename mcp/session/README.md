# MCP Session Compatibility Layer

This directory is a compatibility holdover during the runtime-boundary refactor.

Rules:

- canonical workflow runtime belongs in `orchestration/`
- canonical evidence/index writes belong in `evidence/`
- target-specific runtime, plans, selectors, guidance, and pilots are intentionally kept outside this public compatibility layer
- files left here should be generic MCP-specific compatibility helpers only

New runtime ownership or target-specific workflow code should not be added under `mcp/session/`.
