# REQ-0284（v1.0 / LUCY-058）· v0.45.1 S5 功能合同全真收口验收

2026-12-30（Asia/Shanghai）· **PASS** · S5 功能合同收口（子合同 A PASS · 子合同 B PASS · v0.45.1 增量 LUCY-058 PASS）· [套件](../../suite.md) · [用例](../../cases.md#upgrade-0451) · [夹具](../../fixtures.md#upgrade-0451) · [证据](evidence.json)

## 1. 运行范围、改前首败与候选身份

- **候选身份**：独立工作树分支 `feat/req0284-lucy058-s5`（基于最新 `origin/main` `f6e21572b`），提交链 `20795754b0d25f353e00abba60c10f3b6a53ab3c`（`REQ-0284`/`REQ-0212` 发布代次与 `index_not_synced`/`generation_mismatch` 统一信封修复）+ `81bb76806487961013422536bb85e4d3f0a297bf`（`REQ-0284 §2.2.5` 裁剪暴露正向可见列白名单，消除隐列/未知列存在性侧信道），`gitDirty=false`，`lucyVersion=0.45.1`，`bundledKtxVersion=0.16.0`，本地隔离构建镜像 `project-lucy:req0284-s5`（`linux/arm64`，manifest list `sha256:ffb32bb2d06c9d55e177bb7cffab0f0e679e94a70977b0f62687ad95a9f047e8`，config `sha256:d7eb193d70fcda3a1feb7479d3ab350d24c3ee0e10`）。
- **改前基线对照**：`project-lucy:req0363-s5`（`gitSha=6141cdb0b96b0362d7b65f1f2e2f5f922569a066`，`gitDirty=false`，`lucyVersion=0.45.1`，`bundledKtxVersion=0.16.0`）。
- **改前首败固定**：
  1. **实机首败（OAE-05 / OAE-13 隐藏列 vs 未知列不可区分）**：在改前基线 `6141cdb0b` 上，发布 `uat_fin_balance` 裁剪账本（`excluded_columns=[secret_note]`）后，以合成业务角色 `uat_0284_fin_scoped` 查询隐藏列 `uat_fin_balance.secret_note` 返回 `field_not_exposed`，而查询不存在列 `uat_fin_balance.nonexistent_xyz` 在 `data_query_run` 返回 `invalid_dimension_field`、在 `data_query_explain` 返回 `isError=false`（允许），形成隐藏列存在性预言机。提交 `81bb76806` 在 `field-exposure.ts` 与 `acl.ts` 引入裁剪源正向可见列白名单后，同条件下 `query` 与 `explain` 均返回逐项一致的 `field_not_exposed`（零上游、零列泄露）。
  2. **代理集成首败（OAE-09 发布权威子码投影）**：改前基线将新增未同步源 `table_definition_absent`（伴待发布变更）折叠为 `definition_or_generation_unavailable`，且 `expectedSet` 代际失配缺 `detail_reason="generation_mismatch"` 与治理恢复回执。提交 `20795754b` 补齐 `mcp-proxy.ts`、`acl.ts`、`field-exposure.ts` 后，已由 `req0212-index-not-synced-envelope.test.ts` 与 `req0284-generation-mismatch-envelope.test.ts` 及本跑次现网开箱态实测双向闭合。
- **夹具与拓扑**：最低充分档 `lean`（`deploy/compose/docker-compose.demo.yml`），独立 Compose 项目 `lucy-uat-req0284-cand2`（WebUI `:55394` / MCP `:57996` / MySQL `:53394`）与 `lucy-uat-req0284-base`（WebUI `:55393` / MCP `:57995` / MySQL `:53393`），真实 MySQL 8.4 + KTX 0.16.0；合成乱序财务表 `dataforai.uat_fin_balance`（6 行：甲 2 行可见 7+5=12 + 1 行不可见 100、乙 4、丙 3、丁 8；`biz_seq` 分别为 20/10/20/20/30/20，`item_code` 1/2/1/3/4/1）与 4 个合成业务角色（`uat_0284_fin_scoped`、`uat_0284_fin_all`、`uat_0284_single_src`、`uat_0284_no_query`），全程不使用管理员身份替代业务角色。
- **进程连续性与清理**：候选容器全程无重启（`uptimeS: 30 → 89`）；8/8 临时 MCP 令牌经官方 `DELETE /api/admin/agents/:userId/tokens/:label` 全部吊销；两个独立 Compose 项目已执行 `down`（保留具名卷），无残留容器。

## 2. 分合同与逐项验收结果（实机 33/33 PASS + 定向回归 14 套件 303/303 PASS）

- **子合同 A（SC-01～SC-05、SC-08、SC-10）**：**PASS**
- **子合同 B（SC-06、SC-07、SC-09、SC-10）**：**PASS**
- **v0.45.1 增量 · LUCY-058（SC-11～SC-13 / OAE-11～13）**：**PASS**

| 编号 | 合同 | 判定 | 实测与同候选自动化证据 |
|---|---|---|---|
| OAE-R0 | 环境、SQL 独立真值与进程连续性 | **PASS** | 候选 `81bb76806`（`gitDirty=false`）与基线 `6141cdb0b` `/api/health` 就绪；MySQL 8.4 独立 SQL 真值锁定升序 `["乙:4","甲:12","丙:3","丁:8"]`、降序 `["丁:8","甲:12","丙:3","乙:4"]`；`uptimeS: 30 → 89` 无重启。 |
| OAE-11 | SC-11 财务分组聚合排序（limit=25 与 limit=3） | **PASS** | 固定角色与快照下，无排序（甲仍 1 行且为 12、隐藏行 100 未计入）、已分组键 `item_code` 升序（`甲12/乙4/丙3/丁8`）、已发布聚合度量 `biz_order_seq` (`MIN(biz_seq)`) + `item_code` 升序（`乙4/甲12/丙3/丁8`，`limit=3` 精确截断为 `乙4/甲12/丙3`）、显式聚合表达式别名 `{expr:"min(uat_fin_balance.biz_seq)",name:"biz_rank"}` + `item_code` 升序（同真值）全部与独立 SQL 100% 吻合。 |
| OAE-12 | SC-12 非分组裸列拒绝、冲突行负控与可恢复修正 | **PASS** | 撤去度量绑定后按裸列 `uat_fin_balance.biz_seq` 排序：原数据行零派发拒回 `invalid_arguments`（`retryable=false`、`feedback.category="input"`、含 `traceId`）；将甲第 2 行 `biz_seq` 改为 40 后仍零派发拒回（绝不拆组）；仅度量无维度裸列排序同样零派发拒回；按指引改用 `biz_order_seq DESC, item_code ASC` 后同身份成交返回 `["丁:8","甲:12","丙:3","乙:4"]`。 |
| OAE-01 | SC-01 维度别名排序、缺省方向与安全复验 | **PASS** | 中文别名 `项目`/`项目码`（`orderBy` 同义键+缺省升序）返回 `["甲:12","乙:4","丙:3","丁:8"]`，英文别名 `code_label DESC` 返回 `["丁:8","丙:3","乙:4","甲:12"]`；带 `granularity` 维度别名拒回 `unsupported_order_by_alias_granularity`；非法方向 `"ASC"` 与 E8 不安全目标字段 `bad col` 零派发拒回 `invalid_arguments`。 |
| OAE-02 | SC-02 维+度混合别名排序、explain 早返回与受限行策略协同 | **PASS** | 混合别名 `总金额 DESC, 项目码 ASC` 返回 `["甲:12","丁:8","乙:4","丙:3"]`；`data_query_explain` 本地规划早返回（`executed=false`、`isError` 省略、零 SQL）；`row_access=scoped` 角色传自定义 `measures[].expr` 确定性拒回 `invalid_arguments`（防绕过行权限）。 |
| OAE-03 | SC-03 单源裸字段限定与双键冲突边界 | **PASS** | 单源角色 `uat_0284_single_src` 使用裸字段 `item`/`item_code` + 别名 `项目码` 排序精确返回 `["甲:12","乙:4","丙:3","丁:8"]`；`orderBy`/`order_by` 异值冲突拒回 `invalid_arguments`，同值合一成交；幂等固定点 `replanFromResolvedPlan` 与 E9 反例由同候选 `order-by-alias.test.ts` 全绿锁定。 |
| OAE-04 | SC-04 冲突矩阵（维/度同名、带点声明、重复异目标、重复异表达式） | **PASS** | 四类冲突均零派发返回 `ambiguous_order_by_alias`，零目录泄露。 |
| OAE-05 / OAE-13 | SC-05 & SC-13 工具权优先、隐藏 vs 未知不可区分与双 Profile | **PASS** | 无查数工具权角色 `uat_0284_no_query` 先返 `tool_forbidden`（不触发参数诊断）；改前基线 `6141cdb0b` 复现首败（隐藏列 `field_not_exposed` vs 未知列 `invalid_dimension_field` / explain 允许）；候选 `81bb76806` 发布 `excluded_columns=[secret_note]` 后，隐藏列、未知列及表达式内隐藏列在 `data_query_run` 与 `data_query_explain` 下全部返回逐项一致 `field_not_exposed`（`samePublicMsg=true`、`noSecretLeak=true`、无 `recovery`/`detail_reason`）；恢复发布 `[]` 后恢复正常。 |
| OAE-06 / OAE-07 | SC-06 & SC-07 唯一失败投影、载体矩阵与可信分类 | **PASS** | 同候选 `81bb76806` 定向代理集成与单测 14 套件 **303/303 PASS**（`typecheck` exit 0），覆盖 `order-by-alias.test.ts`、`inquiry-feedback.test.ts`、`field-exposure-proxy-sc04-sc06.test.ts`、`req0284-hidden-unknown-indistinguishable.test.ts`、`req0284-generation-mismatch-envelope.test.ts`、`req0212-index-not-synced-envelope.test.ts`、`field-exposure.test.ts`、`field-exposure-sc12-sc13.test.ts`、`field-exposure-acl-hook.test.ts`、`req0307-query-guardrails.test.ts`、`query-filter-field-validation.test.ts`、`source-ambiguity-gate.test.ts`、`kx-acl.test.ts`、`p1-26-field-exposure-landing.test.ts`。 |
| OAE-08 / OAE-13 | SC-08 & SC-13 双 Profile 与非法头校验 | **PASS** | `canonical` 暴露 `data_query_run`/`data_query_explain` 且不含 `lucy_*`；`legacy` 暴露 `lucy_query`/`lucy_explain_query`；`canonical` 会话直调 `lucy_query` 返回 exact `["乙:4","甲:12","丙:3"]`，`legacy` 调 `lucy_explain_query` 非分组裸列零派发拒回 `invalid_arguments`；非法 `X-MCP-Tool-Profile: bogus_profile` 返 HTTP 400 + `INVALID_TOOL_PROFILE_HEADER`。 |
| OAE-09 | SC-09 / REQ-0212 开箱未同步 `index_not_synced`、聚合对照与同步恢复 | **PASS** | 全新候选栈首次发布前（零文件篡改），`demo_agent` 纯明细 `data_query_run` 返回 `reason="field_exposure_unavailable"`、`detail_reason="index_not_synced"`、`recovery={owner:"governance",action:"handoff",phase:"planning",executionStatus:"not_executed",traceId}`、`next_step.retryable=true`、`feedback.category="governance"`（不以 `Access denied` 开头）；同查询 `data_query_explain` 省略 `isError`、`detailExecutable=false`、`detailPlanning.detail_reason="index_not_synced"`；同窗内聚合对照 `total_sales` 正常返回 4 区域；官方发布确认（`rel_20261230_101535_229_595445e8`）后原纯明细请求立即成交返回 5 行真实明细。新增未同步源 `table_definition_absent` 与 `generation_mismatch` 同步由同候选代理集成测试锁定。 |
| OAE-10 | SC-10 10 轮交替局部性能对照、回归与清理 | **PASS** | 4 场景各 10 轮基线/候选交替零错误、无显著退化（见 §3）；8/8 临时令牌吊销；两套 Compose 项目均已 `down`（保留具名卷）。 |

## 3. 10 轮交替局部 MCP 性能对照（基线 `6141cdb0b` vs 候选 `81bb76806`）

同环境、同角色（`demo_agent`）、同数据快照（MySQL 8.4 `superstore`），每场景先预热 1 次，再按 B/C 与 C/B 交替各 10 轮（全部错误数 `0`），记录中位往返耗时（并附 p95）：

| 证据项 | 场景 | 对照耗时 | 候选耗时 | 基线 p95 | 候选 p95 | 轮数 / 错误 |
|---|---|---:|---:|---:|---:|---|
| MCP 计时 | `data_query_run` 维度别名排序 | 306.00 ms | 300.12 ms | 350.81 ms | 320.12 ms | 10 轮 / 0 错 |
| MCP 计时 | `data_query_run` 维+度混合别名排序 | 302.57 ms | 300.90 ms | 318.65 ms | 318.51 ms | 10 轮 / 0 错 |
| MCP 计时 | `data_query_explain` 排序规划 | 14.41 ms | 15.72 ms | 22.30 ms | 21.29 ms | 10 轮 / 0 错 |
| MCP 计时 | `data_query_run` 普通聚合对照 | 302.53 ms | 300.94 ms | 366.89 ms | 357.85 ms | 10 轮 / 0 错 |

- **MIP 关联边界（`mip linked`）**：本次改动触及共享授权/曝光热路径（`acl.ts`、`field-exposure.ts`、`mcp-proxy.ts`），除上述 10 轮交替局部 MCP 对照（4 场景中位与 p95 持平或更优、零错误）外，关联 [UAT-MIP](../../../mcp-inquiry-performance/suite.md)（最近 PR 轻量档基线见 [UAT-MIP 2026-12-28 PR 基线](../../../mcp-inquiry-performance/runs/2026-12-28-pr-baseline/report.md)）；正式发布档 MIP 与整版候选升级回退归属 `v0.45.1` 发布取证，不构成单条功能合同收口阻断。

## 4. 未覆盖与诚实边界

- **HiveServer2 4.0.0 活库臂**：当前本机离线镜像库仅含 `mysql:8.4` 与 `project-lucy:*`，不含 `apache/hive:4.0.0`，未在本次新起 Hive 容器；Hive 侧 `effectiveArgs` 消费、排序别名绑定与零 JDBC explain 路径已由同候选单测/代理集成覆盖，本次改动未修改 Hive SQL 编译/执行分支。
- **WebUI 浏览器面**：本条不触及 WebUI 用户可见页面或导航 IA（`REQ-0212` WebUI 同步引导由其独立套件承接），按治理规则不跑浏览器测试。
- **上线关系**：本条 S5 功能合同收口不表示可上线或已批准出包/部署。
