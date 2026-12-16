# REQ-030-113／114 推进至 S5 多 Agent 并行执行 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 执行编排 Plan / v0.8 |
| 日期 / 功能编号 | 2026-12-14 / P1-92（REQ-030-113）· P1-93（REQ-030-114） |
| 撰写人 / 委托人 | KSXC / xingchen |
| 目标版本 | v0.45.0 · 不入核心分母 |
| 阶段 | S4.1 |
| 状态 | S4.1｜v0.8 授权链完整。Lane A 完成（零字段改写注入来源、复合键不合并同名、别名保真、规范化幂等；单测 11/11）；Lane C 完成（seed／真值 7／2／3／3）；G1 Day-0 18/18 PASS；**G2 协议面 17/18**（QAN-02／04／06 全过；唯一 FAIL＝QAN-04c 联接语义发现）；Lane B 完成（任务注册＋管理 CRUD＋proxy 接线，冒烟 8/8 PASS，`51b88812`）；镜像重建 #1（011a9c02）／#2（4a4e47ec）／#3（51b88812）已用满预算；QAN-07 原生宿主／QAN-08／QCD 正式判定／MIP pr 档待跑；套件 NOT RUN。 |
| 授权边界 | 2026-12-14 委托人明示批准 G-DEV-113／G-DEV-114、G-UAT 跑次与 G-BUILD（≤3 次，台账管理）。098 的既有授权与三轮额度不外推；其复跑、JOINT 与 S5 判定不在本 Plan 范围。 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-04 · AUTH-05 |
| 环境与复用 | Docker lean，复用 named volume，独立项目名；仅自建小批量隔离夹具，不改写 098 原表与既有跑次。 |
| 验收 | [113 SC-01–08](../specs/lucy-20261214-query-argument-normalization-spec.md) · [114 SC-01–08](../specs/lucy-20261214-query-context-delivery-spec.md)；两条主线独立判定、独立登记，不合并 PASS；≠ 可上线。 |

## 纳入范围与依赖

