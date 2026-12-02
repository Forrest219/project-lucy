# Cases — UAT-SUITE-QUERY-BIND-BLAST

> 合同回链：Spec [`lucy-20261128-semantic-query-bind-guard-spec.md`](../../../../specs/lucy-20261128-semantic-query-bind-guard-spec.md) SC-01–SC-19。
> 顺序：`UAT-R0` → `UAT-QB-07`／`08`／`09`（Wave 1）→ `UAT-QB-01`…`06`（Wave 2）。
> **禁止**：用单测／CR 冒充本套件 PASS；假绿＝只验 warning 不验兄弟表成交；串行冒充并发。

| ID | 标题 | 层级 | 合同 | 期望摘要 |
|---|---|---|---|---|
| UAT-R0 | 环境门禁 | 脚本 | — | demo healthy；MCP／API 可达；记录 gitSha |
| UAT-QB-01 | 加表不加语义 | MCP | SC-07 | 旧表 query 全过；新表不可见或不可查 |
| UAT-QB-02 | 加列不更新 Manifest | MCP | SC-08 | 旧 measure 问询成功 |
| UAT-QB-03 | 删物理表 | MCP＋API | SC-09／03 | 坏表明确不可查；≥3 好表成功；validate 必出 TABLE_MISSING |
| UAT-QB-04 | 删物理列（仍被引用） | MCP | SC-10／04 | 引用失败＋提醒；兄弟表成功 |
| UAT-QB-05 | join 依赖已删表 | MCP | SC-11 | 仅该查询失败；无 join 兄弟成功 |
| UAT-QB-06 | 并发压测 | MCP | SC-14 | 在飞≥4 **且** ≥30s **且** 成交≥40；好表失败率＝0 |
| UAT-QB-07 | WebUI 确认面 | 浏览器 | SC-12 | `/publish/workbench` 分区＋勾选；计时分列 |
| UAT-QB-08 | 确认链 API 全真 | API | SC-05／06／16 | validate warning→publish 409→确认成交→审计；PUT／import 旁路同确认 |
| UAT-QB-09 | batch 摘要可见风险 | API | SC-19 | 计划摘要含 queryBindRisks；batch publish 不因 query-bind 单独 409 |

---

## UAT-R0 — 环境门禁

### 步骤

1. `curl -sS http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT:-55176}/api/health` → 记录 `gitSha`／版本。
2. MCP `:57881`（或映射端口）`initialize`＋`lucy_catalog` 可见 demo 源。
3. 确认 fixtures 好表集合可读。

### 期望

健康、MCP 可达；否则整套 BLOCKED（环境），不得记产品 FAIL。

---

## UAT-QB-01 — 加表不加语义（SC-07）

### 前置

fixtures「加表」臂：库内新建物理表，**不**写 Manifest／不启用。

### 步骤

1. 对 ≥3 张既有好表各发一次真实 `lucy_query`（既有 measure）。
2. catalog／query 尝试新表名（若协议允许）。

### 期望

1. 好表全部成功。
2. 新表不可见或查询失败（允许）；**不得**导致好表失败。

### 还原

删除新建物理表。

---

## UAT-QB-02 — 加列（SC-08）

### 前置

fixtures「加列」臂：在一张好表上 `ALTER` 增加未进 Manifest 的列。

### 步骤

对该表既有 measure／维度发 `lucy_query`。

### 期望

问询成功；数值口径与加列前一致（或文档允许的等价）。

### 还原

删除新增列或回滚表结构。

---

## UAT-QB-03 — 删物理表（SC-09）

### 前置

fixtures「坏表」：选一已启用语义源，**备份后**物理 DROP（或改名移走）；语义 YAML 保留。

### 步骤

1. 对坏表 `lucy_query`／`lucy_read_source`。
2. 对 ≥3 好表各 `lucy_query`。
3. validate 坏表 → **必须**出现 `QUERY_BIND_TABLE_MISSING` warning（Wave 2 强制，不得跳过）。

