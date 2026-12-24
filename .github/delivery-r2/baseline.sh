#!/usr/bin/env bash
set -euo pipefail
rev=$1
e="$PWD/$OUT/evidence/$rev"
mkdir "$e"
exec > >(tee "$e/gates.log") 2>&1
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
file="lucy-k8s-integration-delivery-$rev.tar.gz"
curl -fsSL --retry 5 -o "$temp/$file" "https://github.com/Forrest219/lucy-customer-delivery/releases/download/$rev/$file"
echo "$2  $temp/$file" | sha256sum -c -
tar -xzf "$temp/$file" -C "$temp"
pkg="$temp/${file%.tar.gz}"
docker load -i "$(echo "$pkg"/image/*.tar)"
old="$(cat "$pkg/image/image-repository.txt"):$(cat "$pkg/image/image-tag.txt")"
config=$(cat "$pkg/image/image-config-id.txt")
test "$(docker image inspect "$old" --format '{{.Id}}')" = "$config"
target=$(jq -r .dockerId "$OUT/image.json")
test "$(docker image inspect project-lucy:ci-n --format '{{.Id}}')" = "$target"
echo "N-1 $rev $2 $old $config N $IMG $target"
docker tag "$old" project-lucy:ci-n-1
export K8S_GATE_N1_CHART="$pkg/helm/lucy" K8S_GATE_N1_REF="published-package-$rev"
npm run gate:k8s-kind-h3
for fixture in uid0 uid10001; do
  cp -r inbox/k8s-h3-evidence-*/"$fixture" "$e/"
  cmp "$e/$fixture/imageid-pre.txt" "$e/$fixture/imageid-rollback.txt"
  test -s "$e/$fixture/imageid-target.txt"
done
cp inbox/k8s-h3-evidence-*/*.txt "$e/"
mv inbox/k8s-h3-evidence-* "$temp/checked"
docker image rm project-lucy:ci-n-1 "$old"
df -h .
