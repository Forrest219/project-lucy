# Lucy Docker Deployment

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy Docker Deployment |
| 文档类型 | Deployment Guide |
| 版本 | v0.4（2026-12-04：更新本机 demo 重建与排障指引） |
| 撰写日期 | 2026-06-21（v0.1）；2026-06-23（v0.2 增补） |
| 适用范围 | Lucy 首版单机 Docker Compose 部署 |

## 1. Scope

本文档描述 Lucy 的首版 Docker 部署路径：

- 使用单机 Docker Compose。
- Lucy 镜像内置固定版本 KTX runtime。
- Lucy repo 不 fork / vendor KTX 源码。
- 项目数据、配置、语义层、wiki、audit/eval 状态持久化在 `/data/lucy`。
- 客户安装和 Docker-only demo 验收不需要在宿主机安装 KTX、Node、Python、pnpm 或 uv。
- `npm run smoke:*` 是仓库开发 / CI 自动化入口；只有使用 git checkout 并希望运行自动化 smoke 时才需要宿主机 Node.js。

## 2. Bundled Runtime

当前 Dockerfile 默认安装：

```text
@kaelio/ktx@0.16.0
```

构建时可通过 build arg 覆盖：

```bash
docker compose build --build-arg KTX_VERSION=0.16.0
```

镜像运行后可验证：

```bash
docker compose exec lucy ktx --version
```

当前 P0 smoke 期望 bundled KTX 为 `0.16.0`。如覆盖 build arg，请同步设置
`LUCY_EXPECTED_KTX_VERSION` 后再运行 smoke。

镜像构建时还会预安装 KTX Python runtime：

```bash
ktx admin runtime install --yes --feature core
```

这保证容器内 `ktx sl query --execute` 可直接运行，不需要客户进入容器后交互安装 runtime。

## 3. Ports

| Port | Purpose | Container Env |
|---|---|---|
| `5174` | Lucy health/API service; WebUI code is present but not the customer headless entry | `LUCY_WEBUI_PORT` |
| `7879` | Lucy MCP Proxy customer endpoint | `LUCY_PROXY_PORT` |
| `7878` | Internal KTX MCP upstream | not exposed by compose |

### Listen / Publish / Advertise

这三层不能混用。WebUI 与 Agent 配置只认 **Advertise**：

| 层 | 变量 / 位置 | 默认（customer compose） | 给谁用 |
|---|---|---|---|
| Listen | `LUCY_PROXY_HOST`:`LUCY_PROXY_PORT` | 容器内 `0.0.0.0:7879` | Proxy 进程绑定；**勿**写给 Agent |
| Publish | compose `ports` / Ingress | 宿主 `7879→7879`（可用 `LUCY_PROXY_HOST_PORT` remap） | 网络可达 |
| Advertise | `LUCY_PUBLIC_MCP_URL` | compose 默认 `http://127.0.0.1:7879/mcp`（与默认 Publish 对齐） | WebUI 展示与 Agent 复制的**唯一**事实源 |

规则：

- **直连宿主端口**：remap `LUCY_PROXY_HOST_PORT` 时，**必须同步**改 `LUCY_PUBLIC_MCP_URL`（见仓库根 `.env.example`）。
- **反向代理 / 域名 / Ingress**：只改 Advertise 为对外 URL（如 `https://lucy.example.com/mcp`）；Listen/Publish 可保持内部端口。
- 未设置 `LUCY_PUBLIC_MCP_URL` 时，WebUI 走本地 fallback `http://127.0.0.1:7879/mcp`，状态为 `fallback`，**不计** MCP / 部署就绪（仅本地 npm 开发便利；仍可复制，但不可用于客户交付）。

默认客户入口（Advertise）：

```text
MCP: <LUCY_PUBLIC_MCP_URL>
# customer compose 未覆盖时：http://127.0.0.1:7879/mcp
```

如宿主机端口冲突，宿主映射与 Advertise **一起改**：

```bash
LUCY_WEBUI_HOST_PORT=55175 \
LUCY_PROXY_HOST_PORT=57880 \
LUCY_PUBLIC_MCP_URL=http://127.0.0.1:57880/mcp \
  docker compose up --build
```

`http://localhost:5174/api/health` 是运维健康检查端点，不是客户业务入口。KTX upstream 默认只绑定容器内 `127.0.0.1:7878`。外部 agents 应接入 Lucy MCP Proxy，不直接接入 KTX upstream。

## 4. First Start

```bash
docker compose up --build
```

首次启动时，entrypoint 会将镜像内 **`/app/project-template`**（由 `customer-config.example` 组装）seed 到 `/data/lucy`：

- `ktx.yaml`（customer-db 占位）
- `semantic-layer/`（customer-db 示例）
- `wiki/`
- `skills/`（空目录）
- `webui/config/access.yaml`（customer_agent 示例）
- `.ktx/`
- `.ktx-ui/`

不会 seed 仓库根上的内网测试语义层或开发者私有 ACL。本地 demo 请使用 `deploy/compose/docker-compose.demo.yml`。

默认 compose 使用 named volume：

```text
lucy-data:/data/lucy
```

### 4.1 Smooth Upgrade（保留账号与日志）

升级 Lucy 镜像时，**不要**删除 `/data/lucy` volume（或 bind mount 目录）。entrypoint 仅在缺少 `ktx.yaml` 时 seed，已有配置、账号与 audit 日志会被保留：

