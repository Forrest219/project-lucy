# Onboarding 与本地 Docker Demo 重建

> 本文档从 [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md) 拆出，作为**首次拉取本仓库配置、本机 Docker demo 重建与验后核对、镜像依赖层缓存原则**的操作正文。开发治理红线与分支流程见 [`DEVELOPMENT.md`](../governance/DEVELOPMENT.md)。

## Onboarding（首次拉取本仓库）

本地测试配置（连接、ACL、内网语义层）**完全私有**，不进共享 git。仓库只提供 `.example` / demo stub / `customer-config.example`。

一键自检（只读，不改文件；有 FAIL 先按提示修复）：

```bash
nvm use                     # 读取 .nvmrc（Node 22）
npm run onboarding:check    # Node / 依赖 / npm 缓存 / Xcode CLT / KTX / Docker
```

### 0. 前置

| 依赖 | 版本 | 说明 |
|---|---|---|
| Node.js | 22（`.nvmrc`） | `Dockerfile` 与 CI 均钉 22；不要用其他大版本直接开发 |
| npm | 随 Node 22 | |
| Docker + Compose | 可用即可 | 仅 demo／UAT 需要，日常功能开发可后置 |
| Git | 任意 | 仓库含 UAT 证据产物，首次拉取建议 `git clone --filter=blob:none` |

### 1. 安装依赖与钩子

```bash
npm ci                       # 根目录：脚本与 better-sqlite3
(cd webui && npm ci)         # WebUI：Vite + Fastify
npm run hooks:install        # pre-commit / pre-push 治理钩子
```

### 2. 私有运行时配置（均不进 git）

1. `cp ktx.yaml.example ktx.yaml`（`ktx.yaml` 已 gitignore；每人/每机私有）
2. 替换 `ktx.yaml` 中的 `<CHANGE-ME-*>` 占位符为**你自己的**本地实际值（host / db / username / 密码文件绝对路径）
3. `mkdir -p .ktx/secrets && echo '<your-db-password>' > .ktx/secrets/<connection>-password`（该目录已在 `.gitignore` 排除）
4. `cp webui/config/access.yaml.example webui/config/access.yaml`（`access.yaml` 已 gitignore；按需改成你的私有 Agent / token）
5. 私有语义层 / wiki / eval：自行维护在本机（例如 `semantic-layer/<your-connection>/`），**不要 commit**；仓库仅跟踪 `semantic-layer/demo-mysql/`（CI stub）与 `examples/*/project-template/`

### 3. 没有内网库权限时：用 demo 数据源

```bash
docker compose -f deploy/compose/docker-compose.demo.yml up -d demo-db
```

宿主直连时 `ktx.yaml` 的 `host` 用 `127.0.0.1`、`port` 用 `53306`（容器内是 `demo-db:3306`），账号 `lucy` / `lucy_demo`，库 `dataforai`。会话结束执行 `docker compose -f deploy/compose/docker-compose.demo.yml down`（保留 named volume）。

### 4. 安装 KTX CLI（版本必须与镜像一致）

事实源是 `Dockerfile` 的 `ARG KTX_VERSION`：

```bash
npm install -g @kaelio/ktx@$(sed -n 's/^ARG KTX_VERSION=//p' Dockerfile)
```

国内镜像源若报 `ETARGET` / `No matching version`（例如镜像未同步 `@looker/sdk-rtl`），改用官方源；`/usr/local` 不可写时改用用户级前缀：

```bash
npm install -g --registry=https://registry.npmjs.org @kaelio/ktx@$(sed -n 's/^ARG KTX_VERSION=//p' Dockerfile)
# 或
npm install -g --prefix ~/.local @kaelio/ktx@$(sed -n 's/^ARG KTX_VERSION=//p' Dockerfile)
export PATH="$HOME/.local/bin:$PATH"
```

也可在本地 ktx 仓跑 `pnpm install && pnpm run link:dev`。

### 5. 启动与验证

```bash
ktx mcp start --project-dir "$(pwd)"
ktx status                    # 期望 Agent integration ready: yes
ktx sl "<keyword>"            # 连接是否通
npm run verify:host-ktx       # 宿主 CLI 与镜像捆绑版本一致
```

**宿主版本落后不会让任何门禁变红**（仓库里的版本断言全部打在镜像/容器内），但本机直接跑的 WebUI 是 `execFile("ktx", …)`，拿到的是 PATH 上的宿主 CLI，语义层、目录与连接测试结果会因此与交付产物不同。

