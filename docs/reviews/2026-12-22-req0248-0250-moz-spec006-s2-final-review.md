# REQ-0248 / REQ-0249 / REQ-0250 与 Moz SPEC-006 正式 Spec 套件 S2 独立终审报告

| 元数据 | 内容 |
| --- | --- |
| 审阅对象 | `project-lucy` `REQ-0248`、`REQ-0249`、`REQ-0250` 正式 Spec 套件（`v0.2-draft` → `v0.2`）与 `project-moz` `SPEC-006`（`v0.2-draft` → `v0.2`） |
| 审阅目标 | 双仓 S2 独立终审并评估推进至 `S2`（终稿已确权），同步输出首发试点引擎选型与 S3 开线建议 |
| 审阅日期 | 2026-12-22 |
| 审阅范围 | **Lucy 仓**：3 份 Spec、3 份 Plan、3 份 Backlog 正文、`docs/releases/v0.50.0-scope.md`、`docs/backlog/README.md`、`docs/plans/README.md`、`docs/README.md`、参考方案（`inbox/20261222-moz-integration-evaluation.md`、`inbox/20261222-moz-integration-multi-agent-plan.md`）、关键源码核对（`webui/server/mcp/tool-registry.ts`、`webui/server/mcp/tool-profile.ts`、`webui/server/proxy/acl.ts`、`webui/server/ops/ops-tools.ts`、`webui/server/proxy/answer-verifiability.ts`、`webui/server/proxy/mcp-proxy.ts`）；<br>**Moz 仓**：`docs/specs/spec-006-async-lifecycle-and-publish-callback.md`、对照 `SPEC-004` / `SPEC-005` / `docs/roadmap.md`、关键源码核对（`dw/cli.py`、`dw/engines.py`、`dw/registry.py`、`dw/freshness.py`、`dw/lucy_bridge.py`、`dags/moz_dags.py`） |
| 审阅结论 | **通过（READY FOR S2）**。独立终审发现 **6 项问题**（0 阻断、3 高、2 中、1 低），全部已在 `v0.2` 中原地闭环；双仓源码契约核对一致、积木开关与安全红线完整、落盘清单逐条可答、四画像五问与架构对齐复核通过、双仓机器门禁全绿。准予推进至 **`S2`（终稿已确权）**。**终稿确权 ≠ 开发授权**，未获委托人明示 `S3` 开发授权前严禁修改任何运行代码。 |

---

## 1. 本轮独立终审发现与闭环

