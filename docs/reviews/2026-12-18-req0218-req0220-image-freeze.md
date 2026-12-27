# REQ-0218 / REQ-0220 Q5：候选与改前 Base 镜像冻结记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | Q5 候选与改前 Base 镜像冻结记录（arm64 本机构建） |
| 文档类型 / 版本 | 冻结记录 / v1.0（已冻结） |
| 撰写日期 | 2026-12-18 |
| 撰写人 | MiniMax Code |
| 委托人 | xingchen |
| 状态 | **已冻结**（2026-12-18 三张 arm64 镜像本机构建并核验；不是 UAT 执行，不是 PASS 结论；两套件仍 `NOT RUN`） |
| 关联 | [Q1–Q6 裁决记录](2026-12-18-req0218-req0220-closure-decisions.md) · [IQC suite](../qa/uat/suites/inquiry-question-capture/suite.md) · [IQC fixtures](../qa/uat/suites/inquiry-question-capture/fixtures.md) · [ATU suite](../qa/uat/suites/audit-inquiry-trace-upgrade/suite.md) · [UAT INDEX](../qa/uat/INDEX.md) |
| 核查基线 | `main` @ `5e8207f3`；候选 `v0.43.0` tag @ `f55b9b68`；IQC Base `954e7d14`；ATU Base `v0.42.3` @ `cdca3651` |
| 范围 | 仅冻结镜像 digest 与构建 provenance；不改运行代码、不启动 compose／UAT、不写 resolved manifest、不推 registry、不覆盖 `project-lucy:demo` 与旧 `v0430-rel-93c5a3c8` 标签、不触碰 `demo` 卷 |

## 冻结结果（唯一口径）

| 角色 | 本地镜像标签 | 镜像 digest | 平台 | Git commit | 版本 |
|---|---|---|---|---|---|
| 候选（两套件统一） | `project-lucy:uat-candidate-arm64-0.43.0-20261218-f55b9b68` | `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42` | linux/arm64 | `f55b9b68d73bdbdc9fa166d2360e2c946cb6f05e`（`v0.43.0` tag） | LUCY 0.43.0 / KTX 0.16.0 |
| REQ-0218 改前 Base | `project-lucy:uat-baseline-iqc-arm64-0.41.0-20261218-954e7d14` | `sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988` | linux/arm64 | `954e7d14b588faa990e0375dd75d1f38431320a5`（`5e1cc4f8` 第一父） | LUCY 0.41.0 / KTX 0.16.0 |
| REQ-0220 改前 Base | `project-lucy:uat-baseline-atu-arm64-0.42.3-20261218-cdca3651` | `sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3` | linux/arm64 | `cdca3651794ff2c2c7f34adbfc78cc33eed8def6`（`v0.42.3` tag） | LUCY 0.42.3 / KTX 0.16.0 |

- 上表 digest 是 buildx OCI index digest（`--metadata-file` 的 `containerimage.digest`），与 `docker image inspect <tag> --format '{{.Id}}'` 一致；三张均为 `gitDirty=false`。
- 镜像为本机 `--load` 构建、未 push registry，因此没有 RepoDigests／远端 digest；resolved manifest 的 `candidate.imageDigest` 与 `baseline.改前镜像digest` 填上表 `sha256:…`，不得用镜像 tag 代替。
- 三条 commit 均在 detached 构建 worktree 中构建，构建前后 `git status --porcelain` 为空；`LUCY_GIT_SHA` 为对应完整提交、`LUCY_GIT_DIRTY=0`；镜像内 `/app/BUILD_REVISION` 逐字等于对应 commit。

## 镜像内事实核验

