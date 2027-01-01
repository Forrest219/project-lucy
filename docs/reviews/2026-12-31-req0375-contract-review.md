# REQ-0375 配置作者合同复审

[需求](../backlog/entries/REQ-0402-ops-authoring.md) · [范围单](../backlog/ops-authoring-0461-scope.md) · [Spec](../specs/lucy-20261231-ops-authoring-spec.md) · [Plan](../plans/lucy-20261231-ops-authoring-plan.md) · [UAT](../qa/uat/suites/req0375-ops-authoring/suite.md) · [原 S2](2026-12-31-req0375-s2.md) · [开发审查](2026-12-31-req0375-cr.md)

## 基线和职责

基线 `e5daa9d22`，分支 `feat/req0375-ops-authoring`。委托人授权 Codex 先行评审，再交 Kimi CLI 2.11.1 三轮评审并定稿。每轮以独立非交互会话只读检查当轮的需求、范围单、Spec、Plan、UAT 三件、开发审查和制品、准备、预览源码片段。源码核实与最终裁决由 Codex 负责。未改运行代码，未运行 Docker、真实宿主或 MIP。

## 自审

- 用户的成功条件是干净宿主收到完整业务请求后首轮自动使用配套能力。服务端复核直接预览无法独自证明宿主会主动起草。分别记录并判定两条路径。工具 [schema 示例](../../webui/server/ops/authoring-prepare.ts#L429) 已含原订单公式，故在 SC-01 增加异表、异字段和净额盲测，保留订单原题及其缺分母负控。
- [预览入口](../../webui/server/ops/ops-batch.ts#L531) 与 [绑定](../../webui/server/ops/authoring-preview.ts#L1128) 要求最终候选一次复核。消除伪代码的重复调用和提前落审计歧义，区分计划、审计和配置写入。补入 R 身份，分别覆盖只读语义复核、关联草稿与拒绝写入。
- 依 [工具投影](../../webui/server/ops/ops-tools.ts#L142) 区分注册表描述与处理器输入 schema。Plan 标明 B0～B5 的证据缺口，夹具固定基线、宿主及模型，禁止将开发回归当作验收。

## Kimi 第一轮 · 退回

1. 接受恢复歧义。将历史版本预览与已受理操作中断恢复分开，前者复核，后者不重新生成。
2. 接受聚合规则须唯一，保留[现有布尔语义](../../webui/server/ops/authoring-prepare.ts#L2256)。全拒优先，非全拒的结果只要未全部就绪即 partial 为真，只有分项状态不一致时顶层状态才是 partial。
3. 采纳换版判定补充。审计列改名建议不采纳，[入库映射](../../webui/server/ops/authoring-audit.ts#L197) 已将 elapsed_ms 转为 duration_ms。历史 S2 记录保留，复审以新修订登记。
4. 采纳[候选和版本合并限额](../../webui/server/ops/authoring-prepare.ts#L889)与预览审计降级码统一。

## Kimi 第二轮 · 退回

1. 已补 [v2 核验顺序](../../webui/server/ops/authoring-preview.ts#L1231)、错误码与有效对照镜像切换。规则摘要[包含源修订](../../webui/server/ops/authoring-engine.ts#L286)，真实换版与逐字段单测分别取证。
2. 已补[材料归属](../../webui/server/ops/authoring-prepare.ts#L788)、[发现条数](../../webui/server/ops/authoring-prepare.ts#L1822)和[响应信封](../../webui/server/ops/authoring-prepare.ts#L2279)边界。输入分项合法不能保证总量或输出合法。保留原限额，任一超限整批拒绝。
3. 依 [语义](../../webui/server/ops/authoring-preview.ts#L537) 与 [Wiki](../../webui/server/ops/authoring-preview.ts#L631) 的恢复分支补齐参数、待核与降级路径。用例 04 增加认领后中断、重启与原操作续办。

## Kimi 第三轮 · 退回定点修订，修订后可冻结

| 发现 | 最终裁决及复核依据 |
|---|---|
| 单制品镜像不能接受其他修订 | 采纳测试隔离要求。用例 11 限定对照镜像清单，各构建只信任自身有效制品。由不同镜像先后生成与消费计划，不给[候选加载器](../../webui/server/ops/authoring-artifact.ts#L11)增加多摘要开关。缺有效生产者即 BLOCKED |
| 怀疑发现条数未校验 | 未采纳缺陷判定。评审片段仅含末端封装，完整处理器在[依赖处理前后](../../webui/server/ops/authoring-prepare.ts#L2154)均调用 enforceFindingLimits，逐项与整批分别拒绝。保留 14 的上下界测试及上游不截断验证 |
| 历史恢复动作与摘要缺细则 | 采纳。对照[语义输入](../../webui/server/ops/ops-tools.ts#L203)、[Wiki 输入](../../webui/server/ops/ops-tools.ts#L315)、[双 profile 投影](../../webui/server/mcp/tool-profile.ts#L165)和[载荷摘要](../../webui/server/ops/authoring-preview.ts#L121)补键名、步骤子集与零起草判据。版本引用本身不能证明历史内容已复核 |
| 模型别名漂移 | 采纳。报告记录别名、实际返回标识及完整脱敏首轮轨迹，不以补跑覆盖首次结果 |

## 定稿裁决

Codex 核对以上修订和源码后，将文档合同定稿为 v0.4。第三轮原判为定点退回，未追加第四轮或将其记为 Kimi 无条件通过。保留原 S2 与授权历史，S4.1、NOT RUN、mip linked 不变。仅文档定稿，不作功能放行。

恢复验收时还须实测历史原文差异与零起草、独立镜像换版、制品运行期变化、离线等价和双宿主首轮。特别是[引擎修订与摘要](../../webui/server/ops/authoring-engine.ts#L282)在模块加载时取得，[工作线程](../../webui/server/ops/authoring-worker.ts#L95)另读文件。二者不能直接证明进程启动后制品损坏时既有 v2 计划的新提交会被拒绝。须在隔离故障组单独取证，保留同键成功重放对照。
