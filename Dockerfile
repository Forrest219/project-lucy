# Uses the bundled BuildKit frontend; no external frontend registry dependency.
#
# Multi-arch build contract.
#
# The release workflow (`.github/workflows/lucy-release.yml`) builds this image
# with `docker buildx` for both `linux/amd64` and `linux/arm64`. The customer's
# default hardware is x86_64 (AMD) — `linux/amd64` is therefore the primary
# platform. `linux/arm64` is published alongside for Apple Silicon / AWS Graviton
# developers who use the same chart in dev.
#
# FROM must use TARGETPLATFORM (not BUILDPLATFORM). Binding BUILDPLATFORM made
# cross-builds label the image as amd64 while installing arm64 ELFs (or the
# reverse) — confirmed on customer-amd64 offline packages. Cross-arch builds
# rely on QEMU/buildx; arm64 hosts may build customer amd64 packages this way
# provided G1-G4 gates pass (esp. the ELF arch gate). See the customer amd64
# offline delivery spec v0.3+.
# Plain docker build / compose do not always inject TARGETPLATFORM — callers
# must pass it (compose files and demo/rebuild scripts do).
ARG TARGETPLATFORM=linux/amd64
# Use Docker Hub's canonical registry endpoint instead of a daemon's broken
# docker.io mirror rewrite. Corporate mirrors can override this build argument.
ARG LUCY_BASE_REGISTRY=registry-1.docker.io
# ── REQ-0171 T04: pinned Go 1.27.4 stage building the static PID 1 supervisor.
#
# The supervisor binary is shipped at /usr/local/bin/lucy-supervisor but is
# intentionally NOT wired into the default entrypoint — that lands with
# T05/T08. The official linux archives below are checksum-pinned for both
# amd64 and arm64; any download mismatch fails the build. Toolchain stage
# follows the same TARGETPLATFORM contract as the main stage; cross-arch
# builds run under QEMU like everything else here.
# Pin multi-platform indexes (amd64 + arm64), not architecture-specific leaves.
# This also avoids floating-tag HEAD checks and unplanned dependency cache drift.
FROM --platform=$TARGETPLATFORM ${LUCY_BASE_REGISTRY}/library/debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS lucy-supervisor-build
ARG TARGETPLATFORM
ARG TARGETARCH
ARG GO_VERSION=1.27.4
ARG GO_SHA256_LINUX_AMD64=7226736c2339719cda28fbf3a54d71aa63bcefe376e98cef00034268dab24840
ARG GO_SHA256_LINUX_ARM64=3392582988a273a87ab5043ee1b2c9c17a2c3c00580bf9326c47a2e0aaaeac92
ARG GO_DOWNLOAD_BASE=
ARG APT_MIRROR=
COPY scripts/runtime/docker-build-mirrors.sh /tmp/docker-build-mirrors.sh
RUN sh /tmp/docker-build-mirrors.sh apt-install ca-certificates curl xz-utils
RUN sh /tmp/docker-build-mirrors.sh go-download /tmp/go.tgz \
  && tar -C /usr/local -xzf /tmp/go.tgz \
  && rm /tmp/go.tgz /tmp/docker-build-mirrors.sh
ENV PATH=/usr/local/go/bin:$PATH GOCACHE=/go/cache GOPATH=/go GOTOOLCHAIN=local GOPROXY=off
WORKDIR /src
COPY scripts/runtime/lucy-supervisor/ /src/
# Check formatting, vet and static linking in the runtime image build.
RUN set -eux; \
  test -z "$(gofmt -l .)"; \
  go vet ./...; \
  CGO_ENABLED=0 go build -trimpath -ldflags='-s -w -buildid=' -o /out/lucy-supervisor .; \
  ldd /out/lucy-supervisor 2>&1 | grep -q "not a dynamic executable"

FROM --platform=$TARGETPLATFORM ${LUCY_BASE_REGISTRY}/library/node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

ARG KTX_VERSION=0.16.0
# Lucy product version (customer-facing). Independent of bundled KTX.
# Keep in sync with repo-root VERSION; customer image tags use this, not KTX.
ARG LUCY_VERSION=0.46.0
# TARGETARCH is exposed so future architecture-specific steps (e.g. fetching a
# KTX binary release) can branch on it without changing the rest of the file.
ARG TARGETARCH=amd64
# Optional single mirror. Empty uses scripts/runtime/docker-build-mirrors.sh:
# try the official source with a short timeout, then Tsinghua, Aliyun, and
# Tencent Cloud. A non-empty value uses only that source.
# PyPI index URL. ktx's bundled uv reads UV_INDEX_URL from the process
# environment (managedRuntimeUvEnv). Examples:
#   UV_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple/
#   UV_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/
ARG UV_INDEX_URL=
# Debian mirror HOST only. The image's /debian path is kept, so
# APT_MIRROR=mirrors.tuna.tsinghua.edu.cn stays mirrors.tuna.../debian.
ARG APT_MIRROR=
# npm registry host, without a scheme. Example: registry.npmmirror.com
# Mirror choices are build-time only. The shipped image keeps no mirror config.
ARG NPM_REGISTRY=

