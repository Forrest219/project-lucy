# REQ-030-113／114 终审确权记录

2026-12-14 · Codex CLI 只读终审 · 两套 v1.0 设计冻结，S2 待开发授权。评审范围包括需求正文、Spec、实施 Plan、UAT 套件及 098 联合验收条款。未执行产品验收。

| 评审对象 | 裁决与复验依据 |
|---|---|
| [113](../specs/lucy-20261214-query-argument-normalization-spec.md) · READY | [QAN-05、07e](../qa/uat/suites/query-argument-normalization/cases.md) 将跨代次自动复用与用户重提分开。撤权后不能改投，恢复后按当前权限独立验权。自然题无依据时暂停，固定报文仍独立拒绝。 |
| [114](../specs/lucy-20261214-query-context-delivery-spec.md) · READY | [QCD-02a、05g、08](../qa/uat/suites/query-context-delivery/cases.md) 将目录限制在支持分块、成功且未选有效任务的来源读取。查询不得附目录。对照原报文、拼接解析和逐块消费，防止合法旧客户端失去查询能力。 |
| [098 联合验收](../qa/uat/suites/context-content/cases.md#判定器校准) | QCD-02b 与 C6-9 至 C6-12 逐对象核对缺项、额度与原入口。不可拆分带回的同版完整对象不增加主动读取次数，也不能覆盖首次来源。已齐重发、失败换入口、沿用失效版本均失败。J0／J6 零追问，J4 一次补齐。 |

首轮终审指出 113 的旧示例复用歧义和 114 的拼接解析风险。补齐正反对照后复审。按四画像核对合法纯 MCP 路径、治理方发布与撤回、运维取证和管理层答复。对照[架构总纲](../roadmap/lucy-20261212-product-architecture-framework.md)与[架构裁决](../governance/arch-decisions.md)，沿用工具注册、授权及发布边界。分块能力只决定响应格式。

113／114 均为 NOT RUN。098 保留 S4.2 和既有 FAIL。后续须独立验证首查、交付和实际采用，再按 [098 收口计划](../plans/lucy-20261207-req030-098-s5-closure-plan.md)完成联合复跑。