| 编号 | 级别 | 位置（`v0.2-draft`） | 发现内容 | 闭环处置（`v0.2`） |
| --- | --- | --- | --- | --- |
| `S2-F01` | **HIGH（Lucy 源码契约漂移）** | `REQ-0248`/`0249`/`0250` 三份 Spec 与 Plan、`REQ-0250` Backlog、`docs/README.md`、`v0.50.0-scope.md` | 核对 `webui/server/mcp/tool-registry.ts`（`mcp-tool-registry-v1`）、`acl.ts`、`ops-tools.ts`、`answer-verifiability.ts`、`mcp-proxy.ts`：<br>1. `REQ-0252` 冻结的规范工具名为 **`data_query_run`**、**`data_catalog_list`**、**`data_schema_get`**，原稿误写为不存在的 `data_query` / `data_catalog` / `data_source_read`。<br>2. 注册表真实路径为 **`webui/server/mcp/tool-registry.ts`**（配套 `tool-profile.ts`），非 Plan Task 1 误写的 `webui/server/proxy/tool-registry.ts`；`ToolRegistryEntry.conditional` 当前仅含 `"frozen_detail" \| "begin_question_flag" \| "metrics_flag"`，S3 须扩展模块开关条件。<br>3. `REQ-0200` 前置鉴权复用点为 `acl.ts:6629` `checkToolChannelOnly`；`REQ-0161` 控制面幂等与调用底座为 `ops-tools.ts:79,571` `normalizeOpsIdempotencyKey` / `invokeOpsTool`；`answer_verifiability` 真实组装模块为 `webui/server/proxy/answer-verifiability.ts`（`AnswerVerifiabilityBlock`，须保留既有 `cutoff` 原语义）；`initialize` 指令拼接点位于 `mcp-proxy.ts:4081–4260`（受 `INSTRUCTIONS_DYNAMIC_DEADLINE_MS = 1000` 纯静态零 I/O 约束）。 | 全量修订 3 份 Spec、3 份 Plan、`REQ-0250` Backlog、`docs/README.md` 与 `v0.50.0-scope.md`：统一更正规范工具名为 `data_query_run` / `data_catalog_list` / `data_schema_get`，修正所有源码文件路径并显式标注 S3 扩展点真实签名。 |
| `S2-F02` | **HIGH（Moz 源码契约漂移）** | `project-moz/docs/specs/spec-006-async-lifecycle-and-publish-callback.md` §2、§4、§5、`T-SYNC-05` | 核对 Moz 源码发现 4 处签名漂移：<br>1. `dw/registry.py:164–172`：`capability_snapshot()` 返回的实际字段名为 **`handoff_schema_versions`** 与 **`publish_schema_versions`**，非 §2 误写的 `handoff_schemas` / `publish_schemas`。<br>2. `dw/cli.py:560–571`：`dw freshness` 的产品参数为 Option **`--product <product_id>`**，原稿写的 `dw freshness <product_id> --json` / `dw freshness p003 --json` 会触发 Typer 参数错误。<br>3. `dw/freshness.py:108–240`：`evaluate_freshness` 现有 `payload` 含 `product` 与 `sources`，扩展新字段须保持 `sources` 向后兼容。<br>4. `dags/moz_dags.py:104–137`：`ProductDagSpec` 尚无 `consumer_views` 字段，`build_dag_plan` 的 dbt 任务组名为 **`dbt_<product_id>`**（`full_pipeline` 伴随 `check_freshness`），并非 §4 误写的 `dbt_prod_run` / `dbt_prod_test`。 | 修订 `SPEC-006` §2、§4、§5 与 `T-SYNC-05`：对齐 `capability_snapshot()` 真实键名、`dw freshness --product <id> --json` 参数签名、`sources` 向后兼容约束，以及 `dags/moz_dags.py` 的 `ProductDagSpec.consumer_views` 与 `dbt_<product_id>` 上游依赖。 |
| `S2-F03` | **HIGH（治理合规：缺「架构对齐」字段）** | `REQ-0248`/`0249`/`0250` 3 份 Spec 与 3 份 Plan 头部元数据 | 违反 `DEVELOPMENT.md` 落盘清单第 24 条：`lint:spec-docs` 显式报出 `REQ-0248` 与 `REQ-0249` 4 份文件 `[arch-align]` 缺头部「架构对齐」字段；`REQ-0250` 同样触及 MCP 协议面（`answer_verifiability` 与 `initialize` instructions），S2 确权前须补齐并核对 `ADJ-001`–`ADJ-005`。 | 为 3 份 Spec 与 3 份 Plan 头部补齐「架构对齐」字段（映射 `MCP §2.2/§6.1/§6.3`、`AUTH-06/08/12`、`治理面 §2`、`AR-02/05`、`ADJ-004/005`），单文件 `lint:spec-docs` `[arch-align]` 提示全部清零。 |
| `S2-F04` | **MEDIUM（夹具档与复用策略缺失）** | `REQ-0248`/`0249`/`0250` 3 份 Spec `## 闭口层级` 与 3 份 Plan `## 验收` | 违反落盘清单第 23 条：3 份 Spec `## 闭口层级` 未声明最低充分夹具档、复用策略与 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) 引用；3 份 Plan 缺复用策略与 `scale-baseline.md` §0 引用。 | 补齐 3 份 Spec `## 闭口层级` 与 3 份 Plan `## 验收`：明确最低充分夹具档为 `lean`、复用策略（复用既有 named volume、双栈 compose 显式项目名、会话结束 `down` 保留卷）及 `scale-baseline.md` §0 引用。 |
| `S2-F05` | **MEDIUM（范围单基线表述与前端交互合同门禁边界）** | `docs/releases/v0.50.0-scope.md:7`；`REQ-0249` Spec §9、`REQ-0250` Spec §10 | 1. `v0.50.0-scope.md` 第 7 行仍写「活跃产品线为 `lucy-v0.42`，后续依次为 `v0.43.0` 与 `v0.45.0`」（`lucy-v0.42`/`v0.43` 已永久封存）。<br>2. `REQ-0249` §9 与 `REQ-0250` §10 涉及条件挂载前端插槽，须明确 S3 触及前端前补齐完整元素清单、Q1–Q6 评审与前台浏览器计时，若新增页内分页 Tab 或二级导航须另获委托人导航 IA 独立确认（清单第 21 条）。<br>3. 注：`inbox/` 历史评估报告中保留的「顺搭 `REQ-0214`」表述已由正式 Spec/Plan 取代，以正式 Spec 与 `REQ-0214` 解耦口径为唯一事实源。 | 修正 `v0.50.0-scope.md` 现行主线表述（且严守不手抄 Spec 阶段码/UAT 判定）；在 `REQ-0249` §9 与 `REQ-0250` §10 补注交互合同与导航 IA 独立确认门禁边界。 |
| `S2-F06` | **LOW（三台账阶段同步与终审回链）** | 3 份 Lucy Spec/Plan/Backlog、`docs/backlog/README.md`、`docs/plans/README.md`、`docs/README.md`、Moz `SPEC-006` 与 `project-moz/docs/specs/README.md` | `S2-F01`–`S2-F05` 全部原地闭环后，需将版本由 `v0.2-draft` 升为 `v0.2`，阶段由 `S0` 同步推进至 `S2` 并回链本终审报告；同时 `project-moz/docs/specs/README.md` 索引仍残留旧 `draft` 与 `US-021` 撞号表述。 | 双仓全量文档同步至 `v0.2` / `S2`（Moz `SPEC-006` 及 `project-moz/docs/specs/README.md` 同步为 `ready` 且清理旧 `US-021` 为 `US-024+`），统一回链本终审报告，严格保持「未获开发授权；禁止改运行代码」。 |

