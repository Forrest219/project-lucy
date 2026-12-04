#!/bin/sh
# Host selection for the image build. No network and no package install.
set -eu

script=$(CDPATH= cd -- "$(dirname "$0")" && pwd)/docker-build-mirrors.sh

expect_eq() {
  name=$1
  got=$2
  want=$3
  if [ "$got" != "$want" ]; then
    echo "$name" >&2
    echo "got:" >&2
    printf '%s\n' "$got" >&2
    echo "want:" >&2
    printf '%s\n' "$want" >&2
    exit 1
  fi
}

unset APT_MIRROR NPM_REGISTRY UV_INDEX_URL GO_DOWNLOAD_BASE || true

expect_eq "default apt hosts" "$(sh "$script" hosts apt)" "deb.debian.org
mirrors.tuna.tsinghua.edu.cn
mirrors.aliyun.com
mirrors.cloud.tencent.com"

expect_eq "default npm registries" "$(sh "$script" hosts npm)" "https://registry.npmjs.org
https://registry.npmmirror.com
https://mirrors.cloud.tencent.com/npm/"

expect_eq "default pypi indexes" "$(sh "$script" hosts pypi)" "https://pypi.org/simple
https://pypi.tuna.tsinghua.edu.cn/simple/
https://mirrors.aliyun.com/pypi/simple/
https://mirrors.cloud.tencent.com/pypi/simple/"

expect_eq "pinned apt host" "$(APT_MIRROR=mirrors.example.test sh "$script" hosts apt)" "mirrors.example.test"
expect_eq "pinned npm registry" "$(NPM_REGISTRY=registry.example.test sh "$script" hosts npm)" "https://registry.example.test"
expect_eq "pinned pypi index" "$(UV_INDEX_URL=https://pypi.example.test/simple/ sh "$script" hosts pypi)" "https://pypi.example.test/simple/"

expect_eq "official apt timeout" "$(sh "$script" seconds apt deb.debian.org)" "30"
expect_eq "domestic apt timeout" "$(sh "$script" seconds apt mirrors.aliyun.com)" "600"
expect_eq "pinned apt timeout" "$(APT_MIRROR=mirrors.example.test sh "$script" seconds apt mirrors.example.test)" "600"
expect_eq "official npm timeout" "$(sh "$script" seconds npm https://registry.npmjs.org)" "120"
expect_eq "domestic npm timeout" "$(sh "$script" seconds npm https://registry.npmmirror.com)" "600"
expect_eq "official pypi timeout" "$(sh "$script" seconds pypi https://pypi.org/simple)" "60"
expect_eq "pinned npm timeout" "$(NPM_REGISTRY=registry.example.test sh "$script" seconds npm https://registry.example.test)" "600"
expect_eq "pinned pypi timeout" "$(UV_INDEX_URL=https://pypi.example.test sh "$script" seconds pypi https://pypi.example.test)" "600"
expect_eq "Go fallback hosts" "$(sh "$script" hosts go)" "https://dl.google.com/go
https://mirrors.aliyun.com/golang"
expect_eq "official Go timeout" "$(sh "$script" seconds go https://dl.google.com/go)" "20"
expect_eq "pinned Go timeout" "$(GO_DOWNLOAD_BASE=https://go.example.test sh "$script" seconds go https://go.example.test)" "90"

# Exercise checksum promotion/failure and npm deadline invocation without network.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT HUP INT TERM
mkdir "$work/bin"
export LUCY_TEST_CALLS="$work/calls"
cat > "$work/bin/timeout" <<'SH'
#!/bin/sh
if [ "$1" = "--kill-after=5" ]; then
  printf 'kill-grace 5\n' >> "$LUCY_TEST_CALLS"
  shift
fi
printf 'timeout %s\n' "$1" >> "$LUCY_TEST_CALLS"
shift
exec "$@"
SH
cat > "$work/bin/curl" <<'SH'
#!/bin/sh
while [ "$#" -gt 0 ]; do
  case "$1" in -o) target=$2; shift 2 ;; *) shift ;; esac
done
printf abc > "$target"
SH
cat > "$work/bin/npm" <<'SH'
#!/bin/sh
printf 'npm %s\n' "$*" >> "$LUCY_TEST_CALLS"
exit 0
SH
if ! command -v sha256sum >/dev/null 2>&1; then
  cat > "$work/bin/sha256sum" <<'SH'
#!/bin/sh
exec shasum -a 256 "$@"
SH
fi
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH"
export GO_VERSION=1.27.4 TARGETARCH=arm64 GO_DOWNLOAD_BASE=https://go.example.test
export GO_SHA256_LINUX_ARM64=ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
sh "$script" go-download "$work/go.tgz" >/dev/null
expect_eq "verified archive promoted" "$(cat "$work/go.tgz")" abc
rm "$work/go.tgz"
if GO_SHA256_LINUX_ARM64=0000000000000000000000000000000000000000000000000000000000000000 \
  sh "$script" go-download "$work/go.tgz" >/dev/null 2>&1; then
  echo "bad checksum was accepted" >&2; exit 1
fi
[ ! -e "$work/go.tgz" ] && [ ! -e "$work/go.tgz.part" ]
NPM_REGISTRY=registry.example.test sh "$script" npm ci >/dev/null
grep -q 'timeout 600' "$LUCY_TEST_CALLS"
grep -q 'kill-grace 5' "$LUCY_TEST_CALLS"
grep -q -- '--fetch-retries=1 --fetch-timeout=20000' "$LUCY_TEST_CALLS"

echo "docker-build-mirrors.test: ok"
