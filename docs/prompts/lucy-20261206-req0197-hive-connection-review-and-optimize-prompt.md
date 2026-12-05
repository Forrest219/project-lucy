# REQ-0197（Hive）— Spec 套件对抗审阅与优化提示词

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0197（Hive）Spec 套件对抗审阅与优化提示词 |
| 文档类型 | Other（交付提示词；**不是 Plan**，不进入 `lint:spec-docs` Plan 门禁） |
| 版本 / 日期 | v1.0 / 2026-12-06 |
| 适用范围 | 把下方 §1 整段直接交给独立 Agent，在仓库根 `project-lucy` 执行「源码核验＋对抗审阅＋Spec/Plan/UAT 优化修订」闭环 |
| 目标套件 | [Spec v0.1-draft](../specs/lucy-20261206-hive-connection-verified-full-loop-spec.md) · [Plan v0.1-draft](../plans/lucy-20261206-hive-connection-verified-full-loop-plan.md) · [UAT 套件](../qa/uat/suites/hive-connection-verified-full-loop/suite.md) |
| 上游已收口基线 | [Hive 问数执行侧 Spec v0.4](../specs/lucy-20261030-hive-query-execution-spec.md) · [Hive 直连编译侧 Spec](../specs/lucy-20261025-v0p25-hive-direct-connection-spec.md) |
| 角色边界 | 对抗审阅＋文档优化修订（`v0.1-draft` → `v0.2-draft`）。**不改运行代码、不升 S2、不终稿确权、不开发授权、不 `git commit`** |

## 0. 使用方法

1. 新开独立 Agent 会话（仓库根为 `project-lucy`）。
2. 复制下方「§1 完整提示词」整段发送。
3. Agent 将产出评审报告 `docs/reviews/2026-12-06-req0197-hive-connection-cross-review.md`，并把核实成立的优化直接回写至 `REQ-0197` 的 Spec / Plan / UAT（升版 `v0.2-draft`，保持阶段 `S1`），最后运行文档门禁验证零违规。
4. 委托人按 §2「收件检查」核验后，再决定是否推进终稿确权（S2）与开发授权（S3）。

## 1. 完整提示词（直接粘贴）