---

## 2. 落盘清单与核心治理项逐条核对

| # | 审查项 | 结论 | 核对依据 | 意见 |
| --- | --- | --- | --- | --- |
| 1 | 落位与命名（清单 #1, #9） | **通过** | `docs/specs/lucy-20261211-moz-*-spec.md` 与配对 `docs/plans/lucy-20261211-moz-*-plan.md` | 日期与 slug 严格成对一致，无版本号入文件名，台账号「无」 |
| 2 | 头部元数据、阶段码与中文状态词（清单 #3, #19, #20） | **通过** | 3 份 Spec/Plan 头部 `阶段: S2`、`状态: S2｜v0.2 终稿已确权...`；`docs/backlog/README.md` `S2｜`；`v0.50.0-scope.md` 不手抄阶段码或 UAT 判定 | 无禁用英文状态词，未越权写入「开发授权已获得」 |
| 3 | 闭口层级与作废句检查（清单 #11, #12） | **通过** | 3 份 Spec `## 闭口层级`（层级：功能合同；上线关系：本条收口不表示可上线） | 出口仅含本条功能合同与双态/局部故障隔离检查，无已作废状态句 |
| 4 | 核心流程伪代码（清单 #2） | **通过** | 3 份 Spec `## 核心流程（伪代码）` | 已覆盖模块开关检查、REQ-0200 鉴权顺序、ACL/行权裁剪、fail-closed staged 与新鲜度降级控制流 |
| 5 | 积木开关与故障隔离红线 | **通过** | `REQ-0248` SC-11/12、`REQ-0249` SC-13/14、`REQ-0250` SC-02/04/09/12 | 完整覆盖 `enabled=false` 零暴露/零注入/零轮询/零 UI 入口，以及动态关闭与对端宕机时已发布成品照常可读、新鲜度降级 `unknown`、健康探针零降级 |
| 6 | 安全与防洗白红线 | **通过** | `REQ-0248` §2 & SC-01–06；`REQ-0249` §2–3 & SC-01–10；Moz `SPEC-004`/`005`/`006`、`dw/lucy_bridge.py` | handoff 零凭据（`_FORBIDDEN_SECRET_EXACT` 递归扫描）零明细；publish 禁 `ods_`、staged 默认 fail-closed、`row_policy_preservation` 硬门闩与 D8 双主体审计无遗漏 |
| 7 | 导航 IA 与交互合同边界（清单 #13, #21） | **通过** | `REQ-0248` 交互合同豁免；`REQ-0249` §8–9；`REQ-0250` §10 | 不新增一级/二级导航，与 `v0.45.0` `REQ-0214` 彻底解耦；`S2-F05` 已明示前端插槽在 S3 动工前须补齐完整元素清单、Q1–Q6 与浏览器计时（若新增 Tab/导航则另走 IA 独立确认） |
| 8 | 受影响画像判定（4 画像，清单 #17） | **通过** | 3 份 Spec `## 受影响画像` | 均符合 `user-personas.md` §5.1 标准 6 列模板，无 `↓` 项，详见 §3 五问回答 |
| 9 | 架构对齐与总纲版本复核（清单 #24） | **通过** | 3 份 Spec/Plan 头部 `架构对齐`；核对 [`lucy-20261212-product-architecture-framework.md`](../roadmap/lucy-20261212-product-architecture-framework.md) §1 与 [`arch-decisions.md`](../governance/arch-decisions.md) | 严格对齐 `ADJ-004`（默认 `canonical` profile）与 `ADJ-005`（`data_` / `gov_` 6 类前缀白名单），不引入新 `lucy_*` 旧名，客户可见面全面去代号 |
| 10 | 最低充分夹具档与复用策略（清单 #23） | **通过** | 3 份 Spec `## 闭口层级` 与 Plan `## 验收` | `S2-F04` 已补齐 `lean` 档位、named volume 复用策略与 `scale-baseline.md` §0 引用 |
| 11 | Moz 故事号与对侧契约一致性 | **通过** | `project-moz/docs/roadmap.md`（v0.11 已占用 `US-021`～`US-023`）；`SPEC-004`/`005`/`006` | `SPEC-006` 明确顺延至 `US-024+` 无撞号；`S2-F02` 闭环后只读 SPI 与 `gov_staging_submit` 回调字段双仓 100% 兼容 |

