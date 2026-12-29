#!/usr/bin/env bash
# BloodCP public release installer entry point.
# Delegates to the bundled installer under src/deploy/setup.sh so all paths
# resolve inside this release directory.
set -Eeuo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$HERE/src/deploy/setup.sh" "$@"
