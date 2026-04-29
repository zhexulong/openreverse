# OpenReverse Network Host

This directory contains the Windows-only network capture worker owned by `OpenReverse`. It is the in-repo worker that backs the `wsl_to_windows` topology for the `openreverse-network` MCP lane.

## Layout

- `src/openreverse-network-worker.mjs`: HTTP control plane and mitmdump lifecycle manager
- `src/openreverse-network-worker-cli.mjs`: CLI wrapper that starts the worker and keeps the process alive
- `scripts/start-openreverse-network-host.ps1`: start or reconnect to the worker, then print parseable metadata for the WSL orchestrator
- `scripts/stop-openreverse-network-host.ps1`: stop the worker by PID or persisted metadata
- `.runtime/network-host-instance.json`: persisted runtime metadata for the active worker instance

## Contract

The worker exposes:

- `GET /health`
- `POST /captures/start`
- `POST /captures/stop`
- `POST /captures/status`
- `POST /captures/session`
- `POST /requests/list`
- `POST /requests/get`
- `POST /flows/list`
- `POST /flows/get`
- `POST /flows/summary`
- `POST /captures/spool/manifest`
- `POST /captures/spool/pull`

These endpoints are the internal `wsl_to_windows` worker transport. They return
raw spool-compatible request/flow payloads so the WSL-side provider can sync
artifacts and project them into the canonical MCP contract. They are not the
agent-facing public schema.

Capture identity is session-scoped. Any endpoint that resolves a concrete
capture now requires `sessionId` alongside `captureId`, and the dedicated
`POST /captures/session` lookup exists for bounded same-session reconciliation.

For `POST /captures/start` in `local` mode, the worker resolves
`targetProcessName` against the live Windows process list before composing the
mitmproxy `local:<target>` argument. This preserves the agent-facing request
shape while aligning the spawned Windows local capture with mitmproxy_rs's
current case-sensitive process-path matching.

The start script prints parseable lines for the Node runtime manager:

- `NETWORK_WORKER_PID=...`
- `NETWORK_WORKER_ENDPOINT=...`
- `NETWORK_WORKER_ID=...`
- `NETWORK_WORKER_LOG_PATH=...`
- `NETWORK_WORKER_TOKEN=...`

## Validation

Run the Node-side wiring checks from the repo root:

```bash
cd /home/prosumer/agent/reverse/OpenReverse
node --test tests/network-host-layout.test.mjs tests/network-host-runtime.test.mjs tests/windows-network-worker-cli.test.mjs tests/windows-network-worker-client.test.mjs tests/windows-network-worker-server.test.mjs
```