---

## 3. 受影响画像评审五问（`user-personas.md` §6.1）

1. **本次变更触及哪几个画像的哪几个子面？依据是什么？**
   - **P1 问数方（问数面 ↑、报告面 ↑）**：开通增值模块后，授权用户可在问数现场经 `data_handoff_prepare` 移交上下文，并在新表上线后通过 `data_query_run` 获得带 `data_as_of` / `freshness_state` / `derived_from` 的可核对答复（`REQ-0248` SC-07/09、`REQ-0249` SC-09、`REQ-0250` SC-01/03/05）。
   - **P2 治理方（权限授权面 ↑、语义口径面 ↑）**：自动透传行权维度键（脱敏谓词值）、staged 默认 fail-closed、发布工作台血缘与 `L25-14` 行策略预填及防洗白硬门闩（`REQ-0248` SC-03/05/08、`REQ-0249` SC-05–08、`REQ-0250` SC-08）。
   - **P3 运维方（交付路径 ＝、运行观察面 ↑）**：默认 `enabled=false` 零暴露/零侵入，开启后双栈独立部署、有界超时与熔断隔离、D8 双主体审计与动态关闭不断已发布成品（`REQ-0248` SC-06/11/12、`REQ-0249` SC-03/10/11/13/14、`REQ-0250` SC-02/04/09/12）。
   - **P4 管理层（口径质量面 ↑）**：需求源头到加工成品全链路血缘与时效透明，且增值能力可独立开关售卖。