ENV NODE_ENV=production \
    LUCY_VERSION=${LUCY_VERSION} \
    LUCY_BUNDLED_KTX_VERSION=${KTX_VERSION} \
    UV_INDEX_URL=${UV_INDEX_URL} \
    KTX_PROJECT_ROOT=/data/lucy \
    LUCY_WEBUI_HOST=0.0.0.0 \
    LUCY_WEBUI_PORT=5174 \
    LUCY_PROXY_HOST=0.0.0.0 \
    LUCY_PROXY_PORT=7879 \
    LUCY_PROXY_UPSTREAM_HOST=127.0.0.1 \
    LUCY_PROXY_UPSTREAM_PORT=7878 \
    KTX_TELEMETRY_DISABLED=1 \
    POSTHOG_DISABLED=1

WORKDIR /app

# python3/make/g++ : fallback compile for native addons (better-sqlite3 via node-gyp)
# when prebuild-install cannot reach GitHub release assets (restricted networks).
COPY scripts/runtime/docker-build-mirrors.sh /tmp/docker-build-mirrors.sh
RUN sh /tmp/docker-build-mirrors.sh apt-install bash ca-certificates curl git tini python3 make g++

# REQ-0171 T04: ship the static PID 1 supervisor (entrypoint wiring is T05/T08).
COPY --from=lucy-supervisor-build /out/lucy-supervisor /usr/local/bin/lucy-supervisor

RUN sh /tmp/docker-build-mirrors.sh npm install -g "@kaelio/ktx@${KTX_VERSION}"

# StarRocks / MySQL-protocol engines may reject SET SESSION max_execution_time (P0-1/P0-2).
COPY scripts/runtime/patch-ktx-mysql-starrocks-compat.js /tmp/patch-ktx-mysql-starrocks-compat.js
COPY scripts/runtime/patch-ktx-notion-client-cjs.js /tmp/patch-ktx-notion-client-cjs.js
COPY scripts/runtime/patch-ktx-duckdb-json-safe-compat.cjs /tmp/patch-ktx-duckdb-json-safe-compat.cjs
# REQ-0227: Chinese-aware query term extraction (build fails on unsupported KTX version / missing anchor).
COPY scripts/runtime/patch-ktx-cjk-search-normalizer.cjs /tmp/patch-ktx-cjk-search-normalizer.cjs
COPY scripts/runtime/patch-ktx-sqlite-read-ipc.cjs /tmp/patch-ktx-sqlite-read-ipc.cjs
RUN node /tmp/patch-ktx-mysql-starrocks-compat.js \
  && node /tmp/patch-ktx-notion-client-cjs.js \
  && node /tmp/patch-ktx-duckdb-json-safe-compat.cjs \
  && node /tmp/patch-ktx-cjk-search-normalizer.cjs \
  && node /tmp/patch-ktx-sqlite-read-ipc.cjs \
  && rm /tmp/patch-ktx-sqlite-read-ipc.cjs /tmp/patch-ktx-mysql-starrocks-compat.js /tmp/patch-ktx-notion-client-cjs.js /tmp/patch-ktx-duckdb-json-safe-compat.cjs /tmp/patch-ktx-cjk-search-normalizer.cjs


# K8s upgrade contract: run as UID 10001 to match legacy PVC ownership (.git).
RUN groupadd -g 10001 lucy \
  && useradd -u 10001 -g 10001 -m -d /home/lucy -s /bin/bash lucy

# uv bootstrap for `ktx admin runtime install`: ktx pins uv 0.11.21 and would
# download it from GitHub release assets, which are unreachable on some
# corporate/restricted networks (objects.githubusercontent.com timeouts).
# Pre-place the binary at the documented air-gapped path so ktx skips the
# download; fall back to the gh-proxy mirror when github.com is blocked.
# Use the musl static build: the glibc build segfaults under qemu-user
# cross-arch emulation (uncaught target signal 11, verified 2026-09-27 on
# Apple Silicon + Docker Desktop), which blocks customer amd64 builds on
# arm64 hosts. Static musl uv runs identically on glibc bookworm.
ARG UV_VERSION=0.11.21
RUN set -eux; \
  case "${TARGETARCH}" in \
    arm64) uv_asset="uv-aarch64-unknown-linux-musl" ;; \
    amd64) uv_asset="uv-x86_64-unknown-linux-musl" ;; \
    *) echo "unsupported TARGETARCH=${TARGETARCH}" >&2; exit 1 ;; \
  esac; \
  uv_dir="/home/lucy/.ktx/runtime/uv/${UV_VERSION}"; \
  mkdir -p "${uv_dir}"; \
  if ! curl -fsSL --max-time 60 -o /tmp/uv.tar.gz \
      "https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${uv_asset}.tar.gz"; then \
    curl -fsSL -o /tmp/uv.tar.gz \
      "https://gh-proxy.com/https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${uv_asset}.tar.gz"; \
  fi; \
  tar xzf /tmp/uv.tar.gz -C "${uv_dir}" --strip-components=1; \
  chmod 755 "${uv_dir}/uv"; \
  rm /tmp/uv.tar.gz; \
  chown -R lucy:lucy /home/lucy/.ktx

