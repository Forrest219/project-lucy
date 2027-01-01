# REQ-0375：指标发现的搜索匹配、规范来源失败提示与仅表达式绑定可查性缺陷

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0375` |
| 类型 | `缺陷`（主路径准确率：指标发现命中、失败可诊断性、可查性诚实披露） |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S0`（无独立 Spec；开立后镜像主 Spec 阶段） |
| 目标版本 | `v0.46.0`（2027-01-01 委托人裁定放入 0.46 缺陷通道修复，不新增功能 Spec；0.46 范围单与需求台勘误须另行同步，见「授权边界」） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。委托人已裁定本组缺陷放入 0.46 修复，但尚未完成问题复现、基线取证、终稿确权与开发授权。0.46 现有独立功能 Spec 已超容量提示线，本条按缺陷通道处理，容量须与 REQ-0198 的 8 人周预留分列，不得挤占其必验能力。未经授权禁止修改运行代码 |

## 来源与背景

- 任务：2027-01-01 委托人要求评审指标模块，核对其与 MCP 问询的连通，并以 1、2、3 轮问答准确率为约束，不得降低准确率和体验。评审报告见 `metric-module-review.md`（会话产物，未入仓库）。
- 证据（均为**源码已读**，尚无现场复现，证据等级＝源码推断）：
  - **A. 搜索匹配单向**：`webui/server/proxy/metric-tools.ts` 的 `scoreMetricMatch` 只判断“指标名／同义词／ID 包含 query”，无反向包含，无分词。用户整句如“上月华东净收款”无法命中同义词“净收款”，依赖 Agent 先提炼关键词。
  - **B. 规范来源解析失败无提示**：`resolveAuthorizedCanonicalMetricSource` 在命中 0 个或多于 1 个规范源时返回空，响应只带原始 `measure_ref`，无 `query_measure_ref`，也无修复提示，Agent 只能猜源名。
  - **C. 仅表达式绑定可查性未披露**：`shared/metric-schema.ts` 允许仅有 `expression.sql`、无 `measure_ref` 的指标进入 `bound`。`lucy_query` 只消费语义层度量，此类指标无可执行路径，却不带 `queryAllowed:false`，可能诱导 Agent 自写 SQL，口径漂移。
- 反证与待核：以上均未实测。若实测 A 的命中由 Agent 侧关键词提炼稳定补足，则降级或关闭 A；若 C 的 `metric_get` 已被其他门闩阻断，则关闭 C。
- 决定：`待证`。先在隔离环境复现并取得现有指标问答用例的 1、2、3 轮基线，再决定转 Spec 或关闭。

## 任务与依据

- 用户故事：消费侧纯 MCP Agent 用业务口语问指标，应在第 1 轮命中口径并给出可查来源，不多花往返，也不因失败后猜源而答错。
- 主路径：`metric_search` → `metric_get` → `lucy_query`。本条只改善发现与披露，不改变查数引擎、ACL 与行策略。
- 依据：[愿景](../../governance/vision.md) §1、§5、§6；[REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md) 指标只读发现；[REQ-0372](REQ-0372-string-filter-prefix-and-between-contract.md) 规范来源输出（本条 B 项为其遗留边界，不重开已收口范围）。
- 保留：单绑定模型、现有响应字段、`bindingHealth` 与 `queryAllowed` 既有语义。
- 推迟：多绑定与组件指标（0.47 迭代优化，不入核心分母）；`lucy_query` 反向提示与歧义标记（另立条目）；类型与粒度校验、evals 联动。
- 用户画像：新 Spec 须按 [`user-personas.md`](../../governance/user-personas.md) 四画像判定，并含纯 MCP 用户与无指标目录老客户的“合法用户仍可用”验收。

## 期望方向（非实现承诺）

- A：匹配改为双向包含并加入简单中文分词，同义词精确命中优先，不改变已有高分结果的相对顺序。
- B：规范来源无法唯一解析时，响应显式标注原因与修复提示，不静默缺字段。
- C：仅表达式绑定返回明确的不可查标记与原因，不引导自写 SQL。
- 验收：1、2、3 轮命中率不低于基线，平均往返数不增加，`metric_search` 热读耗时与响应字节不劣化，无指标目录或纯 MCP 路径零影响；将指标类问答基线用例沉淀进 `config/evals/` 并登记用例 ID，供 `v0.50.0` 的 [REQ-0243](REQ-0243-metric-flywheel-evals-and-feedback.md)（`verified_queries` 只读校验）直接复用，不另占功能 Spec 容量。

## 非目标与边界

- 不做多绑定、组件指标、`lucy_query` 反向提示、歧义标记（见评审报告第 4–6 节，另立条目）。
- 不新增指标页面、菜单或页内 Tab，不触发导航 IA 变更。
- 不改 KTX 源码，不改变语义层执行与 ACL。
- 没有基线不得合入搜索匹配改动。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- [指标能力路线图](../../roadmap/lucy-20270101-metric-capability-roadmap.md) · 后续复用 [REQ-0243](REQ-0243-metric-flywheel-evals-and-feedback.md)
- 配对 Spec / Plan：待立项
