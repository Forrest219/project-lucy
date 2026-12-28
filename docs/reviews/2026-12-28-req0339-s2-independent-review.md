# REQ-0339 关联定义可见性独立终审记录

| 字段 | 内容 |
|---|---|
| 日期及基线 | 2026-12-28 · `docs/req0339-join-visibility` · `origin/main@9af9b73516a1e917400ad19fb6233f8a84f23fce` |
| 评审对象 | [需求正文](../backlog/entries/REQ-0339-read-source-join-visibility.md) · [Spec](../specs/lucy-20261228-req0339-read-source-join-visibility-spec.md) · [Plan](../plans/lucy-20261228-req0339-read-source-join-visibility-plan.md) · [验收矩阵](../qa/uat/suites/req0339-read-source-join-visibility/cases.md) |
| 调查依据 | [根因与影响](2026-12-28-req0339-baseline.md) · [15 次脱敏观测](2026-12-28-req0339-baseline.json) |
| 委托范围 | P1 独立立项、调查及设计终审。无目标版本，不入核心分母 |
| 独立性 | 独立评审代理 `independent_0339` 分两轮只读审阅同一工作树。起草人负责修订、验证与记录 |
| 终审结论 | R2 通过，v1.0 冻结至 S2，遗留阻断 0。未授权 S3，修复 UAT 保持 NOT RUN |

## R1 证据和设计复核

三组目录中关联目标数为 0、1、2，双工具名和双载体实际始终各返回 2。若主表响应已随目标权限变化，或仅文本异常，则原判断不成立。逐次记录与这两种解释均不相符。直接读取未授权目标被拒，支持将承诺限定为关联元数据披露。未据此认定行数据越权、全部引擎受影响或生产发生频率。

设计方向可行，首轮建议在冻结前澄清以下细节。

| 评审意见 | 处置及复核位置 |
|---|---|
| 不能以原始明细的专用提交钩子代替读取来源的发送屏障 | Plan B3 核对通用 `beginGatedResponse`，Spec 核心流程和 SC-08 要求上下文追加后以最终发送字节检查在途撤权 |
| 规范来源身份及表达式覆盖不足 | Spec §2 列出连接、schema、语义来源、物理表，SC-06 覆盖映射键、关系名、`on/sql/expr` 及残留副本 |
| 改前正负对照需分开，避免逐边调用有 I/O 的顶层 ACL | Plan B1 明确 SC-01、02 改前失败和 SC-03、04 的正控。B2 规定同代预取、复用裁决与计数验证 |
| 明确专项性能测试档位 | SC-10 含 PR 档 FOLLOW 等场景，另按专项夹具核对冷暖与并发，不以风险选择器代替实测 |

## R2 终稿确权

独立评审逐项复核最新 v1.0 候选后确认可以冻结，未遗留阻断。权限总纲 v1.0 约束完整授权和撤权，MCP 草稿仅引用已批准范围。方案保留合法关联、单表可用和拒绝后的恢复，不增加查询授权。两轮审阅均不构成运行验收。

文档检查覆盖 Spec／Plan 单文件严格校验、`lint:spec-suite`、`lint:inventory-stage`、`lint:e2e-ledger` 和差异空白检查。仅设计、测试设计和台账进入本批。S3 需要单独授权，后续按 [UAT 套件](../qa/uat/suites/req0339-read-source-join-visibility/suite.md)取证。