RUN sh /tmp/docker-build-mirrors.sh ktx-runtime

COPY package.json package-lock.json ./
RUN sh /tmp/docker-build-mirrors.sh npm ci --include=dev

COPY webui/package.json webui/package-lock.json ./webui/
# NODE_ENV=production can omit optional native bindings (e.g. @tailwindcss/oxide-*).
# Keep --include=optional so vite build finds the platform oxide package.
RUN sh /tmp/docker-build-mirrors.sh npm --prefix /app/webui ci --include=dev --include=optional

# Only the pinned installed 0.16.0 distribution is patched. Keep this layer
# after dependency installation to reuse both npm caches during UAT.
COPY scripts/runtime/patch-ktx-source-read.cjs scripts/runtime/ktx-source-read.mjs /tmp/
RUN node /tmp/patch-ktx-source-read.cjs && rm /tmp/patch-ktx-source-read.cjs /tmp/ktx-source-read.mjs

COPY . .

# Do not retain a writable /app copy of the authoring artifact; runtime reads
# only the root-owned fixed path below.
RUN rm -rf /app/deploy/authoring

# Only the generated manifest is used by the six built-in configuration authors.
COPY --chown=0:0 --chmod=0444 deploy/authoring/20261229.8/manifest.json /usr/share/lucy/authoring/20261229.8/manifest.json
RUN chmod 0555 /usr/share/lucy/authoring /usr/share/lucy/authoring/20261229.8

# Default runtime seed must be customer-safe only (customer-config.example).
# Never copy repo-root semantic-layer / wiki / skills / webui/config — those may
# contain internal test DBs and private ACL. Demo stacks override
# LUCY_TEMPLATE_ROOT to examples/*/project-template instead.
# Bake product version into the WebUI bundle (sidebar) and keep ENV for /api/health.
# Stamp the source commit before the bundle build so the sidebar and /api/health
# read the same identity. The stamp is a file, not an environment variable.
# Declared here, after the install layers, so a new commit does not rebuild apt,
# npm, or the KTX runtime. Do not copy these into ENV.
# Build purpose baked into /usr/share/lucy/build/BUILD_INFO.json. Ordinary
# entries pass preview; controlled/customer builds must pass unknown explicitly.
# Any other value fails the build in lucy-build-revision.mjs.
ARG LUCY_RELEASE_CHANNEL=preview
ARG LUCY_GIT_SHA=
ARG LUCY_GIT_DIRTY=
RUN rm -f /tmp/docker-build-mirrors.sh \
  && VITE_LUCY_VERSION="${LUCY_VERSION}" node scripts/release/lucy-build-revision.mjs --verify-build-inputs \
  && node scripts/release/lucy-build-revision.mjs \
  && cd webui \
  && LUCY_VERSION="${LUCY_VERSION}" VITE_LUCY_VERSION="${LUCY_VERSION}" npm run build \
  && cd /app \
  && mkdir -p /app/project-template/webui /app/project-template/semantic-layer /app/project-template/skills /app/project-template/wiki \
  && cp customer-config.example/ktx.yaml /app/project-template/ktx.yaml \
  && cp -R customer-config.example/config/semantic-layer/. /app/project-template/semantic-layer/ \
  && cp -R customer-config.example/config/wiki/. /app/project-template/wiki/ \
  && cp -R customer-config.example/webui/config /app/project-template/webui/config \
  && touch /app/project-template/skills/.gitkeep \
  && mkdir -p /data/lucy \
  && chown -R lucy:lucy /app /data/lucy /home/lucy

# REQ-030-072: authoritative build identity lives in a separate root-owned layer
# after the /app chown. The /app VERSION and BUILD_REVISION copies remain for
# compatibility (owned by the app user) and are not authoritative.
RUN VITE_LUCY_VERSION="${LUCY_VERSION}" node scripts/release/lucy-build-revision.mjs --write-build-identity \
  && chown 10001:10001 /app/VERSION /app/BUILD_REVISION \
  && test "$(stat -c '%u:%g:%a' /usr/share/lucy)" = "0:0:555" \
  && test "$(stat -c '%u:%g:%a' /usr/share/lucy/build)" = "0:0:555" \
  && test "$(stat -c '%u:%g:%a' /usr/share/lucy/build/VERSION)" = "0:0:444" \
  && test "$(stat -c '%u:%g:%a' /usr/share/lucy/build/BUILD_REVISION)" = "0:0:444" \
  && test "$(stat -c '%u:%g:%a' /usr/share/lucy/build/BUILD_INFO.json)" = "0:0:444"

LABEL io.lucy.build.schema=1

ENV HOME=/home/lucy

USER 10001:10001

VOLUME ["/data/lucy"]

EXPOSE 5174 7879

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD /app/scripts/runtime/docker-healthcheck.sh

ENTRYPOINT ["/app/scripts/runtime/docker-init.sh"]
