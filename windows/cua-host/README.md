# OpenReverse CUA Host

OpenReverse-owned Windows-side runtime boundary for the CUA lane.

This host is not agent-facing. It provides a local loopback HTTP service for:

- `GET /health`
- `POST /preflight`
- `POST /execute`
- `POST /stop`

The current backend adapter is compatibility-oriented and delegates execution to
`windows-cua-lab` through a host-local backend engine runtime. The compatibility
path is owned inside `windows/cua-host`, while OpenReverse keeps lifecycle,
health, preflight, and execution-boundary ownership at the host edge.
