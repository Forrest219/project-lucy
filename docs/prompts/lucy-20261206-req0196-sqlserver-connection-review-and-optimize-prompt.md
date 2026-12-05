# REQ-0196（SQL Server）— Spec 套件对抗审阅与优化提示词

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0196（SQL Server）Spec 套件对抗审阅与优化提示词 |
| 文档类型 | Other（交付提示词；**不是 Plan**，不进入 `lint:spec-docs` Plan 门禁） |
| 版本 / 日期 | v1.0 / 2026-12-06 |
| 适用范围 | 把下方 §1 整段直接交给独立 Agent，在仓库根 `project-lucy` 执行「源码核验＋对抗审阅＋Spec/Plan/UAT 优化修订」闭环 |
| 目标套件 | [Spec v0.1-draft](../specs/lucy-20261206-sqlserver-connection-full-loop-spec.md) · [Plan v0.1-draft](../plans/lucy-20261206-sqlserver-connection-full-loop-plan.md) · [UAT 套件](../qa/uat/suites/sqlserver-connection-full-loop/suite.md) |
| 标杆参照 | [REQ-0191 SQLite Spec v0.3](../specs/lucy-20261205-sqlite-connection-full-loop-spec.md) · [既有 SQL Server 表身份 Spec](../specs/lucy-20261030-sqlserver-table-identity-spec.md) |
| 角色边界 | 对抗审阅＋文档优化修订（`v0.1-draft` → `v0.2-draft`）。**不改运行代码、不升 S2、不终稿确权、不开发授权、不 `git commit`** |

## 0. 使用方法

1. 新开独立 Agent 会话（仓库根为 `project-lucy`）。
2. 复制下方「§1 完整提示词」整段发送。
3. Agent 将产出评审报告 `docs/reviews/2026-12-06-req0196-sqlserver-connection-cross-review.md`，并把核实成立的优化直接回写至 `REQ-0196` 的 Spec / Plan / UAT（升版 `v0.2-draft`，保持阶段 `S1`），最后运行文档门禁验证零违规。
4. 委托人按 §2「收件检查」核验后，再决定是否推进终稿确权（S2）与开发授权（S3）。

## 1. 完整提示词（直接粘贴）