### 6. 启动 Lucy MCP Proxy（`:7879`）

```bash
cd webui && npm run dev
```

配置 `.mcp.json`，指向 Lucy MCP Proxy：

```json
{
  "mcpServers": {
    "lucy": {
      "type": "http",
      "url": "http://localhost:7879/mcp",
      "headers": { "Authorization": "Bearer ${LUCY_LOCAL_TOKEN}" }
    }
  }
}
```

`${LUCY_LOCAL_TOKEN}` 用环境变量插值，本机 shell 从 `.ktx/secrets/` 读取后 `export`，不要把明文写进 `.mcp.json`。

> **凭据/路径漂移防护**：`ktx.yaml.example` / `access.yaml.example` 仅作模板；真实连接与 ACL 永不提交。

### 7. 常见环境问题

| 现象 | 原因 | 修复 |
|---|---|---|
| `prebuild-install` 报 `EACCES ... ~/.npm/_prebuilds` | 该目录被 root 占用 | `sudo chown -R $(id -u):$(id -g) ~/.npm/_prebuilds`；或 `export npm_config_cache="$HOME/.npm-cache"` 后重跑 `npm ci` |
| `No receipt for 'com.apple.pkg.DeveloperToolsCLI'` | Xcode CLT 收据缺失 | 重装 CLT：`sudo rm -rf /Library/Developer/CommandLineTools && xcode-select --install` |
| `ETARGET @looker/sdk-rtl@*` | 国内镜像未同步 | 安装 KTX 时加 `--registry=https://registry.npmjs.org` |
| `EACCES ... /usr/local/lib/node_modules` | 全局前缀不可写 | 改用 `--prefix ~/.local` 并 `export PATH="$HOME/.local/bin:$PATH"` |
| 首次 clone 很慢／占满磁盘 | 仓库含 UAT 证据产物 | `git clone --filter=blob:none` |

### 本地 Docker demo 重建

本机 demo 重建必须走 **host-native** 路径，禁止误用客户打包用的 `lucy-amd64` builder（ARM 上会变成 QEMU，经常 >10 分钟像卡住）。

