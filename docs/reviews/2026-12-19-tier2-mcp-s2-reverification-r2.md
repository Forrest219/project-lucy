# 阶梯 2 MCP 套件 S2 对抗性复审记录（Round 2：REQ-0252／REQ-0200／REQ-0205）

- **复审日期**：2026-12-19
- **复审对象**：`v0.44.0` 阶梯 2 MCP 三件套（当前均为 `S1` / UAT `NOT RUN`）
  - `REQ-0252`：Spec `v0.6-draft` + Plan `v0.6-draft` + `UAT-SUITE-MCP-TOOL-REGISTRY`
  - `REQ-0200`：Spec `v0.5-draft` + Plan `v0.5-draft` + `UAT-SUITE-MCP-TOOL-AUTH-GUARD-ORDER`
  - `REQ-0205`：Spec `v0.5-draft` + Plan `v0.5-draft` + `UAT-SUITE-MCP-CONTRACT-PROFILE-VALIDATION`
- **上一轮评审**：`docs/reviews/2026-12-19-tier2-mcp-s2-adversarial-review.md`（Round 1：`CONDITIONAL BLOCK`，3 P0 / 5 P1 / 3 P2）
- **代码与文档基线**：分支 `docs/v044-t1-t2-spec-hardening` @ `5a8ee8f8` + 本轮文档修订（未修改运行时源码，未触碰 `REQ-0212`／`REQ-0286` 与 `VERSION`）
- **本轮结论**：**READY FOR S2 CONFIRMATION（0 P0 / 0 P1 / 0 P2；静态门禁全绿；维持 `S1`／UAT `NOT RUN`，待委托人最终批准升级 `S2`）**

> **治理边界声明**：本轮仅修复阶梯 2 Spec／Plan／UAT 套件文档并执行只读静态门禁与源码对照复核；未自行晋级至 `S2`，未修改任何运行时代码、台账阶段或 `VERSION`（`0.43.0`）。

---

## 1. Round 1 问题逐项闭环核验（11/11 已关闭）

### 1.1 P0 阻塞项（3/3 CLOSED）

| 编号 | 原问题 | 闭环验证结果 | 落地位置 |
|---|---|---|---|
| **P0-1** | `REQ-0252` 工具数量（23 vs 24）与 `REQ-0264`／`0175` 版本引用滞后 | **CLOSED**：统一冻结为「基线 23 默认 + 1 条件 `data_session_begin` = 24 规范条目」，更新 `REQ-0264`（`v0.44.0` S2 v1.0）／`REQ-0175`（`v0.44.0` S0）现状，并同步至 Plan 与 `REQ-0205` | `REQ-0252` Spec §1／§2.2、Plan Step A1；`REQ-0205` Spec 闭口层级、Plan P1 |
| **P0-2** | `REQ-0205` 混淆 `observability.ts` 的 `target` 字段与 MCP `serverInfo.name` | **CLOSED**：对照 `observability.ts:201,236` 显式拆分两字段：MCP `serverInfo.name`（新版 `serverInfoName` 断言 `"semantic-mcp-gateway"`）vs 历史 R1 报告 `target === "lucy-mcp-proxy"`，并同步 UAT `suite.md` | `REQ-0205` Spec §1／§4.5／SC-08、Plan P3、`mcp-contract-profile-validation/suite.md` |
| **P0-3** | `REQ-0252` 未冻结 `X-MCP-Tool-Profile` 逐请求校验、会话中途换头与 400 信封 | **CLOSED**：冻结逐请求校验（非法值 HTTP `400 INVALID_TOOL_PROFILE_HEADER` 及 JSON 信封示例）、`initialize` 固化绑定、会话中途换头 HTTP `400 TOOL_PROFILE_MISMATCH` fail-closed，并同步伪代码与 UAT | `REQ-0252` Spec §3.1／核心流程伪代码、Plan Step B、`mcp-tool-registry-and-compatibility/suite.md` |

### 1.2 P1 必改项（5/5 CLOSED）

