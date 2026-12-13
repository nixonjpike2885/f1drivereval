#!/bin/bash
# Pull this season's results and recompute ratings. Run weekly by scripts/install-weekly-update.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== $(date '+%Y-%m-%d %H:%M') update"
uv run python -m pipeline.ingest --season "$(date +%Y)"
uv run python -m pipeline.compute
