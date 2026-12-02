# Wave 2.4 — P096／wave2-g2-mix（G2 → 09-C…F → 10 推进与阻塞登记）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 席位 | P096／wave2-g2-mix |
| 环境 | `compose-lucy-1` healthy；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881`；**2C／2Gi**（无 `UAT_T3M_RELAX_RESOURCE`）；`target-3m` check **PASS** |
| 候选 | `gitSha≈2c51b0dd`／`lucyVersion=0.35.0`／dirty |
| 证据 | `inbox/uat-096-wave2-g2-mix-2026-11-30/blocker-inventory.json` · `prep-check.log` |

## 本席结论（ executive ）

| 范围 | 判定 |
|---|---|
| **继承 PASS** | R0、[G1-02](2026-11-30-cursor-wave2-g1-02-pass.md)、[09-A](2026-11-30-cursor-wave2-09a.md)、[09-B](2026-11-30-cursor-wave2-09b.md) |
| **G2／UAT-READ-RES-07** | **BLOCKED**（无正式 live 跑器＋缺 `lucy_admin` 全旅程封存） |
| **09-C／D／E／F** | **NOT RUN**（09-C **BLOCKED**；D–F 依赖或未实现） |
| **UAT-READ-RES-10** | **NOT RUN** |
| **REQ-030-096 → S5** | **否** — 见下 SC 缺口；剩余缺口草案 [`docs/reviews/2026-11-30-p096-remaining-gap-closure-draft.md`](../../../../reviews/2026-11-30-p096-remaining-gap-closure-draft.md) |
| **可上线** | **不可主张** |

## 前置核验（本席执行）

| 项 | 结果 |
|---|---|
| `env -u UAT_T3M_RELAX_RESOURCE npm run uat:scale-baseline:check:target-3m` | **PASS**（3229 启用表／560 Agent／2C／2Gi 等全绿） |
| `/api/health` | `ok`，`ktxRuntime.ready` |
| `node scripts/uat/interactive-read-resilience.mjs calibrate` | **21/21 PASS** |
| `node --test scripts/uat/interactive-read-resilience.test.mjs` | **36/36 PASS** |
| `vitest run mcp-proxy-instructions.test.ts` | **31/31 PASS**（含指引合流／上游 admit gap 单测） |

## G2／SC-07（UAT-READ-RES-07）

**判定：BLOCKED** — 未启动同窗 50 路握手＋问数＋ WebUI 保存重叠。

| 阻塞因子 | 说明 |
|---|---|
| 跑器缺失 | `scripts/uat/` 无 G2 live driver；历史压力逻辑在已缺失的 `inbox/p175-pressure-f5e4b14d/`，仅正文见 [f5e4b14d 跑次](2026-11-24-codex-f5e4b14d-pressure.md) |
| 分母 | 每窗 120s×3 轮；50 Agent 同步 `initialize`／`lucy_query`；A／B 真 UI 保存＋C 名册读；须证明写入与查询在途重叠 |
| 身份 | 须正式 `lucy_admin`＋两受限角色独立 MCP 与 SQL 核对；本波 [G1-02](2026-11-30-cursor-wave2-g1-02-pass.md) 暖态为 `demo_agent` bearer，**不等于** SC-02 全矩阵封存 |
| 浏览器 | 三独立 WebUI 会话（A／B／C）同窗 — 本席未实跑 |

## 09-C — 混压（SC-09／X6）

**判定：BLOCKED** — 未占用 15 分钟 T2 窗。

| 阻塞因子 | 说明 |
|---|---|
| 跑器缺失 | `inbox/uat-096-wave2-09a-2026-11-30/run-09a.mjs` 仅 09-A／09-B；无 `run-09c.mjs`／`npm` 入口 |
| 口径 | cases：500 Agent、握手／取消、每 5s 问数、全矩阵前台＋API 5s 采样、15 min；A 类＋登记表外 503＝`0/N` |
| 宿主隔离 | 09-C／F 须 Chrome 与压测宿主隔离或争用账本 — 未准备 |
| 窗权 | 计划要求独占 `irr-g2-09c` 高压窗；本席避让并发 `demo:upgrade`，栈 healthy 但未开压 |

## 09-D — 停压恢复

**判定：NOT RUN** — 硬性依赖同事项 09-C 同 PID 停压后 ≥10 min 观察。

## 09-E — 写后首读

**判定：NOT RUN** — 无矩阵写后首读 Playwright 跑器；每可写对象 ≥5 次保存＋首读未执行。

## 09-F — 对照臂

**判定：BLOCKED until rerun** — 指针 [09f-prechange-arm-rerun.md](../09f-prechange-arm-rerun.md)：改前 `f5e4b14d` inbox 账本缺失，**不能**用历史 Markdown 代替改前臂分母；关闭降级臂／开启臂未跑。

## UAT-READ-RES-10（SC-10）

**判定：NOT RUN** — cases 要求**独立 Docker 卷**安全注入（10-A–J）；默认 `lucy-demo-data` 不适用；`scripts/uat/` 无 SC-10 harness。

## SC-01–10 与 S5 缺口（功能合同，非 UAT PASS）

| SC | 本候选 wave2 证据状态 | S5 口径 |
|---|---|---|
| SC-01 | R0 PASS；G1-01 取证校准 **未跑** | 缺 |
| SC-02 | G1-02 暖态 **PASS**（`demo_agent`）；完整旅程／变更窗 **`lucy_admin` 未封存** | 缺 |
| SC-03–06 | G1 **未封存** | 缺 |
| SC-07 | G2 **BLOCKED** | 缺 |
| SC-08 | 08 v1.4 多页 **未跑** | 缺 |
| SC-09 | 09-A／B **PASS**；09-C…F **未跑** | 缺 |
| SC-10 | **NOT RUN** | 缺 |
| X6 | 混压 UAT **未做** | 缺 |

**不得**撰写 `docs/reviews/2026-11-30-p175-s5-closure-record.md`；**不得**将 Spec／backlog 096 提至 S5。

## 近似脚本盘点（P096 检索；≠ 正式分母）

| 缺口 | 最近似资产 | 差距 |
|---|---|---|
| G2／SC-07 | `scripts/uat/interactive-read-resilience.mjs`（`calibrate`／`judge` only）；单测合成 50 同步点 | 无 live driver、无三 WebUI 会话、无 `irr-receipts` 生产 |
| G2 应急 | [`emergency-smoke.md`](../emergency-smoke.md) S4；[`2026-11-24-cursor-emergency-smoke.md`](2026-11-24-cursor-emergency-smoke.md) | Non-claim：≠ UAT-READ-RES-07 |
| 09-C | 历史 [`2026-11-24-codex-f5e4b14d-pressure.md`](2026-11-24-codex-f5e4b14d-pressure.md)；`inbox/p175-pressure-f5e4b14d/` **缺失** | 无 `run-09c.mjs`；09-A 跑器仅在 inbox |
| 混压参考 | `integration-mcp-capacity-run.mjs --profile high-pressure`；`scripts/e2e/run-mcp-inquiry-performance.mjs` | 异套件合同 |
| SC-10 | — | 无 `scripts/uat` harness；须隔离卷 |

完整表见 [`2026-11-30-p096-remaining-gap-closure-draft.md`](../../../../reviews/2026-11-30-p096-remaining-gap-closure-draft.md) §近似脚本盘点。

## P096 复验（本席追加）

| 项 | 结果 |
|---|---|
| `compose-lucy-1` | healthy |
| `uat:scale-baseline:check:target-3m`（无 RELAX） | **PASS** |
| `interactive-read-resilience.mjs calibrate` | **21/21** |
| `interactive-read-resilience.test.mjs` | **36/36** |
| 正式 G2／09-C…F／10 | **未开跑**（跑器缺失） |

## 建议下一席 unblock（本席未做）

1. 落地 `run-09c.mjs`（或恢复 `p175-pressure` 驱动）＋宿主隔离 ledger → 09-C → 09-D。
2. 扩展现有 09 跑器或新 harness：09-E 写后首读；09-F 三臂（含改前镜像重建）。
3. G2 live driver（可复用 `interactive-read-resilience.mjs` judge + receipts）＋mint 正式 `lucy_admin` token 与 Source 冻结表。
4. 独立 compose 卷跑 SC-10。

## 不可主张

- ≠ G1／G2 正式封存；≠ SC-09／X6 全绿；≠ 功能合同收口（S5）；≠ UAT INDEX PASS；≠ 可上线