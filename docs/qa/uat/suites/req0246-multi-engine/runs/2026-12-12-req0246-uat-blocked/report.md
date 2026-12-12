# REQ-0246 UAT 跑次报告 — 2026-12-12-req0246-uat-blocked

| 元数据 | 内容 |
|---|---|
| 套件 | `UAT-SUITE-REQ0246-MULTI-ENGINE-VALIDATION` |
| 合同 | [Spec v1.0](../../../../../../specs/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-spec.md) · [Plan v1.0](../../../../../../plans/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-plan.md) |
| 跑次 | `2026-12-12-req0246-uat-blocked` |
| 日期 | 2026-12-12 |
| 执行 | KSXC CLI（多 Agent 开发后汇合验证） |
| 环境 | macOS 26 arm64／OrbStack Docker 29.8.2；候选镜像 `project-lucy:req0246-multi-engine-uat`（`sha256:896baf2c8bf3d29f5df586ee981d59824a8afc1bb6a9b69403c6a7afa3986c16`，`linux/arm64`） |
| **判定** | **BLOCKED（环境）**：镜像构建通过；隔离栈因 SQL Server 镜像拉取超时未能启动，UAT 用例未执行。**不是功能 FAIL，也不是 PASS**。 |

## 1. 结论

REQ-0246 的实现与镜像构建已完成；但本机环境无法拉取
`mcr.microsoft.com/mssql/server:2022-latest`（以及 `:2019-latest`），
隔离栈无法启动，`MEV-R0` 前置门禁不满足，全部 `MEV-01`–`MEV-10`
未执行。按套件判定纪律，本跑次记 **BLOCKED**，不得作为 S5 收口依据。

## 2. 证据

### 2.1 镜像构建（PASS）

```text
project-lucy:req0246-multi-engine-uat 4.51GB
sha256:896baf2c8bf3d29f5df586ee981d59824a8afc1bb6a9b69403c6a7afa3986c16 linux/arm64
```

- 构建源：当前工作区（含 Agent A–C 实现）。
- 构建参数：`LUCY_BASE_REGISTRY=docker.m.daocloud.io`（`registry-1.docker.io` 对 `node` 基础镜像返回 EOF）。
- `docker compose ... config --quiet`：exit 0。

### 2.2 隔离栈启动（BLOCKED）

```text
failed to copy: httpReadSeeker: failed open: failed to do request:
Get "https://docker.m.daocloud.io/v2/starrocks/allin1-ubuntu/blobs/sha256:cdc56ff1...":
net/http: timeout awaiting response headers
```

- StarRocks all-in-one 镜像已由 `docker pull` 缓存（8.44GB），但 Compose 启动时仍重试拉取并超时。
- `mcr.microsoft.com/mssql/server:2022-latest` 与 `:2019-latest` 两次 `docker pull` 均挂起 28+ 分钟无进展；`curl https://mcr.microsoft.com/v2/` 返回 200，判定为镜像层拉取超时/限流，而非 DNS。
- 远程 amd64 宿主 `mini`（`ssh://mini`）连接超时（`10.91.197.205:22`），无法改在 amd64 主机执行。
- 追加风险：StarRocks all-in-one 仅 `linux/amd64`，Apple Silicon 上 QEMU 运行 BE 存在 `SIGSEGV` 记录（套件 §2 已披露）。

### 2.3 代码与静态回归（PASS）

| 检查 | 结果 |
|---|---|
| `npx tsc --noEmit --incremental false -p tsconfig.json` | exit 0 |
| 定向 vitest（11 文件／161 测试） | 161 passed |
| Agent A 定向（10 文件） | 83 passed |
| Agent B 定向（6 文件） | 109 passed；`mcp-proxy-smoke` 31 passed |
| Agent C 回归（15 文件） | 185 passed |
| 全量 vitest | **10023 passed / 2 failed / 5 skipped**；2 失败为 `enabled-tables-ops-step.test.ts`（`ECONNRESET`）与 `spec-178-tools-list-compile-denial.test.ts`（`ENOTEMPTY` 临时目录），均为与本条无关的环境/临时目录抖动，重复运行结果不稳定 |
| `lint:spec-docs` / `lint:inventory-stage` / `lint:status-funnel` | PASS |
| `lint:uat-verdict` | strict 违规 0 |
| `lint:query-bind-contract` / `server-sync-io-gate` | PASS |

## 3. 未执行用例

`MEV-R0`、`MEV-01`–`MEV-10` 全部未执行（前置环境未就绪）。

## 4. 复跑命令（需 amd64 Linux 宿主＋可访问 mcr.microsoft.com）

```bash
cd /path/to/project-lucy
export LUCY_GIT_SHA="$(git rev-parse HEAD)"
export LUCY_GIT_DIRTY="$(git status --porcelain | wc -l | tr -d ' ')"
export TARGETARCH=amd64 TARGETPLATFORM=linux/amd64

docker compose \
  -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat up -d --build --wait

node scripts/uat/req0246-multi-engine/run-uat.mjs
```

## 5. 声明

- 本跑次为 **BLOCKED**，不是 PASS／PASS WITH FINDINGS／PASS WITH GAP。
- 镜像构建与静态回归通过，不等于 UAT 通过；不得据此写 S5。
- 未泄露凭据、连接串或原始 SQL。
