# syntax=docker/dockerfile:1.7
#
# lucy-supervisor standalone build + test image (REQ-0171 T04).
#
# Toolchain is the PINNED official Go 1.27.4 linux archive with a hard
# sha256 gate for both amd64 and arm64 — the toolchain is never a floating
# tag. Build context: this directory.
#
#   run the test gate (gofmt, go vet, go test incl. real fork/exec smoke):
#     docker buildx build --platform linux/arm64 \
#       -f scripts/runtime/lucy-supervisor/Dockerfile \
#       --target test scripts/runtime/lucy-supervisor
#
#   export the static binary stage only:
#     docker buildx build --platform linux/amd64 \
#       -f scripts/runtime/lucy-supervisor/Dockerfile \
#       --target export --output type=local,dest=/tmp/lucy-supervisor-out \
#       scripts/runtime/lucy-supervisor

ARG TARGETPLATFORM

# ── toolchain: pinned + checksum-verified Go 1.27.4 ─────────────────────────
FROM --platform=$TARGETPLATFORM debian:bookworm-slim AS toolchain
ARG TARGETPLATFORM
ARG TARGETARCH
ARG GO_VERSION=1.27.4
ARG GO_SHA256_LINUX_AMD64=7226736c2339719cda28fbf3a54d71aa63bcefe376e98cef00034268dab24840
ARG GO_SHA256_LINUX_ARM64=3392582988a273a87ab5043ee1b2c9c17a2c3c00580bf9326c47a2e0aaaeac92
ARG GO_DOWNLOAD_BASE=https://dl.google.com/go
RUN set -eux; \
    case "${TARGETARCH}" in \
      amd64) sum="${GO_SHA256_LINUX_AMD64}" ;; \
      arm64) sum="${GO_SHA256_LINUX_ARM64}" ;; \
      *) echo "unsupported TARGETARCH=${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl xz-utils; \
    rm -rf /var/lib/apt/lists/*; \
    curl -fsSL --retry 3 --retry-delay 2 --max-time 600 \
      -o /tmp/go.tgz "${GO_DOWNLOAD_BASE}/go${GO_VERSION}.linux-${TARGETARCH}.tar.gz"; \
    echo "${sum}  /tmp/go.tgz" | sha256sum -c -; \
    tar -C /usr/local -xzf /tmp/go.tgz; \
    rm /tmp/go.tgz; \
    /usr/local/go/bin/go version
ENV PATH=/usr/local/go/bin:$PATH \
    GOCACHE=/go/cache \
    GOPATH=/go \
    GOFLAGS=-trimpath \
    GOTOOLCHAIN=local \
    GOPROXY=off

# ── test gate: formatting, vet, unit fixtures + opt-in real exec smoke ─────
FROM toolchain AS test
WORKDIR /src
COPY . .
RUN set -eux; \
    echo "gofmt drift (must be empty):"; \
    unformatted="$(gofmt -l .)"; \
    test -z "${unformatted}" || { echo "${unformatted}"; exit 1; }; \
    go vet ./...; \
    LUCY_SUPERVISOR_INTEGRATION=1 go test -count=1 ./...

# ── build: static CGO_ENABLED=0 binary ──────────────────────────────────────
FROM toolchain AS build
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w -buildid=' -o /out/lucy-supervisor . && \
    ldd /out/lucy-supervisor 2>&1 | grep -q "not a dynamic executable"

# ── export: ship ONLY the binary ────────────────────────────────────────────
FROM scratch AS export
COPY --from=build /out/lucy-supervisor /lucy-supervisor