2. **每个被触及画像变更前后的可观察行为分别是什么？**
   - 变更前：问数缺宽表靠手工传表名与口径，易漏列裁剪与行权约束；加工成品回哺需手工重抄 overlay/Wiki；回答无法核对加工表物理刷新时间与血缘。
   - 变更后：未开启模块时 100% 保持原样零足迹；开启模块后，问数现场一键生成零凭据交接包，成品经 `gov_staging_submit` 幂等落 staged 并经防洗白门闩人工放行，查数自动透传物理新鲜度与血缘，对端故障或关闭开关均零影响主问数。
3. **判定为 `↓` 的行：补偿路径是什么、在哪个部署实况下可达、挂哪条验收编号？**
   - 三份 Spec 均无 `↓` 行。各画像仍提供保持 `modules.data_modeling.enabled=false` 或沿用手工提单/手动编辑工作台的完整逃生路径。
4. **是否触发 §4.4 的「最差口径」或「产品级复核」？结论是什么？**
   - 涉及多子面的 P1、P2、P3 均已分列判定且无 `↓` 子面，未触发产品级负向复核。
5. **是否存在未列出但实际受影响的画像（画像集漏检）？**
   - 核对完毕，无漏检。

---

## 4. 首发试点引擎选型与开线边界评估

核对 `project-moz/dw/engines.py:18–55` 现状：
- `postgres`：`supported=True`（`dbt-postgres`，已验证 `dw check p001`、`dw check p002 --from-ods`、`dw ingest-excel` 5 xlsx / 1,263 行、`dw ingest` API 增量入 ODS 及 Airflow 生产 `ads` 跑批）。
- `mysql` / `doris` / `starrocks`：全部为 `supported=False`（`planned`）。

**评估结论：强烈建议首发能力测试仅跑「PostgreSQL + Excel/API 外部入仓」，将 `E1`（Doris / StarRocks 原地建模）列为条件后置泳道。**
- **可行性**：`REQ-0248`–`REQ-0250` 与 `SPEC-006` 均基于中立 SPI 契约（`capabilities.v1` / `handoff.v1` / `publish.v1` / 只读状态与新鲜度），与底层 SQL 引擎解耦；PG + Excel/API 链路在 Moz 侧已 100% 实测通过，零引擎改造即可端到端跑通 `I0 → I1 → I2 → I3` 双态验收。
- **覆盖边界**：完整覆盖「积木开关零足迹、问数现场移交、Excel/API 受控入仓与 PG 加工、行权防洗白门禁、staged 审批热重载、新鲜度与血缘透传、动态关闭与故障隔离」全部 `v0.50.0` 能力测试目标；**不覆盖**「主数仓为 Doris/StarRocks 时的同引擎原地建模与跨表 Join」。
- **风险与触发条件**：若同步拉起 `E1`，将引入 `dbt-doris`/`dbt-starrocks` 驱动适配、五门禁方言兼容与测试容器维护成本，显著拉长首个闭环周期并增加 `dw/cli.py` 与 `dw/engines.py` 合入冲突面。建议仅在 **① PG + Excel/API 能力测试端到端跑通，或 ② 明确签单/试点客户主数仓为 Doris/StarRocks 且存在原表同引擎 Join 硬需求** 时再触发 `E1`。

---

## 5. 终审结论与后续动作

- **S2 终稿确权结论**：`REQ-0248`、`REQ-0249`、`REQ-0250`（`v0.2`）与 `project-moz` `SPEC-006`（`v0.2`）全部发现项已原地闭环，源码契约、安全红线、积木开关、架构对齐、四画像与双仓机器门禁全部通过，**正式推进至 `S2`（终稿已确权）**。
- **授权边界**：2026-12-22 委托人通过《Gate G0 委托人决策单》明示批复：**按推荐方案放行 S3 第一波（`M0` 契约 Schema + `I0` Moz `SPEC-006` + `I1` Lucy `REQ-0248`），首发试点引擎拍板为 PostgreSQL + Excel/API（暂缓 `E1` Doris/StarRocks）**；`REQ-0248` 已推进至 `S3`（开发授权已获得），`REQ-0249`（`I2`）与 `REQ-0250`（`I3`）继续保持 `S2` 待第二波授权。
