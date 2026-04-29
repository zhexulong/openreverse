# MCP Resources

This directory contains OpenReverse's MCP-facing read-only resource layer.

## Why this layer exists

After comparing OpenReverse against official MCP references, the biggest missing boundary was not another internal adapter category, but a **resource-oriented surface**.

Official MCP server layouts commonly separate:

- tools for actions and active queries,
- resources for browsable read-only state,
- prompts for guided interaction.

For OpenReverse, the most natural initial resources are verification artifacts and session outputs.

## Rule

Resources in this directory should:

- expose stable read-only session state,
- map cleanly to generated artifacts,
- avoid embedding final product semantics beyond what the artifacts already contain,
- and remain useful across more than one workflow.
