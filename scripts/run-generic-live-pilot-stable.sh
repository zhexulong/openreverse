#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

# Keep this wrapper scoped to the lower-level generic pilot substrate. Interactive
# harness behavior for specific live targets belongs in dedicated wrapper scripts.
cd "${REPO_ROOT}"

exec node --input-type=module -e "import { printUsage, resolveGenericLivePilotCliOptions, runGenericLivePilot } from './scripts/run-generic-live-pilot.mjs'; const options = await resolveGenericLivePilotCliOptions({ argv: process.argv.slice(1), env: process.env, repoRoot: process.cwd() }); if (options.help) { printUsage(); } else { const result = await runGenericLivePilot(options); process.stdout.write(JSON.stringify(result, null, 2) + '\n'); }" -- "$@"
