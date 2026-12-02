# Wave3-098 — UAT-CTX-DEFAULT／PERF／MIX 裁定

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 席位 | **CTX wave3-098**（Cursor） |
| 套件／组 | [`UAT-SUITE-CONTEXT-CONTENT`](../suite.md) — 默认使用业务上下文（P1-77／REQ-030-098） |
| 合同 | SC-01–SC-08 · [Spec](../../../../specs/lucy-20261123-default-business-context-adoption-spec.md) v1.1 · [C／D 授权 D5](../../../../reviews/2026-11-29-c-d-scale-uat-authorization.md) |
| **Prep** | [2026-11-30-cursor-ctx-default-prep.md](2026-11-30-cursor-ctx-default-prep.md) |
| **096 候选 A 指针** | [G1-02 PASS](../../interactive-read-resilience/runs/2026-11-30-cursor-wave2-g1-02-pass.md)（`inbox/uat-096-wave2-g1-2026-11-30/`）；[G1 进度](../../interactive-read-resilience/runs/2026-11-30-cursor-wave2-g1-progress.md) — **≠ G1／G2 封存** |
| 环境 | 本仓 `compose-lucy-1`（**非 lean**）；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp`；**2C／2Gi**；`target-3m` |
| `gitSha` | `2c51b0dd1ca66941f47ebc751bc56efa3e536001`（dirty） |
| 宿主探针 | `claude` 2.1.332（oauth）；`agent` 2026.11.05-86047df |
| **总判定** | **BLOCKED**（上游未封存；正式臂未开跑） |

---

## 与 096 候选 A 的关系（MIX／PERF 分母）

| 链路 | 状态 | 说明 |
|---|---|---|
| P1-75 候选 A | **未封存** | 仅 **G1-02 暖态微基准 PASS**；G1-01／03–06／08、**G2 同窗运维**均未具名 PASS |
| PERF A 侧冻基线 | **BLOCKED** | 须完整 G1／G2 封存构建 + A 侧 `02E`／`03E`／`04E` 样本 |
| MIX 50 路 + 三窗 | **BLOCKED** | 须 [UAT-READ-RES-07](../../interactive-read-resilience/cases.md#uat-read-res-07--多角色问数与同账号并发维护必做同窗运维场景) **G2 PASS**；本席**未**复压 IRR 栈（遵守「不抢高压窗」） |
| DEFAULT 核心（01–06） | **BLOCKED** | [D5](../../../../reviews/2026-11-29-c-d-scale-uat-authorization.md)：无 G1／G2 封存回执不得开正式 `UAT-CTX-DEFAULT-*`；**未**用 lean demo 冒充 MIX／PERF |

**独立 ctx 口径**：沿用 scale 档 demo 栈 + 当次 `target-3m` 规模水位（与 096 G1-02 同资源档），与 IRR 压力跑次**未同窗**、未争用 G1 复测窗口。

---

## 子项判定

| 子项 | 判定 | 要点 |
|---|---|---|
| B2 判定器单测 | **PASS** | `node --test scripts/uat/context-default-adoption.test.mjs` → 0 fail |
| **UAT-CTX-DEFAULT-R0**（规模／资源） | **PASS** | `uat:scale-baseline:check:target-3m` 全项 PASS；2C／2Gi 手核一致 |
| **UAT-CTX-DEFAULT-R0**（夹具／播种／双宿主 live） | **NOT RUN** | 默认组 `seed-default`／探针会话／01–06 未执行（候上游封存） |
| **UAT-CTX-DEFAULT-01–06**（双宿主） | **BLOCKED** | 上游 + 授权 D5 |
| **UAT-CTX-DEFAULT-PERF** | **BLOCKED** | 缺 A 侧封存与冻基线 |
| **UAT-CTX-DEFAULT-MIX** | **BLOCKED** | 缺 P1-75 G2 分母；不与 096-uat 叠同窗 |
| REQ-030-098 阶段 | **维持 S3** | SC-01–08 未过 live／PERF／MIX；**≠ S5** |

---

## 证据路径

| 产物 | 路径 |
|---|---|
| R0 health | `inbox/uat-ctx-default-2026-11-30/health.json` |
| R0 scale（target-3m） | 当次终端 `npm run uat:scale-baseline:check:target-3m` → **PASS**（未单独落盘 log；可复跑） |
| 096 G1-02 | `inbox/uat-096-wave2-g1-2026-11-30/g1-02-warm-summary.json` |
| Prep | [2026-11-30-cursor-ctx-default-prep.md](2026-11-30-cursor-ctx-default-prep.md) |
| 判定回执（live） | *未生成* — 无 `cda-receipts.json` |
| 宿主轨迹 | *未生成* — `inbox/uat-ctx-default-2026-11-30/trajectories/` 未写入 |

---

## 解除阻塞所需（执行序）

1. **096-uat** 完成 G1 余项 + **G2** 封存 → 封存跑次路径 + 判定 JSON（候选 A 指针）。
2. 本席在**非 IRR 压力窗**开跑：`UAT-CTX-DEFAULT-R0` 全门禁 → 双宿主 01–06 → PERF（A/B）→ MIX（钉选 096 G2 跑次为分母父本）。
3. `context-default-adoption.mjs judge` + 两条 `runs/*-ctx-default.md` → 测试台 INDEX；**全 SC 绿** 后再动 backlog／Spec **S5**（本席未改 backlog）。

---

## 不可主张

- ≠ REQ-030-098 功能合同收口／UAT PASS／可上线  
- ≠ `UAT-SUITE-CONTEXT-CONTENT` 默认组 PASS  
- ≠ P1-75 候选 A 封存或 096 G1／G2 全绿  
- ≠ 改前 kscc／kimi 跑次之正式复验