| 角色 | 架构／OS | `/app/BUILD_REVISION` | `/app/VERSION` | `uv --version` | `ktx --version` | `/home/lucy/.ktx/runtime/` |
|---|---|---|---|---|---|---|
| 候选 | arm64 / linux | `f55b9b68d73bdbdc9fa166d2360e2c946cb6f05e` | `0.43.0` | `uv 0.11.21 (aarch64-unknown-linux-musl)` | `@kaelio/ktx 0.16.0` | `0.16.0` + `uv` |
| IQC Base | arm64 / linux | `954e7d14b588faa990e0375dd75d1f38431320a5` | `0.41.0` | `uv 0.11.21 (aarch64-unknown-linux-musl)` | `@kaelio/ktx 0.16.0` | `0.16.0` + `uv` |
| ATU Base | arm64 / linux | `cdca3651794ff2c2c7f34adbfc78cc33eed8def6` | `0.42.3` | `uv 0.11.21 (aarch64-unknown-linux-musl)` | `@kaelio/ktx 0.16.0` | `0.16.0` + `uv` |

核验命令（可复跑）：

```bash
docker image inspect <tag> --format '{{.Id}}|{{.Architecture}}|{{.Os}}|{{.Created}}'
docker run --rm --platform linux/arm64 --entrypoint sh <tag> -c \
  'cat /app/BUILD_REVISION; cat /app/VERSION; /home/lucy/.ktx/runtime/uv/0.11.21/uv --version; ktx --version'
```

## Base 选择依据（pre-change 事实核对）

- **REQ-0218 改前 Base ＝ `954e7d14`**
  - `5e1cc4f8` 的父提交为 `954e7d14`（第一父）与 `3a560224`；`git merge-base --is-ancestor 954e7d14 5e1cc4f8` 为真。
  - `git grep -l capture_path 954e7d14 -- webui` 无结果（pre-capture）；同命令在候选 `f55b9b68` 命中 `webui/server/admin/audit.ts`、`webui/server/proxy/audit.ts`、`webui/server/admin/audit-inquiry-trace-read.ts` 等。
  - `v0.41.0` tag 指向 `ddfa1566`，已包含 `5e1cc4f8`（`git grep -l capture_path v0.41.0 -- webui` 有命中），不能冒充改前；故取「pre-`5e1cc4f8` 的最近可构建提交」`954e7d14`，其 `VERSION` 已是 `0.41.0`（`git describe` = `v0.40.0-75-g954e7d14`，无精确 tag）。
- **REQ-0220 改前 Base ＝ `v0.42.3` @ `cdca3651`**
  - `git rev-parse v0.42.3^{commit}` = `cdca3651…`，`VERSION` 0.42.3，为同族上一已发布版本（pre-REQ-0220 读模型）。
  - `git ls-tree -r --name-only cdca3651 -- webui/server/admin/audit-inquiry-trace-read.ts` 为空；同命令在候选 `f55b9b68` 命中该文件。
- 三张镜像基础镜像 digest 相同（`debian:bookworm-slim@sha256:e67eead…`、`node:22-bookworm-slim@sha256:be979e5…`）、KTX 0.16.0／uv 0.11.21 相同，单变量为被测 commit。

## 构建环境、网络限制与 overlay（透明记录）

