# REQ-0391 独立对抗评审记录（Codex CLI R1–R3）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 独立设计评审记录（不改写 Spec 现行状态，不构成开发授权） |
| 关联需求 | [REQ-0391](../backlog/entries/REQ-0391-trace-calls-auth-failure-filter-parity.md)（P1 缺陷，目标版本 `v0.46.0`，不入既有核心分母） |
| 评审对象 | [Spec](../specs/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-spec.md)（`v0.1-draft` → `v0.2-draft` → `v0.3-draft` → **`v1.0`**）· [Plan](../plans/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-plan.md) · [UAT 套件](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/suite.md) · 三台账 |
| 评审基线 | `origin/main` @ `7a042b5cb`（起草与 R1–R2 评审）；2027-01-01 实施基线同步至 `origin/main` @ `79529cdf7`（工作树 `fix/req0391-trace-calls-auth-failure-filter`） |
| 评审工具 | OpenAI Codex CLI v0.173.0（只读沙箱 `-s read-only`，模型 `gpt-6.3-astra`，reasoning `high`） |
| 日期 | 2027-01-01 |
| 当前结论 | **R1 `BLOCK` → R2 `REVISE`（0 Blocker，2 夹具 Major）→ 7/7 闭合至 `v0.3-draft` 并通过 36/36 实跑核验 → R3 因 Codex CLI 额度耗尽中断 → 2027-01-01 委托人明示终稿确权（S2｜v1.0）并授予 S3 开发授权推进至 S5**（交由 Claude Code 落地实现，Antigravity 独立 CR 与隔离 Docker `lean` + 前台 Chrome 验收，完成后 commit 发 PR 至 `main`，暂不合并） |

---

## 1. 评审轮次总览

| 轮次 | 版本 | Codex Session ID | 结论 | 发现数 | 处理状态 |
|---|---|---|---|---|---|
| **R1** | `v0.1-draft` | `01a2cd68-52d6-7802-b4c4-21f947221cd9` | `BLOCK` | 2 Blocker · 6 Major · 5 Minor · 2 Nit | 15/15 已逐项修订至 `v0.2-draft` |
| **R2** | `v0.2-draft` | `01a2cd72-695c-7e40-a9db-acba3249ea99` | `REVISE` | **0 Blocker** · 2 Major · 3 Minor · 2 Nit | 7/7 已逐项修订至 `v0.3-draft`；Codex R2 反事实运行及本地 36/36 实跑均证夹具完全闭合 |
| **R3** | `v0.3-draft` | `01a2cd79-12e8-7d23-8f6b-be2befad307c` | **未完成（额度耗尽）** | — | Codex CLI 报错：`You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Jan 6th, 2027 9:38 AM.`；按治理红线不自签 S2，保持 `S1` 待委托人裁定 |

---

## 2. R1 发现与闭合明细（15/15 已在 `v0.2-draft` 闭合，R2 核验确认）