| 对象 | 关系 | 在本 Plan 中的处理 |
|---|---|---|
| REQ-030-113／114 | 主线 | Lane A／B 实现＋各自套件收口至 S5 |
| 共享夹具与 seed 扩展 | 上游（两套件 Day-0 的前置） | Lane C：o-10、C／C_only、D、E、任务绑定 S／T／W 与 F1–F4 控制 |
| 机器判定校准 | 上游（QAN／QCD 机器判定；114 的 02b／05h 交叉核对 C6-9–C6-12） | Lane C：含 [098 校准表](../qa/uat/suites/context-content/cases.md#判定器校准)的正反合成回执；只校准，不跑 098 正式题 |
| [UAT-MIP（REQ-030-099）pr 档](../qa/uat/suites/mcp-inquiry-performance/cases.md#执行顺序与触发档映射) | 强相关（两套件 `mip linked`，跑次缺失不得收口） | Lane D 执行 pr 档并出基线对照；REQ-030-099 自身的 S5 判定不在本 Plan |
| 原生宿主与 114 分块能力 | 上游环境门禁 | G0 预检：`kscc`／Kimi Code 原生 MCP 验活；114 需 `lucy/contextBlocks` v1 能力或经 08b 验证的专用连接；不可证记 BLOCKED |
| [REQ-0252 单一工具注册表／去代号](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) | 协调项（非硬依赖） | 两 Spec 已按「工具名按当前会话公开名称解析」对齐且不新增工具；若其在窗口内落地，重核工具名绑定与协议字段登记，不阻塞开工 |
| [REQ-030-098 联合验收](../qa/uat/suites/context-content/cases.md#联合验收与证据归属) | 下游消费（不在范围） | 113／114 独立报告按其「联合验收与证据归属」登记归属；098 复跑、JOINT 与 S5 另判 |

## 当前基线（2026-12-14，已核实）

| 主线 | 阶段 | 已核实现状与缺口 |
|---|---|---|
| **113 查询参数推断** | S2 | `inferSingleSourceQueryArgs`（`webui/server/proxy/mcp-proxy.ts:2214`）已做部分限定；调用点 `:8223` 仅在 `normalizedCount>0` 才应用（合同要求零字段变化也注入来源）；按 `sourceName` 去重会把缺连接时的跨连接同名合并为单一候选（合同要求保持两候选）；`explicit_table_required:<empty>`／`ambiguous_field` 错误载体已存在（`acl.ts:5966`／`query-guardrails.ts:408`） |
| **114 附带交付** | S2 | `contextTask`／`contextTasks`／`businessContext`、B／N／D 预算（8192 字节／2 份／500ms）与 `lucy/contextBlocks` 能力协商均未实现；08a／08b 旧客户端对照未建 |

## 目标

把 113、114 各自独立收口到 S5（功能合同收口）：同一冻结构建上先由 Lane A 落地来源推断与歧义修复，串行交接后由 Lane B 落地附带交付与预算，Lane C／D 与实现并行备齐夹具、判定器与性能档。两条主线独立判定、独立登记：禁止以任一通过替代另一条，禁止更换样本掩盖失败。

## 开工前置

1. **授权门**：G-DEV-113／G-DEV-114、G-UAT、G-BUILD 逐项由委托人明示；未明示的 Lane 不开工，Lane C 与编排不受限。
2. **冻结物**：`gitDirty=false` 构建摘要、镜像摘要、两套 UAT 的夹具哈希与独立真值（7／2／3、已签收 4、比值 1.5）、身份与策略代次、宿主与显式模型。
3. **判定器与 seed 先行**：QAN／QCD 机器判定先经缺证与错误样本校准（正反回执逐行核对），再跑正式题；历史单测不得替代新判据。
4. **台账纪律**：并行进度只记 `inbox/` 草稿；测试台／e2e-ledger／Spec 头部终态句由 Lane E 统一落盘。

## 并行 Lane 与写入范围

| Lane | 角色 | 写入范围（互斥） | 交付物 | 出口门禁 |
|---|---|---|---|---|
| **A · 113 注入面** | 实现 113 合同 | `webui/server/proxy/mcp-proxy.ts` 推断段（`inferSingleSourceQueryArgs` 及其调用点、歧义拒绝与修复示例构造）；`webui/server/__tests__/query-source-inference.test.ts` | 零字段改写也注入来源、缺连接跨连接同名不合并、规范化幂等、显式路径不受扰的定向单测；显式基线样本 | 单测全绿＋113 Day-0（[QAN-01／03／05](../qa/uat/suites/query-argument-normalization/cases.md) 及合法恢复）PASS 后移交 proxy 文件 |
| **B · 114 附带交付** | 实现 114 合同 | `webui/server/proxy/mcp-proxy.ts` 响应装配段（`contextTask` 校验、`contextTasks`／`businessContext` 生成、B／N／D 预算、能力协商）；新增 114 单测文件 | 08a 旧报文逐字节对照、08b 分块解析回放、预算边界样本 | 08a／08b 对照 PASS＋114 Day-0（[QCD-01／03／05](../qa/uat/suites/query-context-delivery/cases.md) 及合法恢复）PASS |
| **C · 夹具与判定器** | 测试基建 | `scripts/uat/seed-context-default.mjs` 扩展（o-10、C／C_only、D、E、任务绑定 S／T／W、F1–F4 控制）与 QAN／QCD 判定器脚本及单测 | 扩展 seed 与独立真值；校准回执（含 C6-1–C6-12 正反合成轨迹） | 校准全绿后才允许跑正式题；不改 098 原表 |
| **D · MIP 与基线** | 性能档 | 不改产品代码；按 UAT-MIP pr 档出跑次 | 两套件 `mip linked` 关联跑次与基线对照 | PR 档为合入前置；链接缺失或未跑不得收口；版本候选再跑完整 MIP |
| **E · 协调与登记** | 候选与台账 | 台账终态（INDEX／e2e-ledger／scope／Spec 头部）只允许本 Lane 写入 | 冻结候选、开关记录、清理回执 | 双 Lane 回执齐＋指纹一致才合流；未合流不登记测试台判定 |

**共享文件串行交接**：A、B 同触 `mcp-proxy.ts`。A 的推断段合入并回归后，B 才开始改响应装配段；交接时由 E 复跑两组单测确认无回归。夹具、判定器、性能 Lane 与实现并行，不占 proxy 文件。

## 执行顺序与门禁

| 门 | 内容 | 前置 |
|---|---|---|
| **G0** | 基建就绪：seed 扩展真值核对、判定器校准全绿、宿主与 114 分块能力预检 | Lane C 交付＋宿主预检 |
| **G1** | 113 实现＋单测＋Day-0（真实 /mcp 固定报文） | G-DEV-113＋G-UAT |
| **G2** | 113 全表 QAN-01–08＋PR 档 MIP（合入前置）；B 接管 proxy 段 | G1＋G-DEV-114 |
| **G3** | 114 实现＋08a／08b＋Day-0→全表 QCD-01–08＋PR 档 MIP（合入前置） | G2 |
| **G4** | 113／114 各自独立收口报告→测试台分别登记 S5 | G3＋清理回执 |
| **G5** | 向 098 移交两份收口证据（复跑、JOINT 与 098 S5 另判，不在本 Plan） | G4 |

**镜像重建预算（G-BUILD ≤3）**：#1＝G2／G3 之间集成候选（A＋C 合流后冻结）；#2＝Day-0 或校准失败后的修复重冻；#3＝收口固化候选。每次重建记录原因、对应差异与受影响重跑面；候选变更重冻受影响项。

**失败处理**：Day-0／全表 FAIL 返工回对应 Lane，记账不重置；宿主能力不足记 BLOCKED 不降级；缺下游执行证据不能推断零执行；禁止更换样本掩盖失败。一条主线的 FAIL 不阻塞另一条主线，但阻塞 G4 对应项登记。

## 合流与收口

- 合流核对（E）：两条实现 Lane 写入范围无交集、单测与回执可复算、指纹一致；两份报告分别落各自套件 `runs/`，报告头记录构建、模型、配置、身份、策略、数据与规则指纹。
- 证据红线：保留脱敏请求、实际执行参数、身份代次、审计关联键、SQL 真值、响应指纹、首尝试与恢复；禁止存放令牌、正文及原始敏感参数。
- 归属登记：113／114 的证据按 [098 联合验收与证据归属](../qa/uat/suites/context-content/cases.md#联合验收与证据归属)区分服务端、宿主与用户结果；两套件的扩展表与 098 原表分别取证，不因 7／2／3 相同混算。

## 验收

| 主线 | S5 准入 |
|---|---|
| **113** | QAN-01–08 每子项全过（每分支 ≥3 次、逐样本列值）＋PR 档 MIP（合入前置，链接带 `UAT-MIP` 标识）＋落盘跑次＋清理完成；测试台登记 `PASS` 后推进 |
| **114** | QCD-01–08 全过（02a／02b、05a–h、07b–h 必做；正常组与受控降级组分列）＋PR 档 MIP（合入前置，链接带 `UAT-MIP` 标识）＋落盘跑次＋清理完成 |

## 完成定义

两条主线各自测试台登记为 S5（各自判定，不合并 PASS）；e2e-ledger、INDEX 同步更新；镜像重建台账与清理回执齐；`lint:spec-docs`／`lint:e2e-ledger`／`lint:uat-verdict` 在新增条目上无新增违规。**≠ 可上线；≠ 发布取证。** 098 的复跑、JOINT 与 S5 另判。

## 风险与回退

- **共享文件冲突**：串行交接＋E 复跑两组单测；冲突超过一次即改为「A 全量合入→B 开工」的完全串行，不并行改 proxy。
- **宿主与分块能力**：原生 MCP 能力或 114 分块支持不可证时记 BLOCKED，不静默换宿主；换宿主须另批并重冻对照。
- **依赖漂移**：REQ-0252 注册表或 MCP 总纲在窗口内落地时，重核工具名绑定、协议字段登记与 `contextTask`／能力协商的声明位置，差异回写两份 Spec 后再继续，不阻塞已冻结样本。
- **误发与撤权**：114 对象误发立即停附带、失效缓存并回查审计；113 误选同名来源立即停用新增推断、恢复原显式路径；回退后以合法、拒绝、恢复三类样本复测并保留失败证据。

## 执行台账

| 日期 | Lane／门 | 进展 | 证据 |
|---|---|---|---|
| 2026-12-14 | 授权 | 委托人批准 G-DEV-113／G-DEV-114／G-UAT／G-BUILD ≤3 | 本文件 v0.2 状态行 |
| 2026-12-14 | Lane A | 注入面修复落地：零字段改写也注入来源（调用点改判据）、候选改「连接＋schema＋规范名」复合键不合并同名、`as`／`name` 输出别名保真、未知函数表达式整条走原验证、规范化幂等与计数校准 | `webui/server/proxy/mcp-proxy.ts`＋`webui/server/__tests__/query-source-inference.test.ts` 11/11 PASS；`npm run typecheck` 绿；kx-acl 50/50、source-ambiguity／bind-guard 57/57 回归通过 |
| 2026-12-14 | Lane C | `scripts/uat/seed-query-argument-fixtures.mjs` 落地：A（10 行＋待处理分段＋W 度量）、B（o-1＋独有列＋覆盖说明）、第二隔离连接 qan-c-db 上的 C／C_only、D、E、七类身份＋配送行域（setup-wizard 双段确认）、Wiki／双 Skill 原通道；truth 7/2/3/3；隔离栈 `-p lucy-qan-uat`（WebUI 56176／MCP 58881） | `inbox/uat-qan-2026-12-14/seed-qan-evidence.json`（nonce 238863ec，failedSteps 无）＋ 0600 `tokens.json` |
| 2026-12-14 | G0 烟测 | 协议级探针 10 项：a_infer＝8／a_explicit＝8／a_segment＝4／ab_ambiguous 拒绝并列 A・B／ab_explicitB＝1／ac_c＝4／row_infer＝5（行策略生效）／row_effective＝3；单源推断＝Lane A 端到端验证通过 | 同上 evidence `probes` |
| 发现 | G1 待判 | `ac_conly_wrong_conn`（demo-mysql ＋ C_only 显式目标）未按 QAN-04b 预期在 ACL 拒绝，而是进入语义度量解析（按名解析疑似忽略连接）；全表 QAN-04b 判定时归因 | evidence `probes.ac_conly_wrong_conn` |
| 2026-12-14 | G2 | 协议面 17/18：QAN-02 全过（裸／限定／name+expr 对象／别名 cnt 经对象形态／中文条件聚合／分段 3＋输出别名排序）；QAN-04a 不合并（缺连接→`connection_required` 参数错误如实记录，指定连接 7≠4 证明）、04b 三态全过；QAN-06 全过（date_format 显式／裸一致、含点字符串、非法表达式与未知函数原验证不重写）；**QAN-04c 发现**：one_to_one join 未按 inner 限制 A 侧行集（7 非 1），B 字段经联接可取（1）——归因待 QAN-04c 判定 | `inbox/uat-qan-2026-12-14/runs/2026-12-14-qan-fulltable.md`＋`fulltable-evidence.json` |
| 学习 | G2 | KTX sl_query 边界：临时表达式度量必须为**字符串**且**非限定列**（由 sourceName 绑定，`as` 内联别名不支持——别名走对象 `name` 字段；对象度量须 name+expr 成对）；对象 expr 内限定列可用 | 全表 evidence `qan02.alias_cnt_7`／`qan02.conditional_chinese_agg_2` |
| 2026-12-14 | G-BUILD | 镜像重建 #2：字符串分词器候选＝`4a4e47ec` | `docker compose build lucy` |
| 2026-12-14 | Lane B | 地基落地（63a3c1c8）：任务注册存储（content root semantic-tasks/<conn>/<source>.tasks.json，异步 fs/promises 过 sync-io 门禁）＋管理 CRUD（GET/POST/DELETE /api/admin/semantic-tasks/:conn/:source/:taskId，同版本重复 409、发布校验整批拒绝、撤回 404）＋预算/目录纯函数（B=8192 增量字节口径修正、N=2 去重、整份省略不截断、目录仅五字段）；API 文档已登记 03-api-spec；单测 7/7 | `webui/server/proxy/context-delivery.ts`＋`webui/server/admin/semantic-tasks.ts`＋单测 7/7；typecheck/spec-docs/sync-io 全绿 |
| 2026-12-14 | Lane B | proxy 接线完成＋冒烟 8/8 PASS（51b88812，镜像 #3 重建）：initialize 能力捕获（lucy/contextBlocks v1，双会话 id 侧存储）；contextTask 校验（context_task_invalid）＋剥离（不传 KTX）；query 成功→businessContext（语义度量 W 正文＋版本指纹，增量字节 B 预算，N=2）；read_source 无任务/未知→contextTasks 目录块、有效任务→正文不返回目录；未知任务降级、无能力客户端不投递、撤回后降级——全部实测 ✓ | `scripts/uat/run-qcd-smoke.mjs`＋`inbox/uat-qan-2026-12-14/qcd-smoke-evidence.json`（nonce 238863ec） |
| 发现 | QCD | 治理发布/撤回走内容根 tasks.json 直存——Spec 的「发布时检查引用可见性/对象类型」由 proxy 消费侧逐对象复核承担（本切片已实现 semantic/wiki/skill 三类读取＋ACL）；撤回后旧标识判 unknown 与 absent 同义 ✓ | smoke evidence |
| 待办 | QCD | QCD-02（目录边界/组合任务归因）、QCD-03（交替身份/撤权）、QCD-05（预算异常）、QCD-06（反事实）、QCD-07（宿主联合）、QCD-08（旧客户端/MIP）——正式判定跑次 | — |
| 2026-12-14 | G1 | Day-0 18/18 PASS：QAN-01 显式首查 7／零字段改写→推断 7／幂等重提交 7／分组已签收 4・待处理 3／语义键 2；QAN-03 双源首轮拒绝列 A・B 且零下游、按候选 JSON 示例原样重放得 7；QAN-05 权限回收 `table_forbidden`、撤销后裸查推断存活 A＝7、恢复后新代次重提 B＝1、双源歧义恢复、行域 4／零泄露 | `inbox/uat-qan-2026-12-14/runs/2026-12-14-qan-day0.md`＋`day0-evidence.json`（nonce 238863ec） |
| 2026-12-14 | G-BUILD | 镜像重建 #1：Day-0 集成候选（Lane A＋修复示例，gitDirty=false）＝`011a9c02` | `docker compose build lucy`（project lucy-qan-uat） |
| 待办 | G2 | QAN-07 原生宿主自然题（需 kscc／Kimi Code 会话）；QAN-08 待 Lane B 后重跑＋MIP pr 档；QAN-04c 联接语义归因 | — |
| 待办 | 收口 | 113 修复 QAN-04c 后重跑；114 补 QCD-02／03／05／06／07／08 正式判定；两套件跑次落 `docs/qa/uat/suites/*/runs/` 并登记 INDEX；清理回执归档 | — |
