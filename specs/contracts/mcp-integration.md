---
title: MCP Integration Contract
status: draft
version: 0.1.0
---

# MCP Integration Contract

## Purpose

Define how OpenReverse uses MCP-backed capabilities.

## MCP Responsibilities

- bounded desktop interaction
- screenshot capture
- accessibility / OCR capture
- filesystem checks
- process/window observation
- telemetry capture when available
- agent-consumable diagnostics when the foreground host needs human input

## Rule

MCP tools provide actions and observations. They do not define verification truth.

## Evidence Requirement

All MCP-driven verification workflows should preserve references that can be attached to claim and review outputs.
