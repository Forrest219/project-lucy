# REQ-0357 受限目录中按业务问题发现授权候选来源 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | `REQ-0357` |
| 台账号 | 无 |
| 验收夹具 | [lean](../qa/uat/suites/req0357-business-source-discovery/fixtures.md) · 复用已有具名卷，小批量自建隔离数据 |
| 目标版本 | v0.45.1 |
| 独立终审 | [专题终审与阻断项复核](../reviews/2026-12-29-agent-inquiry-v0451-s2-independent-review.md) · 2026-12-29 |
| 需求台 | [需求正文](../backlog/entries/REQ-0357-business-source-discovery.md) · 不入既有核心分母 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261229-business-source-discovery-spec.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–4 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4–6、§8 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · AR-02 · AR-05 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-06 · AUTH-08 |
| 状态 | S3｜开发授权已获得，页内用途描述分配 |
| 授权边界 | 2026-12-29 委托人指定 v0.45.1 为发布目标，已完成专题独立终审。委托人本次授权启动 REQ-0357，推进到 S3，仅限已授权来源的显式检索页内描述分配，未授权运行验收。 |
| 配对 Spec | [Spec](../specs/lucy-20261229-business-source-discovery-spec.md) |
| 验收 | [UAT](../qa/uat/suites/req0357-business-source-discovery/suite.md) · SC-01～SC-09 · NOT RUN |

## 目标

在原目录描述预算内呈现可区分的授权候选，保留无参目录和指定来源直查。产品取舍与非目标继承配对 [Spec](../specs/lucy-20261229-business-source-discovery-spec.md)。[专题分工](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#r357)与[联合验证 V1](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation)限定本项范围。

## 评审依据

完整目录已用满描述预算。对照同会话读取的三份来源定义，完整问词只存在于其中一份。现有参数声明和缓存路径不能证明定向筛选已生效。只冻结有已授权关键词依据且前置可用时的候选呈现。详见[离线复核](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#offline)。

## 开工前置

1. 复用[KSCC 原任务](../backlog/entries/REQ-0223-data-qa-regression-gate.md#lucy-056)，按专题 V0 分开核对工具声明、实际授权、定义绑定和宿主采用。保留原失败和未证假设。既有筛选已稳定找齐则保留原路径。只有预览丢失时转宿主，缺少用途定义时先治理。
2. 以独立终审确认的范围、反例和退出条件为准。本次开发授权已获得，V0 交接见[复核记录](../reviews/2026-12-29-req0252-v0-independent-review.md)。

同会话下 REQ-0252 的授权裁剪、真实关键词命中与 cursor 翻页缺一项就阻断定向实现与验收。不得在本项修复声明或将 offset 当作游标。

## 实施步骤（S3）

1. 代理维护者先核查 webui/server/ 下的 mcp/tool-profile.ts 的声明投影、proxy/source-descriptions.ts 的描述预算和 proxy/catalog-cache.ts 的原始条目。固定同身份、同快照的基线与单变量对照，先写可重放的失败断言，排除夹具错误。
2. 明确 0252 的已授权匹配集、分页与原始定义交接位置。不得在已截断 payload 上补排。只调整描述分配，不能改动成员、游标或共享缓存。
3. 独立复核 SC-06 的权限边界与 SC-07 的宿主差异。对照真实工具声明、实际回执和审计，分离未发出、被拒绝和已成功的调用。

## S3 实现与开发验证

[目录装配](../../webui/server/proxy/catalog-page.ts)沿用 0252 的授权、匹配、快照与页边界。仅显式 query 且本页绑定描述超过 8192 个 UTF-16 码元时改变分配。用已发布的“用途”标记或开头两段中首个非检索词原文分组，只作字面去重。没有独立措辞时不设代表，不把分组写入输出。不同写法可能分组不同，相同开头也可能合组，未做语义推断。

先按各组最短完整说明预留空间，再在余量内优先精确名称或表名命中，同分按连接、schema、来源名。其余仍按本页原序使用剩余额度。描述、缺失状态与粒度沿用原绑定检查。无参、仅连接、单读、直查及共享缓存不变。撤回时仅取消页内分配分支。

[自动化回归](../../webui/server/__tests__/catalog-purpose-page.test.ts)先在 c802775a1 复现末项说明丢失和超长项挤占。修订后验证 255 项、95 项缺描述、160 项匹配的两种次序，宽页和 37 项窄页成员同序。另测跨连接同名、完整短备选、分散措辞、显式别名和不可信绑定。首轮并发出现 5 秒超时，串行放宽测试超时后通过，最终按默认超时单进程重跑 10 文件 111 项全部通过，typecheck 通过。开发验证未替代本项 UAT。

## 验收

套件负责人按[用例](../qa/uat/suites/req0357-business-source-discovery/cases.md)保留首次失败、修复与复测证据。Day-0 先走 SC-01、SC-06，随后覆盖其余分支。重点记录两种顺序下首个适用来源、不同用途召回数、描述码元和整包字节。分别核算调用和端到端耗时，无新增性能承诺。

## 完成定义

SC-01～SC-09 逐条有真值与跑次，对照和合法恢复均成立。阻断项关闭后，同批更新需求、开发、测试台及勾连。功能收口不替代 v0.45.1 发布取证。

## 风险与回退

位置偏差或游标重复。出现丢项时撤回定向呈现调整，复验原目录、已有过滤和单源读取。如实际差异触及共享缓存、调度、执行引擎、权限热路径或跨请求放大，升级受影响场景专项 MIP。任何越权、错误结论或合法主路径受阻均阻断收口。
