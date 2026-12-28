# 自动 Join Graph 推断与辅助标注 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划 / v1.0 |
| 日期 / 功能编号 | 2026-12-27／REQ-0116（P1，v0.46.0 AI-W2；2026-12-28 自 v0.45.0 推迟） |
| 状态 | S4.2｜v1.0 本地镜像保留主表行，[最新执行语义复测](../qa/uat/suites/auto-join-inference/runs/2026-12-27-s5-retest.md)在首次发布后真实 Agent 验收仍未通过，[实现复核](../reviews/2026-12-27-req0116-implementation-review.md)，验收结论见测试台 |
| 授权边界 | 2026-12-27 委托人明确要求按 Spec 拆分多 Agent 分批推进至 S5 并提交，范围限本合同实现、验证与本地提交 |
| S2 终审 | [独立终审 READY](../reviews/2026-12-27-req0116-s2-independent-review.md) |
| 架构对齐 | 治理面 §2 · 治理面 §3 · AUTH-02 |
| 验收 | [Spec](../specs/lucy-20261126-auto-join-graph-inference-spec.md) SC-01–SC-10 · [UAT](../qa/uat/suites/auto-join-inference/suite.md) |
| 依赖 | [REQ-0199 D6](../specs/lucy-20261225-req0199-ai-data-pruning-and-profiling-spec.md) · [多表门闩](../specs/lucy-20261107-source-ambiguity-gate-spec.md) |

## 开工前置

1. 独立复核 Spec 与 Plan、声明的各项治理边界及对应测试台。完成终审后登记 S2，再按委托人本次指令登记 S3。
2. 核实工作树、目标 main、依赖及 REQ-0199 只读契约。缺少真实画像时按 SC-10 保留联验缺口。

## 目标与工作分解

按 [AI 飞轮路线图](../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md) `P1-4b` 在表详情原有「关联」页签补充有依据的推荐和重复汇总风险提示。不开导航、不改 KTX 源码、不自动发布。以下任务使用独立工作树，外部画像未接通时保留该项联验为未测。

| 任务 | 改动及约束 | 出口 |
|---|---|---|
| T1 推断与证据 | `webui/server/join-inference.ts` 解析显式外键、受限成功审计、同型命名。按声明及可选净表画像判断方向与风险，跳过非唯一身份、复合键、隐藏字段。覆盖归一排序、上限与缺失证据 | SC-01、02、03、08、10 单测 |
| T2 服务与写入 | 管理 API 登记于 `webui/server/index.ts` 和 `webui/docs/03-api-spec.md`。采纳通过 `writeSourcePatch` 内部唯一发布锁重新计算候选、版本和补丁，复用审计。忽略和保留候选单独持锁增量写 `ignored-joins.json`，读取合并历史拒绝，避免旧 PUT 整表覆盖。故障须保留真实状态 | SC-03、04、05、09 API |
| T3 页面 | `TableEditor.tsx` 关联区复用现有控件，显示依据、关系、风险、忽略、采纳、状态和刷新，防翻译、无原始 SQL，保存提示前往发布工作台。推荐故障保留人工入口 | E1–E9，SC-04、07、08 前台 |
| T4 联验 | 先跑 Day-0，后跑全套。外键需证明真实生成或导入路径，测试桩只计单测。同连接合法单表、已发布多表、未发布边、未暴露列、跨连接及故障对照；保留首败、修复与重测 | SC-01–SC-10，UAT 跑次和审查记录 |

## 验收

- 复用专属隔离 Docker `lean` 卷，小批量自建数据，参见 [档位定义](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。显式项目名、端口与独占可写卷，验后 down 保留卷。首次可跑后先核候选、采纳、发布、MCP 可用及合法权限变更。
- Vitest 覆盖算法、可靠失败、路由、配置审计、引用、并发和界面。执行 TypeScript、`lint:design-system`、`lint:terminology`、`lint:spec-docs`、`lint:e2e-ledger`。候选 `809222da3` 提取了共享的字段暴露代次加载函数。按实际差异升为 `linked`，必须关联[问询性能套件](../qa/uat/suites/mcp-inquiry-performance/suite.md)受影响场景，保留 AJ-06 同身份纯 MCP 对照。
- 核验候选提交、镜像摘要、配置和身份。正式跑次写入 [套件](../qa/uat/suites/auto-join-inference/suite.md) 的 runs，同时更新 INDEX。缺前台计时、发布后纯 MCP 对照或真实画像联验保留缺口。

## 浏览器验证

- 路由：/catalog/:conn/:schema/:table
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 风险及恢复

审计读取限量限时，无法可靠解析就跳过。歧义键禁止采纳；版本冲突要求刷新。保存未激活须保留发布入口。发布失败按既有恢复流程核对执行代次与业务可查，不直接修改发布状态。不得将提示风险等同于消除重复汇总。

## 完成定义

自动化回归与真实 WebUI、API、纯 MCP 验收通过，有证据才按治理规则推进 S5。功能收口不代替版本门禁。

## 候选 B 返工与复验

[联验记录](../qa/uat/suites/auto-join-inference/runs/2026-12-27-aj-b.md) 中的提前生效与裁剪漏检均须回归。按 Spec D4.1，保存时仅追加表级私有草稿，发布前检验两端引用并复核摘要，只有在手动发布协调锁和查询停止窗口内转换。对照查询须保持同一代理、数据与题目，保留失败与回退审计。工作台须覆盖无确认摘要、陈旧摘要、其他上传已扫描相同草稿、索引返回失败及执行抛错。