| 编号 | 原问题 | 闭环验证结果 | 落地位置 |
|---|---|---|---|
| **P1-1** | 聚合只读探针缺少空已授集／权威不可读 fail-closed 护栏 | **CLOSED**：在 `REQ-0200` D2／伪代码／SC-06、`REQ-0252` 伪代码及两套 Plan／UAT 中明确：策略不可读报原可重试权威错误，已授集为空报 `ops_not_granted`，绝不返回空体加 `ungranted_omitted` | `REQ-0200` Spec D2／伪代码／SC-06、Plan A2、`mcp-tool-auth-guard-order/suite.md`；`REQ-0252` Spec 伪代码 |
| **P1-2** | `mcp-proxy.ts` 遗漏 `localInitializePayload`、上游 `clientInfo.name` 与 6 处 `lucy_proxy` | **CLOSED**：在 `REQ-0252` §3.3 与 Plan Step B 逐项列出全部写死点（含 `drain_abort` 与 `LUCY_SELF_NAMES`） | `REQ-0252` Spec §3.3、Plan Step B |
| **P1-3** | `codename-freeze-baseline.json` 与 `lint-codename-freeze.mjs` 逐组单调缩减冲突 | **CLOSED**：经逐行核验 `scripts/gates/lint-codename-freeze.mjs:279-302`，在 `REQ-0205` §4.5／SC-08 与两份 Plan 中冻结：由 `REQ-0252` Step B 同步更新 `lint-codename-freeze.mjs`（含单测），扫描源切至 `ToolRegistry`，`listedTools` 单调清零（27 → 0），存量 `lucy_*` 仅向降级方向迁入 `callOnlyAliases` 且总并集严格单调非增 | `REQ-0205` Spec §4.5／SC-08、Plan P3；`REQ-0252` Plan Step B、`mcp-contract-profile-validation/suite.md` |
| **P1-4** | `REQ-0205` D1 未明确 `r1-frozen-v1` 的 `serverInfo.name` 期望值 | **CLOSED**：明确 `v0.44.0` 运行态下 `r1-frozen-v1` 与 `current-v*` 均断言 `"semantic-mcp-gateway"`，仅旧版本历史证据 reader 保留 `"lucy-mcp-proxy"` | `REQ-0205` Spec D1／§4.5、Plan P1 |
| **P1-5** | `admin/mcp-tools.ts` 32 项静态数组替换与 `REQ-0264` 共享边界 | **CLOSED**：在 `REQ-0252` Plan Step A1 明确完全替换原 32 项静态数组，与 `REQ-0264`（S2 v1.0）共享单一 `ToolRegistry` | `REQ-0252` Plan Step A1 |

### 1.3 P2 建议项（3/3 CLOSED）

- **P2-1**：三份 Spec 闭口层级均已显式互引 `v0.44.0-scope.md` 三波串行合入顺序（第一波 `REQ-0200` + `REQ-0205` → 第二波 `REQ-0252` Step A → 第三波 `REQ-0252` Step B）。
- **P2-2**：`REQ-0252` §4.1 已将控制键别名冲突 `reason_param` 泛化为 `invalid_arguments:<tool>:<canonical_param>_conflict`。
- **P2-3**：`REQ-0252` §3.1 已补齐 `INVALID_TOOL_PROFILE_HEADER` 400 的最小 JSON 响应示例，且顺手修复了 `REQ-0252` Plan 完成定义里的旧版本笔误。

---

## 2. 自动化门禁复检结果

| 门禁项 | 结果 |
|---|---|
| `node scripts/lint-spec-docs.mjs --file <6 份修订后的 Spec/Plan>` | **PASS（6/6，0 errors）** |
| `npm run lint:spec-suite` | **PASS**（930 files scanned；阶梯 2 三套无告警） |
| `npm run lint:e2e-ledger` | **PASS** |
| `npm run lint:uat-verdict` | **PASS** |
| `npm run lint:inventory-stage` | **PASS** |
| `npm run lint:terminology` | **PASS** |
| `npm run lint:codename-freeze` | **PASS** |
| `npm run lint:version` | **PASS**（`VERSION` 保持 `0.43.0`） |
| `git diff --check` | **PASS** |

---

## 3. 复审裁决与 S2 确权建议

- **残余问题**：**0 P0 / 0 P1 / 0 P2**。
- **复审裁决**：**READY FOR S2 CONFIRMATION**。`REQ-0252`（`v0.6-draft`）、`REQ-0200`（`v0.5-draft`）、`REQ-0205`（`v0.5-draft`）及其配对 Plan／UAT 套件已具备正式终稿确权（`S2`）条件。
- **待委托人决策**：确认是否批准将阶梯 2 三份套件正式定稿升级至 **`S2`（`v1.0`）** 并同步更新 `docs/releases/v0.44.0-scope.md` 及台账索引（注：升级 `S2` 仍不构成运行代码开发或 UAT 执行授权）。