| 路径 | 内容 |
|---|---|
| `webui/config/admins.yaml` | WebUI 管理员账号（首次 bootstrap 后写入） |
| `webui/config/access.yaml` | MCP Agent / Token / ACL |
| `.ktx-ui/audit.sqlite` | 访问审计、Trace、Eval 运行记录 |
| `ktx.yaml`、`.ktx/secrets/` | 数据库连接与密码文件 |

推荐命令：

```bash
# 生产 compose（named volume lucy-data）
npm run lucy:upgrade

# 客户 bind mount
npm run lucy:upgrade:customer

# 本地 demo（保留 lucy-demo-data 中的账号与 audit）
npm run demo:upgrade
```

本地 `demo:upgrade` 默认：

- 依赖层复用 BuildKit 本地缓存；**禁止** `cache_from: project-lucy:demo`，本地标签会被 registry cache importer 当作远程引用，可能触发镜像站 HEAD 403／长时间等待
- 未设置时默认腾讯云 npm / PyPI（`NPM_REGISTRY`、`UV_INDEX_URL`），减少 cache miss 时官方源超时
- 开工打印持久日志目录，逐阶段日志及 `events.jsonl` 保留起止/退出码/耗时，静默时有心跳；构建结束报告 `ktx install layer: CACHED|MISS|UNKNOWN`
- 关闭默认镜像：`LUCY_DEMO_BUILD_MIRRORS=0`，或显式 `NPM_REGISTRY=` / `UV_INDEX_URL=`
- **依赖层优先复用**：`npm ci` 由 lockfile 驱动；当前正式 Dockerfile 尚无 npm cache mount，不把下载缓存优化写成已实现。不要为同步代码随意改安装 `RUN`。原则见 [DEVELOPMENT.md](../governance/DEVELOPMENT.md)「镜像依赖层缓存原则」