- 环境：macOS arm64（Darwin 27.3.0），Docker Server 29.8.2 arm64（OrbStack），builder `orbstack`（docker driver，buildx）。
- 网络限制（2026-12-18 实测）：`github.com` DNS 无法解析、直连 IP TCP 超时；`gh-proxy.com`／`ghproxy.net`／`ghfast.top` 超时；`mirrors.ustc.edu.cn/github-release/astral-sh/uv/` 仅保留最新 `0.13.17`（无 `0.11.21`），`python-build-standalone` 仅保留 `20261215`（无 `20260610`）。可达镜像源：`deb.debian.org`、`registry.npmjs.org`／`registry.npmmirror.com`、`pypi.tuna.tsinghua.edu.cn`、`mirrors.cloud.tencent.com`。
- 仓库 Dockerfile 未改；三份构建都用 `-f` 指向 `/tmp/lucy-q5-build/overlay/Dockerfile-<shortsha>`（差异见证据 `overlay-dockerfile-diff.patch`）。overlay 仅替换两处 build-time 获取源并加校验：
  1. **uv 步骤**：原从 `github.com/astral-sh/uv/releases/download/0.11.21/uv-aarch64-unknown-linux-musl.tar.gz`（失败回退 `gh-proxy.com`）下载；overlay 改为从本地 HTTP artifact 服务取同名结构 tarball（`uv-aarch64-unknown-linux-musl/{uv,uvx}`），RUN 内 `sha256sum -c` 校验 `uv`=`4e2955…`、`uvx`=`27367b…`。
  2. **ktx-runtime 步骤**：`uv python install 3.13` 原需从 GitHub `python-build-standalone` release `20260610` 下载 CPython 3.13.14，且 uv 内置 sha256 校验（期望 `6f4503…`）使重建压缩包无法通过；overlay 在该步前从本地 artifact 解压预置 uv 托管 Python 树（`/home/lucy/.local/share/uv/python`，含 `cpython-3.13.14-linux-aarch64-gnu` 与 `cpython-3.13-linux-aarch64-gnu` 软链），使 `uv python install 3.13` 判定已安装、不下载（实测 16ms）；随后仍执行真实 `sh /tmp/docker-build-mirrors.sh ktx-runtime`（pypi.org 不可达→Tuna 镜像；安装 `kaelio_ktx-0.16.0-py3-none-any.whl` 及 34 个依赖、新建 `.venv`／`manifest.json`／`install.log`）。
- 字节等价依据：
  - overlay 的 `uv`／`uvx` 取自腾讯 PyPI 镜像的 `uv-0.11.21-py3-none-manylinux_2_17_aarch64.manylinux2014_aarch64.musllinux_1_1_aarch64.whl`（wheel sha256 `00193e4e…` 与 PyPI simple index 登记一致），解出的二进制 sha256 与既有官方 arm64 镜像（`project-lucy:req0283-lean`、`project-lucy:v0430-rel-93c5a3c8`，均 `uv 0.11.21 (aarch64-unknown-linux-musl)`）内 `/home/lucy/.ktx/runtime/uv/0.11.21/uv`、`uvx` **逐字节一致**。
  - 预置 Python 树取自 `project-lucy:req0283-lean`（Id `sha256:376e43c55577ecf27cca45bd870f38e0bcaf404f9ae9699b85758abd6524fa9d`，同为 KTX 0.16.0／uv 0.11.21／PBS `20260610` 构建产物）。
- 完整证据目录：`docs/reviews/evidence/2026-12-18-req0218-req0220-image-freeze/`
  - `images.json`：三张镜像身份、digest、版本与 Dockerfile 哈希摘要；
  - `build-metadata.json`：三份 buildx `--metadata-file` 原始内容（build args、provenance、digest）；
  - `overlay-dockerfile-diff.patch`：overlay 差异与仓库 Dockerfile sha256；
  - `artifacts.sha256.txt`：仓库 Dockerfile、overlay Dockerfile、本地 artifact 与二进制校验值。

## 构建命令（逐字记录）

