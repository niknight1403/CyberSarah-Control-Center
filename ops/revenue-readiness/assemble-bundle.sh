#!/usr/bin/env bash
# Copy the standalone source and templates only. Never copy a config or secret.
set -euo pipefail
umask 077
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
dst=${1:?Pass a new output directory}
mkdir -- "$dst"
install -d -- "$dst"/{ops/revenue-readiness,scripts/sql,deploy}
from="$root/ops/revenue-readiness"
install -m 0644 "$from"/deploy/standalone/{README.md,package.json,package-lock.json} "$dst"/
install -m 0644 "$from"/deploy/{nginx-location.conf,cybersarah-revenue-readiness.service} "$dst"/deploy/
install -m 0644 "$from"/{bridge.mjs,start.mjs} "$dst"/ops/revenue-readiness/
install -m 0644 "$root"/scripts/revenue-readiness-{schema,bridge}.mjs "$dst"/scripts/
install -m 0644 "$root"/scripts/sql/setup-revenue-readonly.sql "$dst"/scripts/sql/
