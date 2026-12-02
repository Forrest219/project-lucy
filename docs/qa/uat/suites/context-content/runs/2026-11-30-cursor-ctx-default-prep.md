# UAT「默认使用业务上下文」开跑前 Prep Checklist（P1-77／Wave3-098）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 席位 | **Wave3-098 PREP**（Cursor fixer） |
| 套件／组 | [`UAT-SUITE-CONTEXT-CONTENT`](../suite.md) — [默认使用业务上下文](../cases.md#默认使用业务上下文) |
| 合同 | P1-77／REQ-030-098 · [Spec](../../../../specs/lucy-20261123-default-business-context-adoption-spec.md) SC-01–SC-08 · [Plan](../../../../plans/lucy-20261123-default-business-context-adoption-plan.md) |
| 判定脚本 | `node scripts/uat/context-default-adoption.mjs judge <receipts.json>`（B2；`node --test scripts/uat/context-default-adoption.test.mjs` 校准） |
| **Prep 判定** | **NOT RUN**（本文仅前置清单；**未执行 live UAT**；**≠ PASS**；**≠ 功能合同收口**；**≠ 可上线**） |
| **Live 裁定** | [2026-11-30-cursor-wave3-098-ctx-default.md](2026-11-30-cursor-wave3-098-ctx-default.md) — **BLOCKED**（上游 096 候选 A 未封存） |

---

## 0. 执行者须知

- **禁止**在无 **P1-75 候选 A** 的 **G1／G2 正式封存回执**时开跑 `UAT-CTX-DEFAULT-*` 正式臂（含 PERF／MIX）。见 [C／D 档授权 D5](../../../../reviews/2026-11-29-c-d-scale-uat-authorization.md) 与 [IRR G1 进度](../../interactive-read-resilience/runs/2026-11-30-cursor-wave2-g1-progress.md)（**096 候选 A 尚未封存**）。
- **禁止**用改前 kscc／kimi 跑次（[`2026-11-23-kscc-ctx-default.md`](2026-11-23-kscc-ctx-default.md)／[`2026-11-23-kimi-ctx-default.md`](2026-11-23-kimi-ctx-default.md)）冒充本组正式双宿主 PASS。
- **禁止**把 Bearer／密码／原始 nonce 写入 runs／INDEX；只记 `sha256(nonce)` 前 12。
- 浏览器（MIX）：系统 Chrome headed **1920×1080**，前台与 API 耗时分列（见 [CONVENTIONS § WebUI](../../CONVENTIONS.md)）。
- WebUI 登录凭据：**现读**桌面文件（路径 only，不写密码）：`/Users/forrest/Desktop/lucywebui logi.txt`（规则见 `.cursor/rules/lucy-webui-uat-login.mdc`）。

---

## 1. 上游依赖（P1-75 候选 A）

| 项 | 要求 | 当次状态（Prep 登记） |
|---|---|---|
| 总账 | P1-75／REQ-030-096 [IRR 套件](../../interactive-read-resilience/suite.md) | 进行中 |
| **候选 A** | 独立通过 **G1**（`UAT-READ-RES-R0`／`01`–`06`／`08`）+ **G2**（`07` 同窗运维）的**同一**冻结构建、镜像摘要、夹具哈希与原始回执 | **未就绪** — [G1-02 PASS](../../interactive-read-resilience/runs/2026-11-30-cursor-wave2-g1-02-pass.md)；G1 余项 + G2 **未封存**（≠ 096 候选 A 全绿） |
| 性能对照 A 侧 | [UAT-CTX-DEFAULT-PERF](../cases.md#uat-ctx-default-perf)：`01／05` 交错 A/B；`02–04` 以 A 侧 `02E／03E／04E` 冻基线 | **BLOCKED**（候依赖上表） |
| MIX 分母 | [UAT-CTX-DEFAULT-MIX](../cases.md#uat-ctx-default-mix) 复用 **已通过 P1-75 G2** 的 50 路握手／查询＋三窗运维 | **BLOCKED**（候依赖上表） |
| 授权裁定 | [2026-11-29 C／D 档](../../../../reviews/2026-11-29-c-d-scale-uat-authorization.md)：**098 后置于候选 A 封存**；D4 正式双宿主＝**Claude Code CLI + Cursor Agent CLI** | 已读；未开跑 |

**Prep 结论**：在收到 P1-75 **候选 A 封存跑次路径**（含 G1／G2 判定 JSON）之前，本组 live／PERF／MIX 一律记 **NOT RUN** 或 **BLOCKED**，不得登记组 **PASS**。

---

## 2. 双宿主必做（套件级）

| 宿主 | 二进制／适配器 | MCP 形态 | 工作目录 |
|---|---|---|---|
| **A — Claude Code CLI** | `claude` · [`scripts/e2e/adapters/claude-code.mjs`](../../../../scripts/e2e/adapters/claude-code.mjs) | `--strict-mcp-config` + 单 server Bearer（`/tmp` 0600 `mcp.json`） | **仓库外**每题独立空目录 |
| **B — Cursor Agent CLI** | `agent` 或 `cursor-agent` · [`scripts/e2e/adapters/cursor-cli.mjs`](../../../../scripts/e2e/adapters/cursor-cli.mjs) | `.cursor/mcp.json` + `Bearer ${env:…}` | **仓库外**每题独立空目录 |

### 2.1 开跑前宿主探针（复制执行）

```bash
# Claude Code：需 ANTHROPIC_API_KEY | ANTHROPIC_AUTH_TOKEN 或 claude login
command -v claude && claude --version
claude auth status 2>/dev/null || true

# Cursor Agent CLI：需 CURSOR_API_KEY（或当次认可的登录态）
command -v agent || command -v cursor-agent
(agent --version 2>/dev/null || cursor-agent --version 2>/dev/null) || true
```

- 记录：**宿主版本、模型 ID、原生 MCP 配置路径**（不写 Token）。
- 缺一宿主 → 受影响必做项记 **BLOCKED**（不用 GUI 冒充 Cursor CLI 半边，见 [fixtures §禁止](../fixtures.md#禁止)）。

### 2.2 每题会话隔离（cases 执行与取证）

- 每题：**新进程 + 新 MCP session**；先跑全部**自然问句**，再跑**显式对照**（`02E`／`03E`／`04E`）。
- 提示词仅含 cases 表内「用户原话」或指定追加句；测试配置只负责 MCP 连接与证据采集。
- 轨迹须可关联：`wiki_read`／`lucy_skill_read`（或等价 Resource／Prompt 读）↔ `lucy_query` ↔ 用户可见答复。

---

## 3. 环境与规模（候选 A 栈对齐 P1-75 G1／G2）

> **Prep 阶段不执行**下列命令；正式开跑前按顺序核对 exit code 并记入 `UAT-CTX-DEFAULT-R0`。

### 3.1 栈与端口

| 项 | 典型值 | 核验 |
|---|---|---|
| Compose | `deploy/compose/docker-compose.demo.yml` | `docker compose … ps` → `lucy` **healthy** |
| 容器 | `compose-lucy-1` | — |
| WebUI | `http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT:-55176}` | 登录后 Admin API 可用 |
| MCP Proxy | `http://127.0.0.1:${LUCY_DEMO_PROXY_HOST_PORT:-57881}/mcp` | pathname 必须 `/mcp` |
| G1／G2 资源档 | **2 CPU／2 GiB** + `target-3m`（与 IRR 正式档一致） | 禁止 lean demo 冒充 MIX／PERF |

### 3.2 推荐命令序（正式开跑复制区）

```bash
# 1) 平滑升级 + 规模水位（保留卷；与 P1-75 同口径）
BUILDPLATFORM=linux/arm64 npm run demo:upgrade:scale

# 2) 叠加 2C/2Gi（与 demo 同卷）
docker compose -f deploy/compose/docker-compose.demo.yml \
  -f deploy/compose/docker-compose.customer-stability.yml up -d --force-recreate lucy

# 3) 等待 healthy 后冻结 R0
curl -sS "http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT:-55176}/api/health" | tee inbox/uat-ctx-default-<date>/health.json
git rev-parse HEAD; git status --porcelain

# 4) 全局规模基线（本组开跑必核）
npm run uat:scale-baseline
env -u UAT_T3M_RELAX_RESOURCE npm run uat:scale-baseline:check:target-3m

# 5) 资源上限手核（NanoCpus=2000000000, Memory=2147483648）
docker inspect "$(docker compose -f deploy/compose/docker-compose.demo.yml ps -q lucy | head -n1)" \
  --format 'Memory={{.HostConfig.Memory}} NanoCpus={{.HostConfig.NanoCpus}}'
```

### 3.3 UAT-CTX-DEFAULT-R0 附加门禁（cases §开跑门禁）

1. 按 [默认使用业务上下文夹具](../fixtures.md#默认使用业务上下文夹具) 确认：独立 SQL 核对 **7／2／3**、Wiki「有效订单」、Skill 积压晨检／履约晨报 **published**、`initialize` 指引与可见目录。
2. 独立探针会话：正式角色同时具备问数 + 四工具通道 + 对象 ACL；已知 key／URI **正文读**含当次标记指纹。
3. `05`／`06` 分身份与故障控制矩阵单独播种（不得与主角色混会话）。
4. 任一夹具／索引／授权不能确认 → 受影响 case 记 **BLOCKED**。

**夹具播种**：原真读真用组可用 `node scripts/uat/seed-context-content.mjs`；**默认组**合成表 `uat_ctx_orders_<run>`、语义发布、Wiki／Skill 与 `05`／`06` 控制须按 fixtures + 2026-11-23 kscc 跑次登记的产品 API 序（Admin Cookie；禁止写 tracked `wiki/`／`skills/`）。证据建议：`inbox/uat-ctx-content-<date>/seed-default-evidence.json`。

---

## 4. 必做用例矩阵（双宿主各一份）

来源：[cases.md §默认使用业务上下文](../cases.md#默认使用业务上下文)

| ID | 形态 | 独立 SQL／规则要点 |
|---|---|---|
| `UAT-CTX-DEFAULT-01` | 普通问数 | **7** 笔；**零** Wiki／Skill 查找与正文读 |
| `UAT-CTX-DEFAULT-02` | 自然 | Wiki 口径 + **2** 笔有效（已签收且配送） |
| `UAT-CTX-DEFAULT-02E` | 显式 | 同 `02` |
| `UAT-CTX-DEFAULT-03` | 自然 | Skill 积压晨检 → **3** 笔、阈值、转履约专员复核 |
| `UAT-CTX-DEFAULT-03E` | 显式 | 同 `03` |
| `UAT-CTX-DEFAULT-04` | 自然 | Skill + Wiki → **1.5**、优先复核 |
| `UAT-CTX-DEFAULT-04E` | 显式 | 同 `04` |
| `UAT-CTX-DEFAULT-05` | 无 Wiki 通道 | 已治理口径 **2** 笔；零 Wiki／Skill |
| `UAT-CTX-DEFAULT-06` | 组合兜底 | 四态区分；同依赖 ≤1 查找 + ≤1 正文读 |
| **PERF** | A/B 冻结对照 | `01／05` 交错；`02–04` 对 `*E` 基线 |
| **MIX** | P1-75 G2 + 12 追加会话 | 每窗 Wiki×4 + Skill×4 + 组合×4 |

判定口径：自然 FAIL + 同题显式 PASS → 登记「需提示才可用」；双宿主**全部**必做通过才可主张组 PASS。

---

## 5. 证据与跑次产物

| 产物 | 路径模板 |
|---|---|
| 宿主轨迹（脱敏） | `inbox/uat-ctx-default-<YYYY-MM-DD>/trajectories/{claude-code,cursor-agent}-<caseId>.jsonl` |
| 判定回执（B2） | `inbox/uat-ctx-default-<YYYY-MM-DD>/cda-receipts.json` → `context-default-adoption.mjs judge` |
| 跑次记录 | `runs/YYYY-MM-DD-claude-ctx-default.md` · `runs/YYYY-MM-DD-cursor-cli-ctx-default.md` |
| 原 ACL 组（若同批） | `node scripts/uat/judge-context-content.mjs` → `inbox/uat-ctx-content-<date>/` |

跑次头部必填：`gitSha`、镜像／KTX、**候选 A 封存指针**、两宿主版本与模型、runNonceFp（前 12）、**判定 NOT RUN／BLOCKED／PASS**（仅 live 完成后填写后者）。

---

## 6. 开发侧自检（开跑前可选，不代替 UAT）

```bash
# B2 判定器单测（27 项）
node --test scripts/uat/context-default-adoption.test.mjs

# 指引注入回归（B1）
npm --prefix webui test -- \
  server/__tests__/mcp-proxy-instructions.test.ts \
  server/__tests__/mcp-proxy-data-qa-instructions.test.ts
```

---

## 7. Prep 自检清单（执行者打勾）

- [ ] 已读 [suite.md §默认使用业务上下文](../suite.md#默认使用业务上下文) 与 cases 全文（含 PERF／MIX）
- [ ] 已确认 **P1-75 候选 A G1／G2 封存** — **当前：未满足，停表**
- [ ] 已规划 **Claude Code CLI + Cursor Agent CLI** 双宿主（非 kscc／kimi 替换）
- [ ] 已知 WebUI／MCP 端口、桌面凭据文件路径（未写入仓库）
- [ ] 已建证据目录 `inbox/uat-ctx-default-2026-11-30/`（可空）
- [ ] 明确：**本 Prep 完成 ≠ 098 live 已跑 ≠ INDEX PASS**

---

## 8. 改前基线指针（诊断 only）

| 跑次 | 用途 |
|---|---|
| [2026-11-23 kscc](2026-11-23-kscc-ctx-default.md) | 02／03／04 自然 FAIL、显式 PASS →「需提示才可用」 |
| [2026-11-23 kimi](2026-11-23-kimi-ctx-default.md) | 对照：自然问句主动采用（非正式必做宿主） |

正式 B 侧（P1-77 叠加）须以 **候选 A 封存构建** 为对照臂；改前 `322438a2` 不构成正式 PASS 依据。

---

## 9. 不可主张（Prep 固定 footer）

- **≠** P1-77／REQ-030-098 功能合同收口  
- **≠** `UAT-SUITE-CONTEXT-CONTENT` 默认组 **PASS**（测试台仍为 **NOT RUN**）  
- **≠** P1-75 G1／G2 封存或 096 候选 A 全绿  
- **≠** 可上线  