**执行前必读**：[本机 demo 重建操作步骤与排障](deployment-docker.md#local-demo-rebuild)。该入口包含 builder/socket 预检、实时日志命令、超时处置及独立验后检查。下列 npm 命令是入口名称，不代表可以跳过这些步骤。

- **平滑升级（默认，保留账号与 audit 日志）**：`npm run demo:upgrade`（或 `npm run demo:rebuild`；支持 `--no-cache`、`--backup-dir inbox/backups`）。重建镜像并 `--force-recreate` 容器，**不**删除 `lucy-demo-data` volume。默认仍是 lean demo 模板，**不**自动灌 UAT 规模水位。
- **规模水位档（UAT／压测共享栈）**：`npm run demo:upgrade:scale`（或 `demo:upgrade -- --scale`）。健康检查后幂等执行 `uat:scale-baseline:ensure`（MySQL 大 Schema＋access／Wiki／Skill／审计造数）；已达标则跳过。卷内 marker＝`/data/lucy/.lucy-scale-seed`。后续只要不用 `--fresh`，平滑升级会保留水位。Hive 默认跳过；需要时设 `UAT_SCALE_INCLUDE_HIVE=1`。口径见 [`docs/qa/uat/scale-baseline.md`](../qa/uat/scale-baseline.md)。
- **从零 reseed（仅 dev 验收干净模板）**：`npm run demo:upgrade -- --fresh`（等价于删除 `lucy-demo-data` 后重新 seed）。若还要回到规模档：`npm run demo:upgrade -- --fresh --scale`。
- **Compose project name** 来自 `docker compose -f <compose file> config`（`--format json` 的 `name`）。Demo 文件在 `deploy/compose/`，project name 是该目录名（`compose`），named volume 是 `compose_lucy-demo-data`。读不到 compose config 时才回退到当前工作目录名。已设置的 `COMPOSE_PROJECT_NAME` 优先。
- **空目标卷是失败，不是 `preserved=true`**：解析出的目标 named volume 已存在且挂载点下文件数为 0，同时有运行中的容器挂载了另一个同逻辑卷名（例如 `lucy-demo-data`）且其中有文件时，升级失败，不会把 preserve check 报成 ok。
- 等价手写入口：`bash scripts/upgrade/upgrade-lucy.sh -f deploy/compose/docker-compose.demo.yml`；仍须预检脚本实际使用的 builder，不能仅以 `docker info` 成功为依据。
- amd64 开发者覆盖：脚本已按 host 自动选择；若直接 compose，传 `TARGETPLATFORM=linux/amd64 TARGETARCH=amd64`。
- 客户 amd64 离线包 / K8s integration 大包：推荐 `bash scripts/release/build-customer-amd64-image.sh`（含 G1–G4 + G4b + **G8** 门禁）；或 `docker buildx build --builder lucy-amd64 ...` 并显式 `--build-arg TARGETPLATFORM=linux/amd64 --build-arg TARGETARCH=amd64`（创建 builder 时**不要** `--use`，结束后 `docker buildx use default`）。交付前**必须**完整走一遍 [`docs/runbooks/customer-amd64-image-build-checklist.md`](customer-amd64-image-build-checklist.md)（含 `assert-image-elf-arch.sh` 对 **node+tini** 架构、Python runtime 离线预装 G4b、镜像 UID 10001 + git init **G8**、Helm MCP URL 守卫、**H3 N-1 旧 PVC 升级**及现场验收命令）。交付事故经验见 [`docs/lessons/`](../lessons/README.md)（原 preflight 大清单已作废）。K8s 升级方案见 [`deploy/k8s/helm/lucy/UPGRADE.md`](../../deploy/k8s/helm/lucy/UPGRADE.md)。详见 `docs/specs/lucy-customer-amd64-offline-delivery-spec.md` 与 `docs/specs/lucy-202608-08-image-arch-and-ktx-baseline-fix.md`。
- Demo 使用 `LUCY_TEMPLATE_ROOT=examples/docker-demo/project-template`（本地 `demo-mysql`），**不会**把内网测试库打进客户默认 seed。
- **调试参照镜像（本机保留）**：`project-lucy:debug-main` 与 `project-lucy:main-0.35.0` 钉住 GitHub `main` 的客户 `0.35.0`，供以后对照复现。它们不是滚动的 `project-lucy:demo`。`demo:upgrade` 不得覆盖、移动或删除这两个标签。镜像带 label `lucy.retain=debug-main`。`docker image prune`（无 `-a`）只删悬空镜像；`docker image prune -a` 与 `docker system prune -a` 会删掉没有容器引用的已打标签镜像，执行时必须加 `--filter "label!=lucy.retain=debug-main"`，清理后确认 `project-lucy:debug-main` 仍在。

#### 重建执行与验后核对（强制）

1. **默认保留数据**：未明确要求清空时，不用 `--fresh`、`down -v` 或删卷；先核对当前 compose project、容器与 `/data/lucy` 的实际卷名。端口、卷名和镜像 ID 取本次实值。
2. **预检实际构建端点**：升级入口先统一默认 builder 与活动本地 context 的 socket，再分别检查 daemon/builder；本次环境修正不改全局 context/builder，不覆盖显式远程目标。活动 context 的 `docker info` 成功不再作为唯一依据，不使用客户 amd64 builder。
3. **实时日志与退出码**：入口开工打印 `inbox/lucy-upgrade.*` 日志目录，逐阶段保留日志与 `events.jsonl`，静默期间输出心跳，失败和中止保留退出码。外层另存日志用 Bash `set -o pipefail` 与 `tee`；禁止将 `| tail -80` 等尾部截断作为唯一输出。
4. **温缓存源码重建默认总预算 300 秒**：入口按共享截止时间执行 preflight、build、recreate、ready、preserve，超时返回 124 并终止本次命令进程组；构建失败不切换旧容器。失败后的保留核验另有最多 30 秒清理窗。完整兼容、显式性能／规模验证单列；兼容和规模阶段各有 1800 秒上限。冷构建仅在明确需要时用 `--timeout-seconds 900` 等参数延长并单独记时，不冒充温缓存达标。只改源码却重新安装依赖，须检查缓存失效原因；已进入 recreate 的中止不等于自动回滚。
5. **以新镜像与真实 ready 交付**：入口核对构建镜像、容器实际镜像与数据卷/bind 目标，再要求 Docker `healthy`、`/api/health` 的 `data.status=ok` 与 `data.ktxRuntime.ready=true`；demo 拒绝覆盖 `/app` 的源码挂载。HTTP 200／顶层 `ok=true` 不再足以通过。与本次改动相关的源码及新增依赖仍须做 host／独立镜像／运行容器核对，排除 writable-layer 热补丁。
6. **数据保留与兼容分别核验**：入口使用合并后的全部 compose 文件定位实际卷，前置快照失败即中止；保留核验在兼容 hook 前执行，套件返回后（含失败）再次检查，构建／重建／健康失败也由退出清理路径补做。兼容套件按实际结果登记，显式 `LUCY_MCP_COMPAT=0` 只能记 `SKIPPED`／`NOT RUN`，不能记 PASS。现有快照中的文件大小／数量检查不等于 SQLite 全表内容证明。
7. **临时恢复不得固化为默认流程**：`docker cp`／源码 bind 不能证明镜像已更新。依赖复用镜像仅可在核对不可变基线、架构、KTX/Python、manifest/lockfile、构建脚本与 supervisor 等相关输入一致后使用；清除旧源码再完整复制、重建前端、重新验后核对。输入变化或无法证明一致时重建依赖；不要直接复用某次 `inbox/` 临时 Dockerfile。文档补齐也不等于脚本缺陷已经修复。

本轮事故见[2026-12-04 错题](../lessons/2026-12-04-demo-rebuild-hidden-download-and-readiness.md)，正式入口修复与验证状态见 [REQ-0185](../backlog/entries/REQ-0185-demo-upgrade-reliability.md)。

#### 镜像依赖层缓存原则（默认）

日常「让最新代码生效」应**优先复用已装依赖**，不要因为改了一句 Dockerfile `RUN` 就整层重拉 npm / apt。

| 变更类型 | 期望行为 |
|---|---|
| 只改业务源码（`COPY . .` 之后） | 依赖层 `CACHED`；只重建源码拷贝 + `vite build` |
| `package.json` / `package-lock.json`（或 KTX / 系统包版本）变更 | 才重跑对应 `npm ci` / install 层 |
| 集团或现场强制镜像源 | 用构建参数 `NPM_REGISTRY` / `UV_INDEX_URL` / `APT_MIRROR`，**不要**为换源去改 `RUN` 安装命令文案 |
| 明确要求无缓存 | 才用 `--no-cache` |

落地约束（`Dockerfile`／demo compose）：

1. **依赖层 lockfile 驱动**：`COPY package*.json` → `npm ci`；安装命令与 flags **冻结**，不因临时排障随意改 `RUN`（改一行即作废该层及之后所有层）。
2. **下载缓存与层缓存分开核实**：BuildKit npm cache mount（如 `--mount=type=cache,id=lucy-npm,target=/root/.npm`）是下载缓存优化方式，不等于 Docker 层缓存。2026-12-04 核对当前正式 Dockerfile **尚无该 mount**，不得写成已实现；后续变更需接受一次安装层失效并验证效果。当前升级先复用已有层，不为获得下载缓存临时改安装 `RUN`。
3. **WebUI 安装策略冻结为** `npm ci --include=dev --include=optional`（`NODE_ENV=production` 否则会丢掉 `@tailwindcss/oxide-*` 等 optional 原生包）。需要调整时单独评审，并接受一次依赖层失效。
4. Agent / 文档操作默认走 `npm run demo:upgrade`（有缓存），禁止把「改 Dockerfile 安装参数」当成同步代码的常规手段。
5. **禁止** demo／split compose 对 `project-lucy:demo` 使用 `cache_from`：Compose Bake 会把该标签当成 registry 引用，经 DaoCloud 等镜像站 `HEAD` → 403 或长时间停在 `importing cache manifest`。层复用依赖 BuildKit **本地** cache；门禁见 `scripts/upgrade/upgrade-lucy.test.mjs`。错题：[`docs/lessons/2026-12-03-demo-cache-from-registry-hang.md`](../lessons/2026-12-03-demo-cache-from-registry-hang.md)。
6. **镜像源逐阶段确认**：supervisor 与主运行层共用有界 apt 镜像阶梯，显式 npm／PyPI 镜像也有截止时间；Go 分层下载并验证固定版本／SHA256，demo 可用 `LUCY_GO_DOWNLOAD_BASE` 覆盖。debian slim 安装 CA 前保持包签名验证，不盲用缺证书的 HTTPS apt 源。Dockerfile 使用内置 frontend、固定 amd64/arm64 多架构基础索引摘要，默认 `LUCY_BASE_REGISTRY=registry-1.docker.io`，可显式覆盖企业镜像站。Docker daemon 的网络与宿主机代理不互推；缺基础镜像时先确认 daemon 可达或按同一摘要预载缓存，不盲改全局设置或反复重建。