```text
你是 project-lucy 的独立架构审阅与 Spec 优化专家。你本次唯一负责 REQ-0197（Hive 数据连接管理面接入与 Docker 实机 verified 认证，0.40 波次 4·连接闸 W4-4）。

你的任务分两步严格顺序执行：
- 阶段 A（源码核验与对抗审阅）：对照项目真实源码（尤其是 webui/server/hive/* 与 webui/server/admin/routes/hive.ts）、已收口的 Hive 编译侧与执行侧 Wave A Spec（lucy-20261030-hive-query-execution-spec.md），逐条证伪 REQ-0197 v0.1-draft 的架构衔接、真实 HS2 JDBC 驱动/JRE 就绪度、分区画像采集、管理面聚合与 Docker 实机可行性，输出独立审阅报告至 docs/reviews/2026-12-06-req0197-hive-connection-cross-review.md。
- 阶段 B（Spec 套件定向优化）：仅把阶段 A 中经过真实源码核实成立的发现，回写优化至 REQ-0197 的 Spec、Plan 与 UAT 套件（Spec/Plan 升版为 v0.2-draft，阶段严格保持 S1），并跑通文档门禁。

【严格红线（违反任一条即失败）】
1. 禁止修改任何运行代码（webui/server/**、webui/src/**、scripts/**、deploy/**、package.json）。
2. 禁止回开或改写已收口的 lucy-20261025-v0p25-hive-direct-connection-spec.md（V01/V02/V06）与 lucy-20261030-hive-query-execution-spec.md（HQ-01–HQ-18）的既有结论。
3. 禁止修改 @kaelio/ktx 源码，禁止允许将 Hive 写入 ktx.yaml 或经 Doris/SelectDB 外部 Catalog 冒充 Hive 直连。
4. 禁止把阶段从 S1 改为 S2/S3/S4/S5，禁止写「终稿已确权」「开发授权已获得」「UAT PASS」「可上线」。
5. 禁止修改 database-support-matrix.md / version-matrix.md / data-sources.html 的现行状态。
6. 禁止执行 git commit / git push，禁止动用 Docker 或修改其他 REQ 的文档。

【必读清单】
1. 目标套件：
   - docs/backlog/entries/REQ-0197-hive-connection-verified-full-loop.md
   - docs/specs/lucy-20261206-hive-connection-verified-full-loop-spec.md（v0.1-draft）
   - docs/plans/lucy-20261206-hive-connection-verified-full-loop-plan.md（v0.1-draft）
   - docs/qa/uat/suites/hive-connection-verified-full-loop/suite.md
2. 上游已收口基线与治理文档：
   - docs/specs/lucy-20261030-hive-query-execution-spec.md（重点看 HQ-D1–HQ-D12、§2.2 停止交付条件、§4 分区画像、§6 伪代码）
   - docs/governance/database-support-matrix.md（重点看 §3.1 Hive 行）
   - docs/roadmap/lucy-20261204-lucy-0-40-core-direction.md（§4.5、§5.4）
3. 必须核验的现行源码（逐文件确认真实实现状态，不得靠猜）：
   - webui/server/hive/config.ts（hive-connections.yaml 真实 schema、路径与凭据引用字段）
   - webui/server/hive/jdbc-worker.ts（当前是纯合成/stub 还是已有真实 JDBC/Thrift/HS2 客户端？需要补哪一层真实驱动？）
   - webui/server/hive/partition-profile.ts、partition-gate.ts、pipeline.ts、proxy-hook.ts、mcp-bridge.ts
   - webui/server/admin/routes/hive.ts（已有路由清单、鉴权、请求体与响应形状）
   - webui/src/pages/connections/ConnectionOverview.tsx、webui/src/components/CreateConnectionDrawer.tsx、webui/src/lib/connectionId.ts
   - Dockerfile（核查当前 Lucy 运行镜像是否含 JRE / Python / Hive JDBC JAR / Thrift 客户端，决定真实 HS2 执行器落地形态）

【必须逐项证伪与优化的 10 个核心切入点（A1–A10）】
A1. 真实 Hive JDBC Worker 的运行时形态（核心技术风险！）：核查 webui/server/hive/jdbc-worker.ts 与 Dockerfile 现状——当前 Wave A 的 jdbc-worker 是接口抽象还是已有真实客户端？在 Lucy 容器内连真实 HiveServer2 究竟走 Java JDBC 子进程（需 JRE + hive-jdbc uber jar）、Python pyhive/impyla，还是 Node hive-driver（Thrift/TCLIService）？哪种方案对现有镜像体积、arm64/amd64 跨平台兼容与类型保真（DECIMAL/BIGINT）最可控？必须在 Spec 中拍定唯一架构与镜像依赖。
A2. 现有 admin/routes/hive.ts 与 /connections 管理面复用度：核查 admin/routes/hive.ts 已有哪些端点、缺少哪些端点（如连通测试、编辑回滚、分区画像触发、与 /api/connections 列表聚合）；避免 Spec 凭空造一套与现有路由冲突的新接口。
A3. hive-connections.yaml 路径与凭据引用契约：核查 webui/server/hive/config.ts 真实配置落点（是 <projectRoot> 下还是 webui/config/ 下？）、凭据存储格式（env/file/secretRef），修正 Spec 中任何与真实代码路径不符的表述，并锁死编译进程零凭据断言方法。
A4. 真实 HS2 元数据与分区画像采集 SQL/协议细节：DESCRIBE FORMATTED 在不同 Hive 版本（Hive 3.x vs 4.x）的输出格式差异很大（分区信息段标题与空行），采集逻辑如何可靠解析有序分区键且在异常时严格落入 unknown（绝不误判为 unpartitioned）？
A5. 语义资产发布与启用表范围衔接：Hive 连接不写 ktx.yaml，那么 Hive 表的启用表范围、语义层 Manifest 落点、Role ACL 绑定与 /connections/enabled-tables 页面如何与现有基于 ktx.yaml 的逻辑协同？核查 proxy-hook.ts 与 source-closure.ts，堵住「能建连接但配不了 ACL 或启用表」的断链。
A6. 分区谓词门禁与 Row Policy 合取验证细节：核查 partition-gate.ts 与 row-policy.ts 在真实 AST 上的接线——当 Row Policy 过滤列恰好是分区键之一（如 region = 'East'）而 Agent 只传了 dt = '2026-12-01'、或 Agent 未传 dt 只依赖 Row Policy 时，门禁结果是否严格符合 HQ-D5（有界前缀）与 HQ-D7（合取）？
A7. Docker HiveServer2 夹具跨架构与冷启稳定性：apache/hive:4.x 容器在 arm64/amd64 上的可用性、启动耗时、内存占用与初始化建表/灌数方式（beeline 脚本），确保 smoke:p0:hive-demo 可稳定脱网或低开销复跑。
A8. 矩阵晋级边界诚实性：本条验证的是隔离 Docker HS2（NOSASL/NONE 或基础认证），不含客户专网 Kerberos/LDAP 生产组合（归 HIV25）。Spec 与 UAT HIVE-08 是否明确要求 database-support-matrix.md 晋级 verified 时同步注明「支持范围边界（不含 Kerberos 专网认证）」以防售前过度承诺？
A9. 交互合同、元素清单与交互评审 Q1–Q6：对照 webui/docs/00-product-terminology-standard.md 与 design-system/15-components-overlay.md 逐项完成交互评审 Q1–Q6（将「未评」收口为真实评估结论与依据），检查分区三态（partitioned/unpartitioned/unknown）与有序分区键的展示是否符合设计系统原语。
A10. 三件套（Spec / Plan / UAT）闭环与门禁自洽：核对 SC-01–SC-12、Plan Task 拆解、UAT HIVE-R0–HIVE-08 是否 1-to-1 对齐，且无任何回开 L25-10 已收口出口的措辞。

【执行与输出要求】
1. 先产出审阅报告：docs/reviews/2026-12-06-req0197-hive-connection-cross-review.md，包含：
   - 开头第一句结论（三选一）：可交终稿确权 ／ 修订后可交终稿确权 ／ 退回修订。
   - 发现总表：ID（F-01 起）｜严重度（阻塞/高/中/低）｜位置｜源码事实与问题｜优化处置｜是否已回写 v0.2-draft。
   - A1–A10 逐项核验记录（附真实文件路径与函数/行号证据；读不到标「未核实」）。
   - 报告末尾声明：权威文本为 v0.2-draft（S1）；未改运行代码；SC 未执行；未终稿确权；未开发授权。
2. 回写优化以下三文件（升版 v0.2-draft，保持阶段 S1，更新 Changelog）：
   - docs/specs/lucy-20261206-hive-connection-verified-full-loop-spec.md
   - docs/plans/lucy-20261206-hive-connection-verified-full-loop-plan.md
   - docs/qa/uat/suites/hive-connection-verified-full-loop/suite.md
   （同步更新 docs/backlog/README.md、docs/governance/e2e-ledger.md 中 REQ-0197 的版本镜像文字，并执行 npm run pm:gaps:sync。）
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
| 审阅报告 | `docs/reviews/2026-12-06-req0197-hive-connection-cross-review.md` 已落盘，A1–A10 均附源码证据 |
| 关键缺口闭合 | 真实 HS2 客户端/JDBC Worker 形态与 `Dockerfile` 依赖已拍定；`admin/routes/hive.ts` 与 `config.ts` 路径对齐真实源码；Hive 启用表／ACL／发布衔接零断链；支持矩阵范围边界（不含 Kerberos 专网）写清 |
| 交互评审 | Spec 内 Q1–Q6 已由「未评」收口为有依据的真实结论 |
| 门禁与红线 | 五条文档门禁全绿退出 0；`git status` 无任何 `webui/server`／`webui/src` 运行代码改动；阶段保持 `S1` |
