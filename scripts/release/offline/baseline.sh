#!/usr/bin/env bash
set -euo pipefail
rev=$1
e="$PWD/inbox/path-$SLOT"
mkdir "$e"
exec > >(tee "$e/gates.log") 2>&1
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
file="lucy-k8s-integration-delivery-$rev.tar.gz"
curl -fsSL --retry 5 -o "$temp/$file" "https://github.com/Forrest219/lucy-customer-delivery/releases/download/$rev/$file"
echo "$2  $temp/$file" | sha256sum -c -
tar -xzf "$temp/$file" -C "$temp"
pkg="$temp/${file%.tar.gz}"
archives=("$pkg"/image/*.tar)
[[ ${#archives[@]} == 1 ]]
config=$(cat "$pkg/image/image-config-id.txt")
test "$config" = "$3"
docker load -i "${archives[0]}"
old="$(cat "$pkg/image/image-repository.txt"):$(cat "$pkg/image/image-tag.txt")"
# Resolve the actual config from the pinned archive, even if the local store
# reports the manifest or index as its runtime ID.
export K8S_GATE_N1_IMAGE_ARCHIVE="${archives[0]}"
export K8S_GATE_N_IMAGE_ARCHIVE="$PWD/inbox/image.tar"
target=$(docker image inspect "$IMG" --format '{{.Id}}')
docker tag "$IMG" project-lucy:ci-n
test "$(docker image inspect project-lucy:ci-n --format '{{.Id}}')" = "$target"
echo "N-1 $rev $2 $old $config N $IMG $target"
docker tag "$old" project-lucy:ci-n-1
test "$(python3 -B scripts/deploy/image_identity.py --archive "$K8S_GATE_N1_IMAGE_ARCHIVE" \
  --docker-id "$(docker image inspect project-lucy:ci-n-1 --format '{{.Id}}')" | jq -er .configId)" = "$config"
export K8S_GATE_N1_CHART="$pkg/helm/lucy" K8S_GATE_N1_REF="published-package-$rev"
export K8S_GATE_SKIP_BUILD=1 K8S_GATE_SKIP_H4=0 K8S_GATE_FIXTURES="uid0 uid10001"
npm run gate:k8s-kind-h3
for fixture in uid0 uid10001; do
  cp -r inbox/k8s-h3-evidence-*/"$fixture" "$e/"
  cmp "$e/$fixture/imageid-pre.txt" "$e/$fixture/imageid-rollback.txt"
  test -s "$e/$fixture/imageid-target.txt"
done
cp inbox/k8s-h3-evidence-*/*.txt "$e/"
mv inbox/k8s-h3-evidence-* "$temp/checked"