本机重建还须执行 [§4.3 的预检、实时日志与验后核对](#local-demo-rebuild)，不能只运行裸 npm 命令并以退出 0 判断全部完成。

正式入口的核心总预算默认 300 秒，可用 `--timeout-seconds 900` 显式延长首次冷构建；失败清理另有最多 30 秒保留核验窗。完整兼容／显式规模与性能验证单列，不能把它们算作“镜像源码同步”的耗时。脚本实现和验证记录见 [REQ-0185](../backlog/entries/REQ-0185-demo-upgrade-reliability.md)。

可选：升级前备份 named volume：

```bash
bash scripts/upgrade/upgrade-lucy.sh -f docker-compose.yml --backup-dir inbox/backups
```

需要**从零 reseed**（清空 demo 配置与 WebUI 状态）时，显式使用 `--fresh`：

```bash
npm run demo:upgrade -- --fresh
```

`npm run demo:rebuild` 与 `demo:upgrade` 等价，均默认保留 volume；仅 dev 验收「干净模板」场景才用 `--fresh`。

平滑升级的 compose project name 来自 `docker compose config` 的 `name`（已设置 `COMPOSE_PROJECT_NAME` 时以环境变量为准）。`deploy/compose/docker-compose.demo.yml` 因此对应 `compose_lucy-demo-data`，而不是用仓库根目录名拼出来的 volume。

目标 named volume 已存在且为空（挂载点下 0 个文件），同时有运行中的容器挂载另一个同逻辑卷名、且里面有文件时，这次升级失败，不是 `preserved=true`。

### 4.2 Fresh named volume（demo / postgres-demo / executive-poc）

验收：`deploy/compose/docker-compose.demo.yml`、`deploy/compose/docker-compose.postgres-demo.yml`、`deploy/compose/docker-compose.executive-poc.yml` 在全新 named volume 上首次启动必须变为 healthy，不需要手工 `chown`。只读 evals 挂在 `/data/lucy/config/evals` 时，各文件中的 `lucy-data-init`（`user: "0"`）会在 lucy 之前创建并 `chown 10001:10001` `/data/lucy`、`/data/lucy/config`、`/data/lucy/.ktx`、`/data/lucy/.ktx-ui`。该 init 不挂载 evals，也不递归 chown。lucy 服务仍以镜像 USER 10001 运行。

<a id="local-demo-rebuild"></a>

### 4.3 本机 demo 重建：预检、日志与验后核对

适用：已有本机 demo，让当前工作区代码生效并保留数据。规则正文在 [DEVELOPMENT.md「本地 Docker demo 重建」](../governance/DEVELOPMENT.md#本地-docker-demo-重建)。以下从仓库根目录执行；若使用自定义 compose/project/端口，应全程使用同一组实值。日志不应含 token、密码或完整凭据配置。

#### 第一步：确认实际 builder、端点与目标栈

```bash
docker context show
docker context inspect "$(docker context show)" --format '{{.Name}} {{.Endpoints.docker.Host}}'
docker info >/dev/null
docker buildx inspect "${BUILDX_BUILDER:-default}"
docker compose -f deploy/compose/docker-compose.demo.yml ps
```

正式入口现已将默认 builder 统一到活动本地 context 的 socket，再检查 daemon 与实际 builder；下面的手动预检用于排障，不要求给正常裸入口额外设置环境。2026-12-04 曾出现活动 context `desktop-linux` 正常，但 `default` 的 `/var/run/docker.sock` 被拒绝。仅设置 `BUILDX_BUILDER=desktop-linux` 也曾触发 Compose/Buildx context 错误，不能把它当通用修复。

**仅在确认目标为本机 Docker Desktop 且用户 socket 存在时**，在本次 shell 中修正，再重做上面的预检：

```bash
test -S "${HOME}/.docker/run/docker.sock"
unset DOCKER_CONTEXT
export DOCKER_HOST="unix://${HOME}/.docker/run/docker.sock"
export BUILDX_BUILDER=default
docker info >/dev/null
docker buildx inspect default
```

不更改全局 context/builder，不误用客户 amd64 builder，也不覆盖有意配置的远程 daemon。记录当前容器、镜像 ID、`/data/lucy` 实际卷和端口；镜像 tag 会被构建覆盖，旧镜像如需保留应按其 ID 另打本地 tag。重建前检查 mounts；历史源码 bind 或容器内热补丁均须记录，不能当作镜像内容。

本机另有调试参照镜像 `project-lucy:debug-main`（钉 `project-lucy:main-0.35.0`，label `lucy.retain=debug-main`），对应 GitHub `main` 的客户 `0.35.0`。重建覆盖的是 `project-lucy:demo`，不要把参照标签指到新构建，也不要 `docker rmi` 它们。`docker image prune -a` 与 `docker system prune -a` 会删除没有容器引用的已打标签镜像，必须加 `--filter "label!=lucy.retain=debug-main"`，清理后执行 `docker image inspect project-lucy:debug-main` 确认仍在。

#### 第二步：保留前后快照，实时构建并保留真实退出码

**日常直接运行 `npm run demo:upgrade` 即可**：入口自动输出日志目录、执行阶段超时、真实 ready 与保留核验。下面的 Bash 包装用于排障时额外保存独立快照，适用于已有 named-volume demo，不清卷、不跳过默认 MCP 兼容 hook。即使 hook 返回非零，仍独立检查原卷的保留情况。运行于可中止、可持续查看输出的会话；先确保 Node.js 22+、npm 与 Docker 可用。

```bash
bash <<'BASH'
set -euo pipefail
umask 077
lucy_run_dir="inbox/demo-upgrade-$(date +%Y%m%d-%H%M%S)-$$"
mkdir -p "$lucy_run_dir"
printf '日志目录：%s/%s\n' "$PWD" "$lucy_run_dir"
lucy_cid="$(docker compose -f deploy/compose/docker-compose.demo.yml ps -q lucy)"
test -n "$lucy_cid"
lucy_volume="$(docker inspect "$lucy_cid" --format '{{range .Mounts}}{{if eq .Destination "/data/lucy"}}{{.Name}}{{end}}{{end}}')"
test -n "$lucy_volume"
docker inspect "$lucy_cid" --format '{{.Id}} {{.Image}} {{json .Mounts}}' > "$lucy_run_dir/before.txt"
node scripts/upgrade/upgrade-lucy-cli.mjs snapshot --volume "$lucy_volume" > "$lucy_run_dir/preserve-before.txt"
lucy_started="$(date +%s)"
set +e
npm run demo:upgrade 2>&1 | tee "$lucy_run_dir/upgrade.log"
lucy_rc=${PIPESTATUS[0]}
set -e
printf 'upgrade_exit=%s command_elapsed_s=%s\n' "$lucy_rc" "$(( $(date +%s) - lucy_started ))" | tee -a "$lucy_run_dir/upgrade.log"
node scripts/upgrade/upgrade-lucy-cli.mjs snapshot --volume "$lucy_volume" > "$lucy_run_dir/preserve-after.txt"
node scripts/upgrade/upgrade-lucy-cli.mjs verify-snapshot \
  --before "$(cat "$lucy_run_dir/preserve-before.txt")" \
  --after "$(cat "$lucy_run_dir/preserve-after.txt")" \
  2>&1 | tee -a "$lucy_run_dir/upgrade.log"
exit "$lucy_rc"
BASH
```

保存的 volume 快照应在下一步与**运行容器仍挂载该卷**一起核对；只证明旧卷存在不代表新容器挂对了卷。`command_elapsed_s` 包含 npm 命令执行的全部阶段，含兼容 hook（如执行），不能直接当作 build 或真实 ready 耗时。需要备份时，在 npm 命令增加 `-- --backup-dir inbox/backups`。`--scale` 与完整兼容验收单列耗时；源码同步不默认灌水位。当前实现默认开启兼容 hook；如果明确限定为重建诊断，可显式设置 `LUCY_MCP_COMPAT=0`，结果必须记 `SKIPPED`／`NOT RUN`，不能记完整升级兼容 PASS。

禁止把 `| tail -80` 作为唯一日志管道；构建未结束时它不会实时显示尾部。需要回看末尾时，另开会话读取已保存的日志。若外层会话被中止，检查进程是否真正退出并保留日志；不能假定最后的退出码／快照一定执行到了。

#### 第三步：按 5 分钟预算处理慢构建

正式入口默认以共享截止时间约束核心重建 300 秒；超时退出 124、取消该命令进程组，并保留阶段日志。失败后的保留核验另有最多 30 秒清理窗。操作者仍应每 30–60 秒确认当前步骤；构建阶段不停止旧容器，已进入 recreate 时不能把中止当作自动回滚。首次依赖冷构建可明确传 `--timeout-seconds 900`，该次记录须注明扩展预算。

| 最后步骤／现象 | 下一步 |
|---|---|
| 只看到 `buildx bake` 进程 | 看完整日志的具体层；Bake 进程存在不证明死锁。必要时用 `docker buildx history ls`／`history logs --builder <已预检的 builder> <ref>` 恢复记录 |
| supervisor `apt-get update`／下载 Go | 历史事故是 9.3 MB 下载 22min52s；现已共用有界 apt 回退，Go 分层下载并校验 SHA256。检查具体源、截止时间与缓存；`LUCY_GO_DOWNLOAD_BASE` 可显式覆盖 Go 源 |
| frontend／基础镜像 registry HEAD 401/403 | 正式 Dockerfile 已去掉外部 frontend，固定多架构基础摘要；默认访问官方 `registry-1.docker.io`，企业镜像可用 `LUCY_BASE_REGISTRY` 覆盖。区分坏镜像站与 daemon 直连超时，不反复盲试或默认改全局配置 |
| `importing cache manifest from project-lucy:demo` | 检查是否回归了禁止的本地 tag `cache_from`；不要加回该配置“加速” |
| 仅改源码却重装 KTX／Python／npm | 核对 lockfile、版本、基础镜像、镜像源参数及构建指令是否变更；明确缓存丢失／冷构建原因，再决定是否继续冷构建 |
| 无任何中间日志 | 先查外层是否用了 tail／输出截断；不要再开同目标并行构建来“试试” |

依赖复用镜像是一条**受条件限制的恢复方式**：先核对固定镜像 ID、架构、KTX/Python、正式 Dockerfile、manifest/lockfile、KTX patch、supervisor 与相关构建输入一致；无法证明或输入有变化时，重建依赖。复用时清除旧源码、完整复制当前构建上下文并重建前端，生成新镜像后重建容器。不要把 2026-12-04 的 `inbox/` 临时 Dockerfile 复制成通用默认入口；它的 37.5s 成功记录也不证明标准脚本已经修好。

**宿主机可联网、Docker daemon 无法拉基础镜像时**：先区分网络边界。宿主机的 `HTTP_PROXY=http://127.0.0.1:...` 不能直接当作 Docker VM 的代理。2026-12-04 实测镜像站 HEAD 401、daemon 直连 registry 超时，而宿主机可通过既有代理读取固定索引；该情况下可用机器已有的 `crane` 从宿主机预取相同摘要，并导入当前 daemon。此操作仅补齐官方基础镜像缓存，不复用业务旧镜像，不修改全局代理，也不是 300 秒温缓存重建本身。

预取时使用 Dockerfile 中当前的固定摘要，先校验索引含目标架构，保持 TLS 与摘要校验。`crane pull --format=oci --annotate-ref <固定摘要引用> <目录>` 输出的是 **OCI 目录**；其中 `oci-layout`、`index.json`、`blobs/` 需打包后交给 `docker load --platform <本机目标平台> -i <归档>`。导入后用 `docker image inspect <同一摘要引用>` 核对，再按需给同一镜像加上 Dockerfile 使用的 tag；不能用任意同名镜像代替固定摘要。若 `crane` 不可用或宿主机也无法访问，保留旧服务并报告具体网络阻塞，不要求部署人员盲改代理或反复开构建。

#### 第四步：独立确认镜像、真实 ready、数据及主路径

1. 用同一 compose/project 重新取得容器 ID，核对新镜像 ID、实际 `/data/lucy` 卷及 mounts；无源码临时 bind。必要时 `docker diff <容器>` 检查 `/app` 源码是否被热补丁覆盖。
2. 正式入口现已要求 **目标镜像＋Docker healthy＋health 数据 ready**；HTTP 200、顶层 `ok=true` 的 degraded 不会通过。下面的独立有界探针用于复核或排障，不能把单独健康通过扩展为完整兼容验收。

```bash
bash <<'BASH'
set -euo pipefail
lucy_cid="$(docker compose -f deploy/compose/docker-compose.demo.yml ps -q lucy)"
test -n "$lucy_cid"
node - "$lucy_cid" "${LUCY_DEMO_WEBUI_HOST_PORT:-55176}" <<'NODE'
const { execFileSync } = require('node:child_process');
const [cid, port] = process.argv.slice(2);
const started = Date.now();
const deadline = started + 120_000;
(async () => {
  do {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
        signal: AbortSignal.timeout(5000)
      });
      const body = await res.json();
      const health = execFileSync('docker', ['inspect', cid, '--format', '{{.State.Health.Status}}'], {
        encoding: 'utf8', timeout: 5000
      }).trim();
      if (res.ok && body.ok === true && body.data?.status === 'ok' &&
          body.data?.ktxRuntime?.ready === true && health === 'healthy') {
        console.log(`Docker healthy; health status=ok; KTX runtime ready; probe_elapsed_ms=${Date.now() - started}`);
        return;
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000));
  } while (Date.now() < deadline);
  throw new Error('120s 内未确认真实 ready；检查容器日志与 health，不报升级成功');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
NODE
docker exec "$lucy_cid" /app/scripts/runtime/docker-healthcheck.sh
docker exec "$lucy_cid" ktx admin runtime status
docker image inspect project-lucy:demo --format '{{.Id}} {{.Architecture}}'
docker inspect "$lucy_cid" --format '{{.Image}} {{json .Mounts}}'
BASH
```

3. 对本次改动文件及新增依赖做 **主机／独立镜像容器／运行容器** 三方哈希核对；仅 host＝运行容器不足以排除 `docker cp`。独立镜像可用 `docker run --rm --entrypoint sha256sum <本次镜像ID> /app/<文件>` 检查，不启动业务入口。`roles.ts` 等新增 import 必须随完整源码入镜像，不能只热补丁一两个文件。
4. 检查前后 preserve 快照；关键账号／ACL／配置可额外比哈希，禁止输出凭据内容。现有 SQLite 快照可能只有文件大小，不能据此声称全表数据等价。即使兼容 hook 失败、容器已被替换，也独立完成此步。
5. 从受影响的实际入口做 Day-0 主路径验证，记录请求和结果。KTX CLI 的只读 SQL、公共 MCP 未认证返回 401 只能证明各自检查点，不能代替已认证 MCP 业务路径或整套兼容 UAT。
6. 回复中列出 build／命令退出／真实 ready 的各自耗时、前后镜像 ID、保留核验、兼容结果及实测地址。Demo 默认 WebUI：`http://127.0.0.1:55176`；MCP：`http://127.0.0.1:57881/mcp`，以本次实际端口为准。

历史事故见 [2026-12-04 错题](../lessons/2026-12-04-demo-rebuild-hidden-download-and-readiness.md)；本节已与 [REQ-0185 正式脚本修复](../backlog/entries/REQ-0185-demo-upgrade-reliability.md) 对齐，实际重建记录与尚未执行的验收以该条记录为准。

## 5. Recommended Customer Config Mount

客户 headless 部署推荐把业务配置维护为 `customer-config/`，并 bind mount 到 `/data/lucy`：

```bash
docker compose -f docker-compose.yml -f deploy/compose/docker-compose.customer-config.yml up -d --build
```

`deploy/compose/docker-compose.customer-config.yml` 内容：

```yaml
services:
  lucy:
    volumes:
      - ./customer-config:/data/lucy
```

推荐配置包结构：

```text
customer-config/
  ktx.yaml
  semantic-layer/
  wiki/
  evals/
  skills/
  webui/config/access.yaml
  .ktx/secrets/
  .ktx-ui/
```

此模式下，Lucy image 与客户配置解耦：升级镜像不会覆盖业务口径、权限、wiki、eval 或 secret。`docker cp` 手工拷贝只作为 POC / 救急路径；自定义 `LUCY_TEMPLATE_ROOT` 适合多环境企业模板，不作为默认客户部署方式。

仓库提供可提交的 `customer-config.example/`，用于说明目录形态和字段边界；其中不包含真实 secret。

静态检查：

```bash
npm run smoke:p0:headless-config -- --root customer-config.example
```

客户真实配置包建议额外校验 secret 文件存在：

```bash
npm run smoke:p0:headless-config -- --root customer-config --require-secret-files
```

## 6. Configure Database

首版仍需要编辑 `/data/lucy/ktx.yaml` 和挂载密码文件。若使用 §5 推荐的 bind mount 模式，实际编辑宿主机 `customer-config/ktx.yaml`；容器内路径仍是 `/data/lucy/ktx.yaml`。

默认镜像首次启动时会从 **`customer-config.example`** 组装的 template seed 出 `/data/lucy/ktx.yaml`（`customer-db` 占位）。客户生产部署必须编辑 volume（或 bind-mount `customer-config/`）中的连接信息与密码文件路径。`deploy/compose/docker-compose.customer-config.yml` 会设置 `LUCY_DISABLE_TEMPLATE_SYNC=1`，避免 template 再次合并进客户目录。

推荐做法：

1. 启动一次容器，让 `/data/lucy` 完成初始化。
2. 编辑 volume 中的 `ktx.yaml`，替换 `<CHANGE-ME-*>`。
3. 将数据库密码写入 `/data/lucy/.ktx/secrets/<password-file>`。
4. 确保 `ktx.yaml` 的 `password:` 指向容器内路径，例如：

```yaml
password: file:/data/lucy/.ktx/secrets/<password-file>
```

5. 重启：

```bash
docker compose restart lucy
```

后续可将数据库接入向导产品化到治理 UI；本节的配置文件路径是首版客户 headless 部署路径。

### Docker Secrets Override

如果客户平台要求 Docker secrets，可使用仓库内的 override 文件：

```bash
mkdir -p secrets
printf '%s' '<mysql-password>' > secrets/mysql-password
printf '%s' '<postgres-password>' > secrets/postgres-password
docker compose -f docker-compose.yml -f deploy/compose/docker-compose.secrets.yml up -d
```

容器内 secret 路径为 `/run/secrets/mysql_password` 和 `/run/secrets/postgres_password`。在 `ktx.yaml` 中引用：

```yaml
password: file:/run/secrets/mysql_password
```

未使用的 secret 可以保留占位文件，或按客户实际数据库类型裁剪 override。

## 7. Healthcheck

容器 healthcheck 执行：

- `ktx --version`
- `GET http://127.0.0.1:${LUCY_WEBUI_PORT}/api/health`
- TCP connect `127.0.0.1:${LUCY_PROXY_PORT}`

手动验证：

```bash
curl http://localhost:5174/api/health
docker compose exec lucy ktx --version
```

## 8. MCP Agent Config

Agent 平台应接入 Lucy MCP Proxy。URL **必须**使用部署方配置的 `LUCY_PUBLIC_MCP_URL`（WebUI 展示/复制的同一个值），不要手写 `localhost` / `127.0.0.1`：

```json
{
  "mcpServers": {
    "lucy": {
      "type": "http",
      "url": "<LUCY_PUBLIC_MCP_URL>",
      "headers": {
        "Authorization": "Bearer <LUCY_AGENT_TOKEN>"
      }
    }
  }
}
```

`<LUCY_PUBLIC_MCP_URL>` 来自运行时 Advertise 配置（见 §9）；`<LUCY_AGENT_TOKEN>` 来自持久化目录中的 `webui/config/access.yaml` agent/token 配置或一次性 token 创建流程。不要把内部 `KTX_INTERNAL_TOKEN` 配给外部 agent。

## 9. Runtime Environment

| Env | Default | Meaning |
|---|---|---|
| `KTX_PROJECT_ROOT` | `/data/lucy` | KTX/Lucy 项目根目录 |
| `KTX_INTERNAL_TOKEN` | 卷内 `.ktx-ui/ktx-internal-token`，缺省才生成 | Lucy proxy 调用 KTX upstream 的内部 token。平滑升级复用该文件，避免历史客户端被注销 |
| `KTX_MCP_HOST` | `127.0.0.1` | KTX upstream bind host |
| `KTX_MCP_PORT` | `7878` | KTX upstream port |
| `LUCY_WEBUI_HOST` | `0.0.0.0` | health/API service bind host |
| `LUCY_WEBUI_PORT` | `5174` | health/API service port |
| `LUCY_PROXY_HOST` | `0.0.0.0` | MCP Proxy bind host |
| `LUCY_PROXY_PORT` | `7879` | MCP Proxy port |
| `LUCY_PROXY_UPSTREAM_HOST` | `127.0.0.1` | KTX upstream host for proxy forwarding |
| `LUCY_PROXY_UPSTREAM_PORT` | `7878` | KTX upstream port for proxy forwarding |
| `LUCY_PUBLIC_MCP_URL` | compose default `http://127.0.0.1:7879/mcp` (customer) / `http://127.0.0.1:57881/mcp` (demo); unset in bare npm → fallback | **Advertise**：Public MCP endpoint shown by WebUI and copied into agent configs. Distinct from Listen (`LUCY_PROXY_*`) and Publish (host `ports` / Ingress). Remap host proxy port → update this URL too; reverse-proxy deployments set the external https URL instead. Unset → `fallback` (local npm only; not deployment-ready). |
| `KTX_TELEMETRY_DISABLED` | `1` | 禁用 KTX telemetry |

Compose 宿主端口映射变量：

| Env | Default | Meaning |
|---|---|---|
| `LUCY_WEBUI_HOST_PORT` | `5174` | 宿主机映射到容器 `5174` 的 health/API 端口 |
| `LUCY_PROXY_HOST_PORT` | `7879` | 宿主机映射到容器 `7879` 的 MCP Proxy 端口 |

## 10. Current Limitations

- 首版只定义单机 Docker Compose，不包含 Kubernetes/Helm。
- 首次数据库配置仍需要编辑 `customer-config/ktx.yaml` 或挂载等价配置文件。
- 镜像内包含 `git`，因为 KTX 启动时需要初始化/访问项目 git repository。
- WebUI production server 当前使用 `tsx` 运行 TypeScript server；这是仓库内部实现细节，不是客户标准入口，后续可优化为编译后的 slim runtime image。
- P0 smoke 已覆盖 image build、compose up、health API、MCP proxy 响应、镜像内 KTX version、semantic-layer validate、KTX CLI 查询、临时 MCP `tools/list` 与 `sl_query`。
- KTX 0.16.0 MCP `tools/list` 当前不暴露 `sl_validate`；validate gate 使用 CLI `ktx sl validate`。
- Demo 数据库尚未内置；正式 CI/release 不应依赖生产或个人可访问数据库。
- 业务 eval 仍依赖可访问的目标数据库和 agent CLI 环境。
- Skill Editor / Skill 版本化 UI、MCP endpoint 生命周期管理 UI、系统 metrics/告警/日志聚合、对象存储归档均不属于首版客户 headless 交付范围。
- 可选 Agent Chat（A3：Open WebUI + Hermes）**不是**本客户 source bundle 或默认 `docker compose up` 的一部分。如需验证附包，请另行获取；本包内不含 A3 compose、Runbook 或 smoke 命令入口。

## 11. P0 Smoke

默认本地 gate：

```bash
npm run smoke:p0
```

Docker gate：

```bash
npm run smoke:p0:docker
```

Docker smoke 默认使用宿主端口 `55175` 和 `57880`，避免和本地开发服务的默认
`5174` / `7879` 冲突。可用 `LUCY_DOCKER_SMOKE_WEB_PORT` 和
`LUCY_DOCKER_SMOKE_PROXY_PORT` 覆盖。

Demo Docker gate（不依赖个人或生产数据库）可用纯 Docker 命令完成：

```bash
docker compose -f deploy/compose/docker-compose.demo.yml up -d --build
docker compose -f deploy/compose/docker-compose.demo.yml ps
curl http://127.0.0.1:55176/api/health

docker compose -f deploy/compose/docker-compose.demo.yml exec demo-db \
  mysql -u lucy -plucy_demo dataforai -e \
  "SELECT COUNT(*) AS orders FROM superstore_orders; SELECT COUNT(*) AS people FROM superstore_people; SELECT COUNT(*) AS returns_count FROM superstore_returns;"

docker compose -f deploy/compose/docker-compose.demo.yml exec lucy \
  ktx --project-dir /data/lucy connection test demo-mysql

docker compose -f deploy/compose/docker-compose.demo.yml exec lucy \
  ktx --project-dir /data/lucy admin reindex --force --output json

docker compose -f deploy/compose/docker-compose.demo.yml exec lucy \
  ktx --project-dir /data/lucy sl validate superstore_orders --connection-id demo-mysql

docker compose -f deploy/compose/docker-compose.demo.yml exec lucy \
  ktx --project-dir /data/lucy sl --connection-id demo-mysql query \
  --measure superstore_orders.total_sales \
  --dimension superstore_orders.region \
  --segment superstore_orders.active_rows \
  --limit 5 \
  --execute \
  --max-rows 5
```

期望 demo 数据与 `examples/docker-demo/mysql/_baseline.json` 一致：orders = `1000`，people = `4`，returns_count = `60`；region 销售额为 East `550670.8159`、Central South `363958.9831`、Northeast `302200.0925`、Southwest `242646.2038`。

清理 demo：

`down -v` 只删除该 compose 的容器、网络和命名卷，不删除镜像。不要在清理时顺手删除 `project-lucy:debug-main`。

```bash
docker compose -f deploy/compose/docker-compose.demo.yml down -v
```

仓库开发 / CI 环境可用自动化 smoke 跑同一主链路：

```bash
npm run smoke:p0:demo
```

该自动化 gate 使用 `deploy/compose/docker-compose.demo.yml` 启动 MySQL demo DB 与 Lucy，验证：

- demo DB health。
- Lucy health API `/api/health`。
- `ktx connection test demo-mysql`。
- `ktx admin reindex --force`。
- `ktx sl validate`。
- `ktx sl query --execute`。
- 经 Lucy MCP Proxy bearer token 调用 `tools/list`、`sl_read_source`、`sl_query`。

Business eval catalog gate：

```bash
npm run smoke:p0:business-eval
```

该 gate 验证核心 business eval suite 可被 runner 读取。完整 LLM/agent eval
执行仍依赖外部 agent CLI、模型账号和目标数据库，应在人工验收或 CI secret 环境中运行。

客户主链路 gate（依赖本机 `ktx.yaml` 的真实只读数据库连接）：

```bash
npm run smoke:p0:customer
```

该客户主链路 smoke 面向仓库开发 / CI 环境，默认值仅用于本仓库内部验证；客户项目应按自己的 connection/source/measure 覆盖：

```bash
LUCY_P0_CONNECTION_ID=<connection-id> \
LUCY_P0_SOURCE_NAME=<source-name> \
LUCY_P0_MEASURE=<source.measure> \
LUCY_P0_DIMENSION=<source.dimension> \
LUCY_P0_SEGMENT=<source.segment> \
npm run smoke:p0:customer
```

Headless 配置包 gate（不依赖真实数据库连接）：

```bash
npm run smoke:p0:headless-config -- --root customer-config --require-secret-files
```

该 gate 验证 `/data/lucy` 配置包形态、secret 引用、semantic-layer/wiki/eval/access 解析与 compose override，不能替代 `connection test`、`reindex`、`sl validate` 和 SOW trust E2E。

## 12. Troubleshooting

查看日志：

```bash
docker compose logs -f lucy
```

检查容器健康状态：

```bash
docker compose ps
```

进入容器：

```bash
docker compose exec lucy bash
```

验证 KTX：

```bash
docker compose exec lucy ktx --version
docker compose exec lucy ktx status --project-dir /data/lucy
```

如果 bind mount 后配置看不到，先确认是否使用了 `deploy/compose/docker-compose.customer-config.yml`，以及 `./customer-config` 是否相对当前 compose 执行目录存在。

## 13. v0.2 增补：全链路测试用例矩阵

> 本节于 2026-06-23 加入。覆盖镜像构建 → 启动 → 健康检查 → 数据接入 → 语义层 → Proxy 鉴权 → 业务查询 → 失败/边界 → 自动化门禁，~35 条 TC。

### 13.1 用例组织

- ID：`TC-<域>-<编号>`（如 `TC-DEMO-001`）
- 优先级：P0 = 部署门禁；P1 = 业务验证；P2 = 边界 / 故障恢复
- 执行方式：M = 手工；S = 脚本；A = 自动化（`smoke:p0:*`）

### 13.2 数据基线单一事实源

所有业务断言期望值必须来自 `_baseline.json`，不要在测试脚本里硬编码：

```
examples/docker-demo/mysql/_baseline.json
examples/postgres-demo/postgres/_baseline.json
```

修改 seed 或 rows 后重跑生成器即可刷新基线。

### 13.3 P0 用例速查（部署门禁）

| 用例 | 校验点 | Pass 条件 |
|---|---|---|
| TC-BUILD-001 | `docker compose build --no-cache` | 退出码 0；镜像 `project-lucy:demo` 出现 |
| TC-START-001 | demo stack 启动 | `lucy` 与 `demo-db` 均 `Up (healthy)` |
| TC-NET-001 | Lucy health API `/api/health` | HTTP 200；`bundledKtxVersion` 与 `LUCY_EXPECTED_KTX_VERSION` 一致 |
| TC-NET-003 | 内置 docker-healthcheck | `docker inspect` 返回 `healthy` |
| TC-DATA-001 | demo MySQL 直连 | 行数与 `_baseline.json#counts` 一致（1000/4/60） |
| TC-DATA-002 | `ktx connection test demo-mysql` | 退出码 0 |
| TC-DATA-003 | `ktx admin reindex --force` | `--output json` 含 `"ok": true` |
| TC-DATA-004 | `ktx sl validate superstore_orders` | 退出码 0 |
| TC-PROXY-001 | Proxy initialize 握手 | HTTP 200；`mcp-session-id` 存在 |
| TC-PROXY-003 | tools/list 必备工具 | 含 `kx_catalog / sl_query / sl_read_source / wiki_search`；**不含** `sql_execution` |
| TC-PROXY-005 | sl_query 按 region 分组 | 4 行；`sales_by_region` 完全匹配 baseline |
| TC-BIZ-001 | 总销售额 | `measures.total_sales` |
| TC-BIZ-002 | 总订单数 | `counts.active_orders` |
| TC-BIZ-003 | 利润率 | `measures.profit_margin` |
| TC-BIZ-004 | East region 销售 | `sales_by_region.East` |
| TC-AUTO-001 | `npm run smoke:p0:demo` | 末尾输出 `PASS` |
| TC-CONFIG-001 | `npm run smoke:p0:headless-config -- --root customer-config --require-secret-files` | 配置包结构、secret 引用、wiki/eval/access 均通过 |

### 13.4 P1 业务查询

| 用例 | 工具 | 期望 |
|---|---|---|
| TC-BIZ-005 | sl_query + segment=`high_discount` | `counts.high_discount_rows` = 132 |
| TC-BIZ-006 | sl_query + segment=`loss_rows` | `counts.loss_rows` = 49 |
| TC-BIZ-007 | sl_query + segments=[high_discount, loss_rows] | 交集返回 ≥ 1 行 |
| TC-BIZ-008 | join `superstore_returns` | 60 行；总销售额 < 200000 |
| TC-BIZ-009 | join `superstore_people` | `Central South → Bob` |
| TC-BIZ-010 | dimension=`YEAR(order_date)` | 4 年分布均匀 |
| TC-AUTO-002 | `npm run smoke:p0:postgres-demo` | PASS |
| TC-AUTO-003 | `npm run security:baseline` | 无 critical |

### 13.5 P2 失败 / 边界

| 用例 | 场景 | 处置 |
|---|---|---|
| TC-FAIL-002 | demo-db 短暂不可用 | 恢复后 `connection test` 重新通过 |
| TC-FAIL-003 | 5174 端口被占 | lucy healthcheck 失败；改 `LUCY_DEMO_WEBUI_HOST_PORT` |
| TC-FAIL-005 | DROP 表后 sl_query | 响应 error 含表名 |
| TC-FAIL-007 | demo 卷残留导致旧状态 | `down -v` 后 `up` 解决 |

### 13.6 完整用例文档

完整 ~35 条 TC 含命令、参数、错误对照见 `docs/governance/lucy-test-cases.md`，随发布产物输出到 `release/lucy-test-cases.md`。

```bash
npm run release:artifacts -- --out release/
# 或直接调用：
node scripts/release/release-artifacts.mjs --out release/
```

发布产物中的 `lucy-docker-source-bundle.tar.gz` 是客户可安装包；metadata、SBOM 和单独的 Markdown 文档只用于发布说明。

## 14. v0.3 增补：POC Demo Evals（独立语境）

POC 演示 **不在** 默认 `docker-compose.yml` 内提供 demo 数据库。完整边界见 `docs/specs/lucy-poc-demo-isolation-spec.md`。

`deploy/compose/docker-compose.demo.yml` 与 `deploy/compose/docker-compose.postgres-demo.yml` 挂载 **demo 专用** eval，与自包含 DB 基线对齐：

| Compose | Eval mount |
|---|---|
| `deploy/compose/docker-compose.demo.yml` | `../../examples/docker-demo/project-template/evals` → `/data/lucy/evals:ro` |
| `deploy/compose/docker-compose.postgres-demo.yml` | `../../examples/postgres-demo/project-template/evals` → `/data/lucy/evals:ro` |

挂载要点：

- read-only，不影响 demo-data volume 的运行时状态
- **禁止** 挂载仓库根 `./evals`（如 `evals/superstore/` 按 Aliyun 10194 行校准，与 demo 1000 行基线不一致）
- demo eval gold 单一事实源：`examples/docker-demo/mysql/_baseline.json`（Postgres 同生成器输出）
- 调整后无需重启 demo-db；只 `docker compose up -d lucy` 即可

## 15. v0.2 增补：大陆网络环境

针对中国大陆用户访问 Docker Hub / npmjs 受限的场景：

| 受限项 | 处置 |
|---|---|
| `docker pull node:22-bookworm-slim` / `mysql:8.4` 慢 | `~/.docker/daemon.json` 加 `registry-mirrors`：`https://docker.m.daocloud.io` |
| `npm ci` 慢 | `npm config set registry https://registry.npmmirror.com` |
| `apt-get` / `npm ci` / `ktx admin runtime install` 拉取缓慢 | 镜像构建在官方源短超时后自动改走清华、阿里云、腾讯云。npm 用 npmmirror。要固定单一来源再传 `APT_MIRROR`（主机名）、`NPM_REGISTRY`（无 scheme）、`UV_INDEX_URL`（完整 simple URL）。ktx 捆绑的 uv 通过 `managedRuntimeUvEnv` 读取 `UV_INDEX_URL`，无需改 ktx。这些选择只在构建期生效 |
| 终端要走代理 | `export HTTPS_PROXY=http://127.0.0.1:7897` 后再 `docker compose up`；Docker Desktop 还要在 Settings → Resources → Proxies 同步 |

Docker Desktop 用户在镜像构建时不会自动继承 shell 代理，必须显式配置 daemon.json 或 Docker Desktop UI，否则 build 阶段 apt-get / npm install 超时。

可用的 PyPI 镜像（`https://<host>/pypi/simple/` 形式）：

- `mirrors.aliyun.com`（默认推荐）
- `pypi.tuna.tsinghua.edu.cn`
- `mirrors.cloud.tencent.com`
- `mirror.baidu.com/pypi/simple`
