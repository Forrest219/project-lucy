# REQ-0115（ClickHouse / DuckDB）— Spec 套件对抗审阅与优化提示词

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0115（ClickHouse / DuckDB）Spec 套件对抗审阅与优化提示词 |
| 文档类型 | Other（交付提示词；**不是 Plan**，不进入 `lint:spec-docs` Plan 门禁） |
| 版本 / 日期 | v1.0 / 2026-12-06 |
| 适用范围 | 把下方 §1 整段直接交给独立 Agent，在仓库根 `project-lucy` 执行「源码核验＋对抗审阅＋Spec/Plan/UAT 优化修订」闭环 |
| 目标套件 | [Spec v0.2-draft](../specs/lucy-20261126-ktx-analytical-connectors-rollout-spec.md) · [Plan v0.2-draft](../plans/lucy-20261126-ktx-analytical-connectors-rollout-plan.md) · [UAT 套件](../qa/uat/suites/analytical-connectors-full-loop/suite.md) |
| 标杆参照 | [REQ-0191 SQLite Spec v0.3](../specs/lucy-20261205-sqlite-connection-full-loop-spec.md) · [REQ-0191 交叉评审](../reviews/2026-12-05-req0191-sqlite-connection-cross-review.md) |
| 角色边界 | 对抗审阅＋文档优化修订（`v0.2-draft` → `v0.3-draft`）。**不改运行代码、不升 S2、不终稿确权、不开发授权、不 `git commit`** |

## 0. 使用方法

1. 新开独立 Agent 会话（仓库根为 `project-lucy`）。
2. 复制下方「§1 完整提示词」整段发送。
3. Agent 将产出评审报告 `docs/reviews/2026-12-06-req0115-analytical-connectors-cross-review.md`，并把核实成立的优化直接回写至 `REQ-0115` 的 Spec / Plan / UAT（升版 `v0.3-draft`，保持阶段 `S1`），最后运行文档门禁验证零违规。
4. 委托人按 §2「收件检查」核验后，再决定是否推进终稿确权（S2）与开发授权（S3）。

## 1. 完整提示词（直接粘贴）