| 编号 | 级别 | R1 核心问题 | 修订与闭合落点 | R2 复核 |
|---|---|---|---|---|
| B-01 | Blocker | 旧 `CALL_SCOPED_ACCESS_GRADES` 遗漏 `browse`/`prepare`/`ask`/`control`/`unclassified` 5 个现行 `AccessGrade` | Spec D1/D2 引入 `import type { AccessGrade }` + `Record<AccessGrade, true>` 编译期穷尽 7 等级；区分旧路径废弃 3 值与 Trace 精确匹配；`connect` 正控配 `includeProtocol=true` | 设计已闭合；夹具工具名转入 R2-M01 |
| B-02 | Blocker | SC-03 中 `sqlSent=true`/`sqlExec=succeeded` 与 `accessClass` 枚举不符，必返 400 | 修正为真实枚举（`sqlSent=yes`、`sqlExec=ok`、`accessClass` 4 值），补非法/错大小写/带空白枚举 400 负控；Plan T0 明示 HTTP 200 泄漏才算红灯 | 已闭合 |
| M-01 | Major | 共享函数会令旧路径误受 Trace 专属参数影响（含 `includeSummary=1`） | 显式新增 `mode: "legacy" \| "trace"`，旧路径忽略 Trace 专属 6 维度，SC-02 ④ 加回归用例 | 已闭合（Summary 请求细化转入 R2-m01） |
| M-02 | Major | 空白、大小写与非法值未完全对齐双路径 SQL | D2 新增「实际生效条件／双路径差异／本条是否改变调用 SQL」三列对照表，精确区分 `turnId`/`eventId`/`callSource`/`accessGrade` | 已闭合 |
| M-03 | Major | 续页缺少回传冻结 `traceRead.filters` 说明；双源独立分页边界过度承诺 | 明确续页复制首屏 `traceRead.filters` + 原 `readToken`，补篡改旧 token 400 负控与显式开启/流式续页，收窄默认时间线承诺为保留既有独立分页语义 | 已闭合 |
| M-04 | Major | 多项验收存在空结果假通过，缺确定性样本表与 `deliveryState=delivered` 账本夹具 | 夹具建立确定性样本清单与非空精确 ID 断言，`tool=%20%20` 独立零结果用例，覆盖 `deliveryState=unknown` 与真实 `security.db` `delivered` | 样本细节转入 R2-M01 / R2-M02 / R2-m03 |
| M-05 | Major | SC-06 前端可能因回退旧路径假通过，且缺改前／改后对照与 `slowOnly` 约束 | SC-06 固定干净状态＋关闭 `slowOnly`，强制 Network 核验 `traceSchema=1`（无 `includeAuthFailures`）与响应 `traceRead`，增空态与改前／改后分列计时 | 已闭合 |
| M-06 | Major | 误称 `/export-pack-v2` 含 `auth_failure_log.csv` | D4/SC-02 明确仅 v1 `/export-pack` 产出 `auth_failure_log.csv`，v2 维持原文件集合 | 已闭合 |
| m-01 | Minor | 遗漏 `countAuthFailures`/`queryAuthFailures` 公开签名扩展与边界用例 | 共享 `AuthFailureWhereFilter` 同步扩展三函数签名，补齐前缀边界单测与 `idx_afl_ts` 说明 | 已闭合 |
| m-02 | Minor | 零 SQL 承诺未排除首屏水位 `MAX(id)`；Worker 静态隔离测试未扫新模块 | 限定为跳过合并阶段 `COUNT`/`SELECT` 保留水位 `MAX(id)`；扩展静态扫描至 `audit-auth-failure-filter.ts` | SQL 跳过取证细化转入 R2-m02 |
| m-03 | Minor | 夹具 Compose 命令缺 `docker-compose.customer-stability.yml` 无法兑现 `2C/4Gi` | `fixtures.md` 启停均叠加 `-f deploy/compose/docker-compose.customer-stability.yml` | 已闭合 |
| m-04 | Minor | `AR-06` 与 `治理面 §3–§5` 引用不够精确，P2 子面需拆分 | `架构对齐` 校准为 `AR-02 · AR-05 · AR-06 · AUTH-10`，P2 明确 `P2·权限授权面 ↑／P2·语义口径面 ＝` | 已闭合 |
| m-05 | Minor | `auth_failure_log` 亦含 404/405/403，`token_missing` 应为 `missing_bearer`，来源表述过强 | 明确覆盖独立 `auth_failure`（401 及 `origin_not_allowed` 等入口拒绝），修正 `missing_bearer`，来源改标源码核实的既有合同回归 | 已闭合 |
| N-01 | Nit | 部分源码行号与愿景引文偏差 | 校准 `Audit.tsx:2738`、`core:1531/1554/1564` 与愿景转述 | 剩余 3 处行号转入 R2-N01 |
| N-02 | Nit | 跑次路径与 `v0.46.0` 列车容量说明 | 统一路径为 `runs/YYYY-MM-DD-<agent>-<short>.md`，需求池登记 `v0.46.0` 6→7 项容量黄灯提醒 | 已闭合 |

---

## 3. R2 发现与闭合明细（7/7 已在 `v0.3-draft` 闭合）