```text
你是 project-lucy 的独立架构审阅与 Spec 优化专家。你本次唯一负责 REQ-0196（SQL Server 通用数据连接全链路闭环与 verified 认证，0.40 波次 4·连接闸 W4-3）。

你的任务分两步严格顺序执行：
- 阶段 A（源码核验与对抗审阅）：对照项目真实源码、既有已收口 SQL Server 表身份 Spec（lucy-20261030-sqlserver-table-identity-spec.md）与标杆 REQ-0191 交叉评审经验，逐条证伪 REQ-0196 v0.1-draft 的技术假设、T-SQL 只读守卫、元数据读法与 Docker 实机可行性，输出独立审阅报告至 docs/reviews/2026-12-06-req0196-sqlserver-connection-cross-review.md。
- 阶段 B（Spec 套件定向优化）：仅把阶段 A 中经过真实源码核实成立的发现，回写优化至 REQ-0196 的 Spec、Plan 与 UAT 套件（Spec/Plan 升版为 v0.2-draft，阶段严格保持 S1），并跑通文档门禁。

【严格红线（违反任一条即失败）】
1. 禁止修改任何运行代码（webui/server/**、webui/src/**、scripts/**、deploy/**、package.json）。
2. 禁止修改 @kaelio/ktx 源码，也禁止在 Spec 中提出依赖改 KTX 源码的方案。
3. 禁止把阶段从 S1 改为 S2/S3/S4/S5，禁止写「终稿已确权」「开发授权已获得」「UAT PASS」「可上线」。
4. 禁止修改 database-support-matrix.md / version-matrix.md / data-sources.html 的现行状态。
5. 禁止执行 git commit / git push，禁止动用 Docker 或修改其他 REQ 的文档。

【必读清单】
1. 目标套件：
   - docs/backlog/entries/REQ-0196-sqlserver-connection-full-loop.md
   - docs/specs/lucy-20261206-sqlserver-connection-full-loop-spec.md（v0.1-draft）
   - docs/plans/lucy-20261206-sqlserver-connection-full-loop-plan.md（v0.1-draft）
   - docs/qa/uat/suites/sqlserver-connection-full-loop/suite.md
2. 标杆与既有合同：
   - docs/specs/lucy-20261030-sqlserver-table-identity-spec.md（既有已收口 SQL Server 表身份合同，不可冲突！）
   - docs/specs/lucy-20261205-sqlite-connection-full-loop-spec.md（REQ-0191 标杆）
   - docs/governance/database-support-matrix.md（重点看 §3 SQL Server 行与 §5 冲突 C2）
3. 必须核验的现行源码（逐文件确认真实实现，不得靠猜）：
   - webui/server/project.ts（sqlserver 创建、探测、端点编辑、wireProtocol、TLS/encrypt 参数）
   - webui/server/live-catalog.ts（现有 sqlserver Schema 列表 SQL 与执行通道）
   - webui/server/live-tables.ts（为何当前返回 TABLE_LIST_UNSUPPORTED，以及与 Spec 190 的覆盖边界）
   - webui/server/schema-structure.ts 与 webui/server/admin/live-discovery.ts（sqlserver 当前被拒绝的位置与原因）
   - webui/server/enabled-tables.ts、webui/src/lib/enabled-table-identity.ts、webui/server/semantic-query-bind.ts
   - webui/server/proxy/row-policy-capability.ts、webui/server/proxy/acl.ts、webui/server/proxy/sqlite-readonly-guard.ts
   - webui/src/lib/liveCatalogEligibility.ts、webui/src/lib/setupAssistant.ts、webui/src/components/CreateConnectionDrawer.tsx

【必须逐项证伪与优化的 10 个核心切入点（A1–A10）】
A1. 与既有已收口合同 lucy-20261030-sqlserver-table-identity-spec.md 的兼容性：核对物理表名两段式（schema.table）、大小写/引号规则、enabled-table-identity.ts 与 semantic-query-bind.ts 现行行为，确认 D3 的 Manifest 生成与既有表身份合同 100% 兼容无冲突。
A2. live-tables 与 schema-structure 的真实 SQL 执行通道：核查 live-catalog.ts 当前如何执行 SQL Server 查询（是通过 ktx sql、ktx query 还是 Node 驱动如 tedious/mssql）？D2/D3 写「查询 INFORMATION_SCHEMA.TABLES / COLUMNS」是否存在参数化语法（@schema vs 字符串转义）、列名大小写或行返回格式不兼容问题？
A3. Spec 190 覆盖边界：修改 live-tables.ts 放行 sqlserver 时，是否需要像 REQ-0191 F-05 一样明确收窄对 Spec 190 的覆盖范围（不动 mysql/postgres 模板、不开放 oracle、不改写 Spec 190 状态与历史跑次）？
A4. 主键与列注释查询准确性：T-SQL 中 INFORMATION_SCHEMA.TABLE_CONSTRAINTS + KEY_COLUMN_USAGE 在多 Schema 同名表或复合主键下是否存在笛卡尔重复行（必须限定 CONSTRAINT_SCHEMA = TABLE_SCHEMA 且按 TABLE_NAME 关联）？sys.extended_properties 降级方案是否能防无权限报错？
A5. 强制只读与存量连接兼容：D1 要求 sqlserver 显式 readonly: false 返回 400 SQLSERVER_READONLY_REQUIRED——核查 project.ts 与现有单测（如 project.create-connection.test.ts、api.save.test.ts），确认此改动是否会破坏存量 sqlserver 测试或配置迁移，并在 Spec/Plan 中写清测试更新点。
A6. T-SQL 只读守卫完备性：核查 D4 的预处理与关键字黑名单——是否漏掉 T-SQL 特有绕过：双引号/方括号标识符与 N'...' 字符串、GO 批处理分隔符、WITH ... INSERT/UPDATE/DELETE/MERGE、DECLARE/SET 变量、USE <db> 切库、DBCC、SHUTDOWN、RECONFIGURE、KILL、CREATE/DROP TEMP TABLE（SELECT ... INTO #tmp）、OPENXML？
A7. TDS 加密与自签证书（encrypt / trustServerCertificate）：核查 KTX 0.16.0 sqlserver 连接器与 project.ts 当前是否支持透传 encrypt / trustServerCertificate 参数；若 project.ts 尚未建模该字段，Spec 须明确 ktx.yaml 字段结构与前端默认值，避免 Docker 本地自签证书握手即挂。
A8. Docker Compose 跨架构（arm64 / amd64）可执行性：Mac（Apple Silicon arm64）与 Linux amd64 上官方 mssql/server 镜像的兼容性、内存下限（通常需 ≥2GB）、ACCEPT_EULA=Y、SA 强密码复杂度要求与初始化脚本幂等性（创建只读账号 lucy_ro 并仅授 db_datareader），Spec/Plan 是否写清了防坑细节？
A9. 交互合同、元素清单与交互评审 Q1–Q6：对照 webui/docs/00-product-terminology-standard.md 与 design-system/15-components-overlay.md 逐项完成交互评审 Q1–Q6（将「未评」收口为真实评估结论与依据），检查表单加密开关/只读展示/空 Schema 提示是否完备。
A10. 三件套（Spec / Plan / UAT）与冲突 C2 闭环：核对 SC-01–SC-12、Plan Task 1–5、UAT MSSQL-R0–MSSQL-08 是否 1-to-1 对齐，且明确 MSSQL-08 解除与 database-support-matrix.md / C2 关闭的循环依赖。

【执行与输出要求】
1. 先产出审阅报告：docs/reviews/2026-12-06-req0196-sqlserver-connection-cross-review.md，包含：
   - 开头第一句结论（三选一）：可交终稿确权 ／ 修订后可交终稿确权 ／ 退回修订。
   - 发现总表：ID（F-01 起）｜严重度（阻塞/高/中/低）｜位置｜源码事实与问题｜优化处置｜是否已回写 v0.2-draft。
   - A1–A10 逐项核验记录（附真实文件路径与函数/行号证据；读不到标「未核实」）。
   - 报告末尾声明：权威文本为 v0.2-draft（S1）；未改运行代码；SC 未执行；未终稿确权；未开发授权。
2. 回写优化以下三文件（升版 v0.2-draft，保持阶段 S1，更新 Changelog）：
   - docs/specs/lucy-20261206-sqlserver-connection-full-loop-spec.md
   - docs/plans/lucy-20261206-sqlserver-connection-full-loop-plan.md
   - docs/qa/uat/suites/sqlserver-connection-full-loop/suite.md
   （同步更新 docs/backlog/README.md、docs/governance/e2e-ledger.md 中 REQ-0196 的版本镜像文字，并执行 npm run pm:gaps:sync。）
3. 完成后必须运行并汇报以下门禁结果（须全部退出 0）：
   - npm run lint:spec-docs
   - npm run lint:inventory-stage
   - npm run lint:uat-verdict
   - npm run lint:e2e-ledger
   - npm run pm:gaps:check -- --strict-sync
   - git status --short（确认零运行代码改动）
```

## 2. 委托人收件检查

| 检查项 | 通过标准 |
|---|---|
| 审阅报告 | `docs/reviews/2026-12-06-req0196-sqlserver-connection-cross-review.md` 已落盘，A1–A10 均附源码证据 |
| 关键缺口闭合 | 与 `20261030-sqlserver-table-identity-spec` 零冲突；`live-tables`/`schema-structure` 执行通道与防重复主键 SQL 已写实；T-SQL 守卫补齐 `GO`/`USE`/`DBCC`/`SELECT INTO #tmp`；TDS `trustServerCertificate` 与 Docker 跨架构细节落定 |
| 交互评审 | Spec 内 Q1–Q6 已由「未评」收口为有依据的真实结论 |
| 门禁与红线 | 五条文档门禁全绿退出 0；`git status` 无任何 `webui/server`／`webui/src` 运行代码改动；阶段保持 `S1` |
