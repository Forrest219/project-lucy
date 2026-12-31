#!/usr/bin/env bash
set -euo pipefail

npm run --silent lint:spec
node scripts/gates/authoring-rules.mjs
node scripts/gates/export-ops-authors.mjs
npm run --silent lint:spec-docs
npm run --silent lint:uat-verdict
npm run --silent lint:e2e-ledger
npm run --silent lint:uat-anti-greenwash