| 编号 | 级别 | R2 核心问题 | `v0.3-draft` 闭合内容与实证 |
|---|---|---|---|
| R2-M01 | Major | 夹具 `C8`（`lucy_begin_inquiry`）与 `C9`（`gov_role_list`）非真实注册名，命中 `unclassified` 而非 `ask`/`control` | `fixtures.md` / `cases.md` 将 `C8` 替换为真实注册名 `data_session_begin`（`ask`）、`C9` 替换为 `gov_role_read`（`control`）；经真实 `accessGrade()` 与 `loadCallRows()` 验证 7 等级均精确命中唯一非空预期集合 |
| R2-M02 | Major | 唯一 `probe` 样本 `C5`（`initialize`）为协议行，单独筛 `accessClass=probe` 返回空集 | 保留 `C5` 专用于 `accessGrade=connect&includeProtocol=true`，将非协议业务行 `C6`（`data_catalog_list`）设为 `call_access_class="probe"`；经真实 `loadCallRows()` 验证单独 `accessClass=probe` 精确返回 `[C6]` |
| R2-m01 | Minor | 旧路径 `includeSummary=1` 兼容未固化为明确请求 | Spec SC-02 ④、Plan T3 与 `cases.md` `UAT-391-02` 明确固化 `GET /api/admin/audit?includeSummary=1&questionState=reported` 及叠加 `tool=lucy_query` 对照 |
| R2-m02 | Minor | SC-05 缺少区分「跳过 SQL」与「执行后清空」的取证方法 | Spec SC-05、Plan T3 与 `cases.md` `UAT-391-05` 明确增加 SQL 执行计数断言（spy `database.prepare`：调用筛选下保留 `MAX(id)`、`COUNT(*)` 与分页 `SELECT` 均 0 次；默认时间线正控均执行） |
| R2-m03 | Minor | `user=u-alpha` 与 SC-04③ 预期表述有歧义，夹具缺完整默认列值与预期表 | `fixtures.md` 固定 `C1`–`C10` 与 `AF1`–`AF4` 完整时间戳、默认列值（含 `client_ip`）与完整预期对照表；Spec/cases 明确 `user=u-alpha`→`[AF1]`、`clientIp=10.0.0.1`→`[C1,C2,C3]`+`[AF1,AF4]`、SC-04③ 同时返回 `[C1,C2,C3]` 与鉴权失败子集 `[AF1]` |
| R2-N01 | Nit | Spec 3 处行号偏差（`audit.ts:351/353/4834`） | 已校准为 `audit.ts:350`、`audit.ts:352`、`audit.ts:4824` |
| R2-N02 | Nit | Plan T0 未区分预期红灯与旧路径既有通过对照 | Plan T0 明确分层：① 预期红灯（Trace 缺省泄漏、旧路径遗漏 5 等级、双路径跨令牌泄漏）② 持续通过回归对照（旧路径 `tool`/`query`/`connect` 与默认时间线） |

---

## 4. `v0.3-draft` 实证核验结果（只读，零产品代码改动）

1. **夹具查询核验（内存 SQLite × 仓库真实 `loadCallRows` / `loadAuthFailures` / `accessGrade`）**：
   - `C1`–`C10` 全部 7 个 `AccessGrade` 映射 100% 匹配文档声明（`C8:data_session_begin → ask`、`C9:gov_role_read → control`、`C10:custom_unknown_tool_391 → unclassified` 等）。
   - 33 组调用筛选（含独立 `accessClass=probe → [C6]`、7 等级、`tool=%20%20 → []`）＋ 3 组 `auth_failure_log` 筛选（默认/`user=u-alpha`/`clientIp=10.0.0.1`）共 **36/36 全匹配（0 失败）**。
2. **仓库门禁核验**：
   - `node scripts/lint-spec-docs.mjs --file <spec>`：PASS
   - `node scripts/lint-spec-docs.mjs --file <plan>`：PASS
   - `npm run lint:spec-suite`（`lint:spec`、`lint:spec-docs`、`lint:terminology`、`lint:ia-boundary`、`lint:status-vocab`、`lint:status-funnel`、`lint:inventory-stage`、`lint:uat-verdict`、`lint:e2e-ledger`、`lint:uat-anti-greenwash`）：PASS（0 strict 违规、0 e2e-ledger 违规）
   - `npm run lint:future-version-merge-gate`：PASS（`no target version above 0.46`）

---

## 5. 委托人终稿确权（S2）与 S3→S5 推进授权（2027-01-01）

2027-01-01，基于 Codex CLI R2 `0 Blocker`、7/7 意见闭合并经仓库真实 `loadCallRows`／`loadAuthFailures`／`accessGrade` 36/36 实证通过的客观事实（以及 R3 因 Codex CLI 账号额度耗尽无法执行的如实披露），委托人下达明示裁定：

- **S2 终稿确权**：批准 `REQ-0391` Spec 套件定稿为 **`v1.0`**；
- **S3 开发授权与协作边界**：批准制定多 Agent 推进计划并直接推进至 **S5**（由 **Claude Code** 在隔离分支 `fix/req0391-trace-calls-auth-failure-filter` 执行 T0–T3 编码与单测落地，**Antigravity** 负责独立 Code Review、隔离 Docker `lean` `2C/4Gi` + 真实前台 Chrome `1920×1080` UAT 验收与 S5 功能合同收口）；
- **提交与合并红线**：验收收口完成后执行 commit 并向 `main` 发起 PR，**暂不合并 `main`**；本条功能合同收口不表示可上线。
