# REQ-0357 受限目录中按业务问题发现授权候选来源 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | `REQ-0357` |
| 台账号 | 无 |
| 验收夹具 | [lean](../qa/uat/suites/req0357-business-source-discovery/fixtures.md) · 复用已有具名卷，小批量自建隔离数据（2C/4Gi 起步） |
| 目标版本 | v0.45.1 |
| 独立终审 | [专题终审与阻断项复核](../reviews/2026-12-29-agent-inquiry-v0451-s2-independent-review.md) · 2026-12-29 |
| 需求台 | [需求正文](../backlog/entries/REQ-0357-business-source-discovery.md) · 不入既有核心分母 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261229-business-source-discovery-spec.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–4 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4–6、§8 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · AR-02 · AR-05 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-06 · AUTH-08 |
| 状态 | S5｜SC-01～09 通过，主干拆包 Day-0 复验通过，功能合同已收口 |
| 授权边界 | 2026-12-29 委托人批准按 v0.45.1 统一范围启动开发并执行验收；2026-12-30 批准按方案 A 拆分合入 `main`。仅限功能合同收口，未授权发布或变更客户环境。 |
| 配对 Spec | [Spec](../specs/lucy-20261229-business-source-discovery-spec.md) |
| 验收 | [UAT](../qa/uat/suites/req0357-business-source-discovery/suite.md) · SC-01～SC-09 · PASS · [主干 Day-0 复验](../qa/uat/suites/req0357-business-source-discovery/runs/2026-12-30-main-day0-reverify.md) · [第三轮全项验收](../qa/uat/suites/req0357-business-source-discovery/runs/2026-12-30-codex-round3.md) |

## 目标

在原目录描述预算内呈现可区分的授权候选，保留无参目录和指定来源直查。产品取舍与非目标继承配对 [Spec](../specs/lucy-20261229-business-source-discovery-spec.md)。[专题分工](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#r357)与[联合验证 V1](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation)限定本项范围。

## 评审依据

完整目录已用满描述预算。对照同会话读取的三份来源定义，完整问词只存在于其中一份。现有参数声明和缓存路径不能证明定向筛选已生效。只冻结有已授权关键词依据且前置可用时的候选呈现。详见[离线复核](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#offline)。

## 开工前置

1. 复用[KSCC 原任务](../backlog/entries/REQ-0223-data-qa-regression-gate.md#lucy-056)，按专题 V0 分开核对工具声明、实际授权、定义绑定和宿主采用。保留原失败和未证假设。既有筛选已稳定找齐则保留原路径。只有预览丢失时转宿主，缺少用途定义时先治理。
2. 以独立终审确认的范围、反例和退出条件为准。按本次开发授权实施。

同会话下 REQ-0252 的授权裁剪、真实关键词命中与 cursor 翻页缺一项就阻断定向实现与验收。不得在本项修复声明或将 offset 当作游标。

## 实施步骤（获授权后）

1. 代理维护者先核查 webui/server/ 下的 mcp/tool-profile.ts 的声明投影、proxy/source-descriptions.ts 的描述预算和 proxy/catalog-cache.ts 的原始条目。固定同身份、同快照的基线与单变量对照，先写可重放的失败断言，排除夹具错误。
2. 明确 0252 的已授权匹配集、分页与原始定义交接位置。不得在已截断 payload 上补排。只调整描述分配，不能改动成员、游标或共享缓存。
3. 独立复核 SC-06 的权限边界与 SC-07 的宿主差异。对照真实工具声明、实际回执和审计，分离未发出、被拒绝和已成功的调用。

## 验收

套件负责人按[用例](../qa/uat/suites/req0357-business-source-discovery/cases.md)保留首次失败、修复与复测证据。Day-0 先走 SC-01、SC-06，随后覆盖其余分支。重点记录两种顺序下首个适用来源、不同用途召回数、描述码元和整包字节。分别核算调用和端到端耗时，无新增性能承诺。

## 完成定义

SC-01～SC-09 逐条有真值与跑次，对照和合法恢复均成立。阻断项关闭后，同批更新需求、开发、测试台及勾连。功能收口不替代 v0.45.1 发布取证。

## 风险与回退

位置偏差或游标重复。出现丢项时撤回定向呈现调整，复验原目录、已有过滤和单源读取。如实际差异触及共享缓存、调度、执行引擎、权限热路径或跨请求放大，升级受影响场景专项 MIP。任何越权、错误结论或合法主路径受阻均阻断收口。