```bash
# 候选：worktree .worktrees/image-v0430-f55b9b68 @ f55b9b68（干净）
docker buildx build --builder orbstack --platform linux/arm64 --progress=plain \
  -f /tmp/lucy-q5-build/overlay/Dockerfile-f55b9b68 \
  --build-arg KTX_VERSION=0.16.0 --build-arg LUCY_VERSION=0.43.0 \
  --build-arg LUCY_GIT_SHA=f55b9b68d73bdbdc9fa166d2360e2c946cb6f05e --build-arg LUCY_GIT_DIRTY=0 \
  --build-arg TARGETPLATFORM=linux/arm64 --build-arg TARGETARCH=arm64 \
  --tag project-lucy:uat-candidate-arm64-0.43.0-20261218-f55b9b68 --load \
  --metadata-file /tmp/lucy-q5-build/meta-candidate-f55b9b68.json .

# IQC Base：worktree .worktrees/image-iqc-base-954e7d14 @ 954e7d14（干净）
docker buildx build --builder orbstack --platform linux/arm64 --progress=plain \
  -f /tmp/lucy-q5-build/overlay/Dockerfile-954e7d14 \
  --build-arg KTX_VERSION=0.16.0 --build-arg LUCY_VERSION=0.41.0 \
  --build-arg LUCY_GIT_SHA=954e7d14b588faa990e0375dd75d1f38431320a5 --build-arg LUCY_GIT_DIRTY=0 \
  --build-arg TARGETPLATFORM=linux/arm64 --build-arg TARGETARCH=arm64 \
  --tag project-lucy:uat-baseline-iqc-arm64-0.41.0-20261218-954e7d14 --load \
  --metadata-file /tmp/lucy-q5-build/meta-baseline-iqc-954e7d14.json .

# ATU Base：worktree .worktrees/image-atu-base-v0423-cdca3651 @ cdca3651（干净）
docker buildx build --builder orbstack --platform linux/arm64 --progress=plain \
  -f /tmp/lucy-q5-build/overlay/Dockerfile-cdca3651 \
  --build-arg KTX_VERSION=0.16.0 --build-arg LUCY_VERSION=0.42.3 \
  --build-arg LUCY_GIT_SHA=cdca3651794ff2c2c7f34adbfc78cc33eed8def6 --build-arg LUCY_GIT_DIRTY=0 \
  --build-arg TARGETPLATFORM=linux/arm64 --build-arg TARGETARCH=arm64 \
  --tag project-lucy:uat-baseline-atu-arm64-0.42.3-20261218-cdca3651 --load \
  --metadata-file /tmp/lucy-q5-build/meta-baseline-atu-cdca3651.json .
```

## 本地 artifact（未入 git；校验值见 `artifacts.sha256.txt`）

| artifact | 来源 | sha256 |
|---|---|---|
| `uv-aarch64-unknown-linux-musl.tar.gz` | 由腾讯 PyPI 镜像 uv arm64 wheel 解出的 `uv`/`uvx` 重新打包（tar 根目录 `uv-aarch64-unknown-linux-musl/`） | `8aac667fd58e05e2724e25378ebece7ba93b34b19e337ddebd1c884204c0bcfd` |
| `uv-python-dir.tar.gz` | 从 `project-lucy:req0283-lean` 的 `/home/lucy/.local/share/uv/python` 打包 | `b9846a2969dee1fb37508c36b64955f9e63c0d424cfea253b019062fe659daa7` |
| `uv` 二进制 | PyPI wheel 内 `uv-0.11.21.data/scripts/uv`（与旧镜像一致） | `4e29559ed3f6ab73d5ad58962c32e155e8966a4b720f39cb19d284195dc6e724` |
| `uvx` 二进制 | PyPI wheel 内 `uv-0.11.21.data/scripts/uvx`（与旧镜像一致） | `27367b56cce30195d64b672f1a07cacf23484a6c0b73ed89b3acdded7b0cdf89` |
| uv arm64 wheel | 腾讯 PyPI 镜像（索引 sha256 一致） | `00193e4e077c27ee3d66da356744dbf0b3aa59356dfbd9a9efb1dc8469af8ad7` |

## 未做与边界（如实声明）

- 未启动隔离 compose 栈、未执行任何 UAT 用例、未写 resolved manifest；两套件仍 `NOT RUN`／待严格重跑，登记≠执行。
- 未推送镜像到任何 registry；digest 为本机 OCI index digest，没有远端 RepoDigests。
- 未改动 `project-lucy:demo`／`project-lucy:v0430-rel-93c5a3c8`／`project-lucy:req0283-lean` 等既有标签，未触碰 `demo` 卷。
- 未改仓库 Dockerfile；overlay 仅作为本轮受限网络下的构建输入，已在此显式披露。若需「零 overlay 按原 Dockerfile」复现，需网络可达 GitHub 后按 f55b9b68／954e7d14／cdca3651 原 Dockerfile 重跑并比对；本记录不主张已验证该路径。

---

*冻结日期：2026-12-18。后续 UAT 跑次的 `candidate.imageDigest` 与 `baseline.改前镜像digest` 必须引用上表 digest。*
