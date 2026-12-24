#!/usr/bin/env bash
# Fail before building. The packager repeats its regressions against the final inputs.
set -Eeuo pipefail
cd "$(dirname "$0")/../.."
node -e "require('./webui/node_modules/yaml'); require('yaml')"
docker context show
docker buildx version
helm version --short
kubectl version --client
npm run lint:version
npm run lint:release-ledger
npm run gate:k8s-static
npm run smoke:p0:headless-config -- --root customer-config.example
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
cp -R customer-config.example "$fixture/synthetic"
openssl rand -hex 24 > "$fixture/synthetic/.ktx/secrets/customer-db-password"
npm run smoke:p0:headless-config -- --root "$fixture/synthetic" --require-secret-files
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/deploy -p 'test_*.py' -q
node --test scripts/deploy/probe-customer-auth-state.test.mjs \
  scripts/release/customer-bootstrap-state.test.mjs scripts/release/build-bootstrap-attachment.test.mjs \
  scripts/gates/build-k8s-delivery-package.test.mjs scripts/release/delivery.test.mjs
