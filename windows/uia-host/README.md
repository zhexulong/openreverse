# OpenReverse UIA Host

This directory contains the Windows-only UIA host owned by `OpenReverse`. It is the in-repo FlaUI runtime that backs the UIA MCP lane when no external broker endpoint is supplied.

## Layout

- `src/OpenReverse.UiaHost/`: ASP.NET host and FlaUI-backed UIA session
- `tests/OpenReverse.UiaHost.Tests/`: host and helper regression tests
- `scripts/start-openreverse-uia-host.ps1`: build and start the host, then poll `/health`
- `scripts/stop-openreverse-uia-host.ps1`: stop the host by PID or persisted metadata
- `scripts/test-openreverse-uia-host.ps1`: smoke the lifecycle with `start -> /health -> stop`
- `.runtime/uia-host-instance.json`: persisted runtime metadata for the active instance

## Contract

The host exposes:

- `GET /health`
- `POST /v1/action`

`/health` returns `status`, `host`, `port`, `processId`, `windows`, `runtime`, and `timestamp`.

`/v1/action` accepts the current OpenReverse request envelope and returns `status`, `artifacts`, `stateHandle`, `safetyEvent`, and `error`.

## Script Usage

Start the host:

```powershell
pwsh ./windows/uia-host/scripts/start-openreverse-uia-host.ps1
```

Start on a custom endpoint:

```powershell
pwsh ./windows/uia-host/scripts/start-openreverse-uia-host.ps1 -BrokerEndpoint http://127.0.0.1:49810
```

Stop the active host:

```powershell
pwsh ./windows/uia-host/scripts/stop-openreverse-uia-host.ps1
```

Run the lifecycle smoke:

```powershell
pwsh ./windows/uia-host/scripts/test-openreverse-uia-host.ps1
```

The default endpoint used by the scripts is:

```text
http://127.0.0.1:59123
```

The start script prints parseable lines for the Node runtime manager:

- `BROKER_PID=...`
- `BROKER_ENDPOINT=...`
- `BROKER_EXE_PATH=...`

## Validation

Run the C# tests on a Windows machine with `.NET 8` installed:

```powershell
dotnet test .\windows\uia-host\tests\OpenReverse.UiaHost.Tests\OpenReverse.UiaHost.Tests.csproj
```

Run the Node-side runtime wiring checks from the repo root:

```bash
cd /home/prosumer/agent/reverse/OpenReverse
node --test tests/uia-host-runtime.test.mjs tests/uia-tools.test.mjs tests/mcp-server.test.mjs
```
