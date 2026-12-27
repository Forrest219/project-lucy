#!/usr/bin/env bash
set -euo pipefail
exec > >(tee "$OUT/evidence/G7.log") 2>&1
tarball="$OUT/lucy-k8s-integration-delivery-$REV.tar.gz"
bash scripts/gates/verify-k8s-package.sh --tar "$tarball" --outer-sha256 "$tarball.sha256"
bash scripts/release/verify-customer-image.sh "$IMG" "$VERSION" "$KTX_VERSION" "$SHA"
test "$(docker image inspect "$IMG" --format '{{.Id}}')" = "$(jq -r .dockerId "$SRC/image.json")"
python3 -B scripts/release/offline/proof.py check-proof \
  --file "$SRC/build-proof.json" --receipt "$SRC/image.json" --image "$IMG" \
  --product-version "$VERSION" --git-sha "$SHA"
git ls-files -z docs/user-guide docs/SYSTEM_HANDBOOK.md | xargs -0 sha256sum | LC_ALL=C sort > "$OUT/evidence/source-help.txt"
file=deploy/compose/.offline-check.yml
trap 'docker compose -f "$file" -p lucy-offline-check down; rm -f "$file"' EXIT
cat > "$file" <<YAML
services:
  probe:
    image: $IMG
    pull_policy: never
    network_mode: none
    entrypoint: ["/bin/sh", "-ec"]
YAML
docker compose -f "$file" -p lucy-offline-check run --rm -T -e "WANT=$SHA" -e "VERSION=$VERSION" -e "KTX=$KTX_VERSION" probe '
  test "$(id -u)" = 10001
  test "$LUCY_VERSION" = "$VERSION"
  test "$(cat /app/BUILD_REVISION)" = "$WANT"
  test -z "${LUCY_GIT_SHA:-}"
  cd /app
  for name in qa plans specs reviews; do test ! -e "docs/$name"; done
  test -s docs/SYSTEM_HANDBOOK.md
  find docs/user-guide docs/SYSTEM_HANDBOOK.md -type f -exec sha256sum {} +
  /home/lucy/.ktx/runtime/"$KTX"/.venv/bin/python -c "import platform; assert platform.machine()==\"x86_64\""
  ktx --project-dir /app/project-template sl --connection-id customer-db validate ceo_metric_snapshot >&2
' | LC_ALL=C sort > "$OUT/evidence/image-help.txt"
diff -u "$OUT/evidence/source-help.txt" "$OUT/evidence/image-help.txt"
echo "G7 offline revision $SHA, product, Python, validate, UID and help content OK"