### 期望

1. 坏表：失败且文案可归因「无法查询／表不可用」（不得静默空成功冒充有数）。
2. 好表：全部成功。
3. **禁止**整连接／整 Schema 一律拒查。

### 还原

恢复物理表＋必要时 reindex。

---

## UAT-QB-04 — 删字段（SC-10）

### 前置

坏列：物理删除（或改名）一列，且 overlay／Manifest 仍有 measure／grain 引用它；同 Schema 另有未引用该列的好表。

### 步骤

1. 引用坏列的 `lucy_query`。
2. ≥3 好表 `lucy_query`。
3. 若同表存在未引用该列的合法查询路径，加测一条。

### 期望

1. 坏引用：失败＋字段／对象不可用提醒。
2. 好表成功；未引用路径（若有）成功。

### 还原

恢复列定义。

---

## UAT-QB-05 — join 依赖已删表（SC-11）

### 前置

好表 A 的 formal join 指向已删／不可用表 B；另有无该 join 的好表 C。

### 步骤

1. 需要 A⋈B 的查询（或强制走 join 的 query）。
2. 对 C（及不依赖 B 的查询）`lucy_query`。

### 期望

1. 仅依赖 B 的查询失败并披露依赖失效。
2. C 成功；不得把 A 标成「全局不可用」导致无关查询全挂（OQ-5）。

---

## UAT-QB-06 — 并发压测（SC-14）

### 前置

坏表（或坏列）夹具仍在；≥3 好表；MCP Token 可用。

### 步骤

1. 维持峰值 in-flight ≥4（多 session 或同 token 多 flight；跑次记录测量方式），对好表循环 `lucy_query`，**同时**持续 ≥30s **且** 合计好表成交 ≥40。
2. 并行对坏表发骚扰查询（至少 10 次）。
3. 记录成功／失败／延迟；瞬时网络错误须逐条归因并重试成交。

### 期望

好表失败率＝0（含重试后）；三者（在飞／时长／成交数）同时满足；不得串行刷满 40 次冒充并发。

---

## UAT-QB-07 — WebUI 确认面（SC-12，必做）

### 步骤

1. 真实前台浏览器 1920×1080 从 `/catalog` 上传／校验含 query-bind 风险的 YAML，进入确认面（可深链工作台，但合同路由为 `/catalog`）。
2. 观察硬错与 query-bind 分区；勾选 `acknowledgeQueryBindRisk`；确认发布。
3. 记录前台计时，与 API 耗时分列。

### 期望

E1–E4；确认成交；文案不得写「已验证可查」。

---

## UAT-QB-08 — 确认链 API 全真（SC-05／06／16）

### 步骤

1. 构造含 `QUERY_BIND_REF_UNKNOWN`（或 IMPORT_DROPPED）的 YAML → `POST /api/semantic-assets/validate` → 断言 warning＋code＋`queryBindRisks`。
2. 同 `validationId` publish **不带**确认 → `409 QUERY_BIND_ACK_REQUIRED`（或组合码）＋`pendingConfirmations` 含 `acknowledgeQueryBindRisk`；snapshot 仍在。
3. 带 `acknowledgeQueryBindRisk:true`（及所需组合确认）重试 → 成交；审计可见 `queryBindAcknowledged`。
4. PUT／import 旁路：未确认正式写被拒或要求同等确认布尔。

### 期望

上传半环门禁可红可绿；不得仅有 MCP 臂而无本用例却主张 Wave 1 PASS。

---

## UAT-QB-09 — batch 摘要可见风险（SC-19）

### 步骤

1. 维护包／batch validate 含 query-bind 风险源。
2. 读取计划摘要／validate 响应 → 必须可见 `queryBindRisks`。
3. batch publish（按 OQ-1）不因 query-bind 单独 409；摘要缺风险段则本用例 FAIL。

### 期望

OQ-1 可验收；batch 旁路不得静默零披露。