```text
你是 project-lucy 的独立架构审阅与 Spec 优化专家。你本次唯一负责 REQ-0115（ClickHouse / DuckDB 分析型连接器开放与 verified 认证，0.40 波次 4·连接闸 W4-2）。

你的任务分两步严格顺序执行：
- 阶段 A（源码核验与对抗审阅）：对照项目真实源码、@kaelio/ktx@0.16.0 连接器现状与标杆 REQ-0191（SQLite）交叉评审经验，逐条证伪 REQ-0115 v0.2-draft 的技术假设、安全边界、物理表名契约与验收缺口，输出独立审阅报告至 docs/reviews/2026-12-06-req0115-analytical-connectors-cross-review.md。
- 阶段 B（Spec 套件定向优化）：仅把阶段 A 中经过真实源码核实成立的发现，回写优化至 REQ-0115 的 Spec、Plan 与 UAT 套件（Spec/Plan 升版为 v0.3-draft，阶段严格保持 S1），并跑通文档门禁。

【严格红线（违反任一条即失败）】
1. 禁止修改任何运行代码（webui/server/**、webui/src/**、scripts/**、deploy/**、package.json）。
2. 禁止修改 @kaelio/ktx 源码，也禁止在 Spec 中提出依赖改 KTX 源码的方案。
3. 禁止把阶段从 S1 改为 S2/S3/S4/S5，禁止写「终稿已确权」「开发授权已获得」「UAT PASS」「可上线」。
4. 禁止修改 database-support-matrix.md / version-matrix.md / data-sources.html 的现行状态。
5. 禁止执行 git commit / git push，禁止动用 Docker 或修改其他 REQ 的文档。

【必读清单】
1. 目标套件：
   - docs/specs/lucy-20261126-ktx-analytical-connectors-rollout-spec.md（v0.2-draft）
   - docs/plans/lucy-20261126-ktx-analytical-connectors-rollout-plan.md（v0.2-draft）
   - docs/qa/uat/suites/analytical-connectors-full-loop/suite.md
2. 标杆与上下文：
   - docs/specs/lucy-20261205-sqlite-connection-full-loop-spec.md（REQ-0191 标杆）
   - docs/reviews/2026-12-05-req0191-sqlite-connection-cross-review.md（重点吸收 F-01–F-13 踩坑清单）
   - docs/governance/database-support-matrix.md
   - docs/roadmap/lucy-20261204-lucy-0-40-core-direction.md（§4.5、§5.4）
3. 必须核验的现行源码（逐文件确认真实函数名、错误码、数据结构，不得靠猜）：
   - webui/src/lib/connectionId.ts（DATABASE_TYPES）
   - webui/server/sqlite-path-guard.ts（可否直接泛化为本地文件 DB 沙箱守卫）
   - webui/server/project.ts（VALID_CREATE_DRIVERS、createConnection、probeConnection、updateSqliteConnectionPath、assertEndpointEditGate）
   - webui/server/live-catalog.ts、webui/server/live-tables.ts、webui/server/schema-structure.ts、webui/server/enabled-tables.ts
   - webui/server/semantic-query-bind.ts、webui/server/proxy/acl.ts、webui/server/proxy/row-policy-capability.ts、webui/server/proxy/sqlite-readonly-guard.ts
   - webui/src/lib/liveCatalogEligibility.ts、webui/src/lib/setupAssistant.ts
   - 若本机或 node_modules 可读到 @kaelio/ktx/dist/connectors/clickhouse 与 duckdb，只读检查其构造参数、readonly 标志、物理表名返回格式与原生依赖；读不到则显式标注「本机未安装 KTX 包，待 Task 1 容器实测锁定」。

【必须逐项证伪与优化的 10 个核心切入点（A1–A10）】
A1. KTX 驱动与参数映射一致性：ClickHouse（HTTP/HTTPS、port 8123、database、user、passwordFile、TLS）与 DuckDB（path/database、readonly）在 ktx.yaml 中的字段名是否与 project.ts 现有解析/序列化逻辑完全对齐？是否存在字段名（path vs database）不统一陷阱？
A2. DuckDB 物理表名与 enabled_tables 契约防死锁：核查 enabled-tables.ts、semantic-query-bind.ts、acl.ts（isInEnabledTableRange）——DuckDB 表名究竟应走两段名（main.orders）还是裸表名？是否应在 Spec 明确唯一契约或给出 Task 1 冻结分支（类似 REQ-0191 F-04）并写清联动改造文件，防止与 acl.ts 死锁？
A3. DuckDB 路径沙箱与相对路径探测（对齐 REQ-0191 F-01/F-06）：是否明确区分真实 ktx.yaml 保留合法相对路径 vs probeConnection 临时目录绝对化？符号链接逃逸、空字节、URI 协议、敏感目录（含 LUCY_AUDIT_DB）与并发文件锁边界是否闭环？
A4. 配置层强制只读与错误码钉死（对齐 REQ-0191 F-02）：当前 v0.2-draft 写了「READONLY_REQUIRED（或引擎特定子码）」存在歧义，必须钉死唯一 HTTP 状态码与精确错误码字符串；并核查前端 CreateConnectionDrawer / Step1ConnectDb / EditConnectionDialog 是否有类似 SQLite 的硬编码需要同步点名。
A5. 运行时只读语句守卫防绕过：DuckDB 的 read_csv / read_parquet / read_json / read_blob / glob / httpfs 外网或本地任意文件读取函数、PRAGMA / SET / CALL / PIVOT / COPY / ATTACH / INSTALL / LOAD，以及 ClickHouse 的 file() / url() / remote() / s3() / hdfs() 表函数与 FORMAT IntoOutfile / WITH ... INSERT / 注释与字面量嵌套——现有 D3 规则能否彻底拦住，还是存在只读文件探测/外联穿透缺口？
A6. 库内发现与自动读取表结构执行通道：ClickHouse（system.databases/tables/columns）与 DuckDB（information_schema）分别走哪条真实查询通道（KTX 只读查询、独立 HTTP/Node 驱动，还是 CLI）？现有仓库 package.json / webui/package.json 是否已含对应驱动，若不含是否会引入新依赖或构建复杂度？必须给出可落地的唯一方案。
A7. Row Policy 与语义绑定兼容性：核查 webui/server/proxy/row-policy-capability.ts 与 semantic-query-bind.ts——clickhouse 与 duckdb 目前是否被 capability 白名单拦截或判为不支持？Spec/Plan 是否漏列了这些必改文件？
A8. 冻结样本与双冒烟防自证循环：ClickHouse 与 DuckDB 的冻结样本建表 SQL、列类型、行数、筛选真值与 DuckDB SHA-256 校验是否足够确定、无歧义？ANA-08 与支持矩阵更新是否彻底消除循环依赖（对齐 REQ-0191 F-08）？
A9. 交互合同、元素清单与交互评审 Q1–Q6：对照 webui/docs/00-product-terminology-standard.md 与 design-system/15-components-overlay.md 逐项完成交互评审 Q1–Q6（将「未评」收口为真实评估结论与依据），检查是否遗漏空态、0 条态、错误态或翻译防御标识。
A10. 三件套（Spec / Plan / UAT）与台账一致性：核对 Spec SC-01–SC-12、Plan Task 拆解、UAT 用例 ANA-R0–ANA-08 是否 1-to-1 闭环无漏项，且无触发 pm:gaps 的 gated 残留句式。

【执行与输出要求】
1. 先产出审阅报告：docs/reviews/2026-12-06-req0115-analytical-connectors-cross-review.md，包含：
   - 开头第一句结论（三选一）：可交终稿确权 ／ 修订后可交终稿确权 ／ 退回修订（写清基于 v0.2-draft 的初评与基于 v0.3-draft 的复评）。
   - 发现总表：ID（F-01 起）｜严重度（阻塞/高/中/低）｜位置｜源码事实与问题｜优化处置｜是否已回写 v0.3-draft。
   - A1–A10 逐项核验记录（附真实文件路径与函数/行号证据；读不到标「未核实」）。
   - 报告末尾声明：权威文本为 v0.3-draft（S1）；未改运行代码；SC 未执行；未终稿确权；未开发授权。
2. 回写优化以下三文件（升版 v0.3-draft，保持阶段 S1，更新 Changelog）：
   - docs/specs/lucy-20261126-ktx-analytical-connectors-rollout-spec.md
   - docs/plans/lucy-20261126-ktx-analytical-connectors-rollout-plan.md
   - docs/qa/uat/suites/analytical-connectors-full-loop/suite.md
   （若仅改版本号或链接不改阶段，可同步更新 docs/backlog/README.md 与 docs/governance/e2e-ledger.md 中 REQ-0115 的版本镜像文字，并执行 npm run pm:gaps:sync。）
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
| 审阅报告 | `docs/reviews/2026-12-06-req0115-analytical-connectors-cross-review.md` 已落盘，A1–A10 均附源码证据 |
| 关键缺口闭合 | 错误码已钉死；DuckDB 物理表名与 `acl.ts`／`row-policy-capability.ts`／`semantic-query-bind.ts` 联动落点明确；DuckDB `read_csv`/`httpfs` 与 ClickHouse `file()`/`url()` 旁路已纳入只读守卫 |
| 交互评审 | Spec 内 Q1–Q6 已由「未评」收口为有依据的真实结论 |
| 门禁与红线 | 五条文档门禁全绿退出 0；`git status` 无任何 `webui/server`／`webui/src` 运行代码改动；阶段保持 `S1` |
