---
name: channel-discount
title: 渠道采购折扣核对
domain: procurement
version: "1.0.0"
status: draft
description: 按指定用途核对渠道与模型版本的合同约定或生效台账，说明各自覆盖范围。
triggers: [渠道采购折扣, 采购几折, 合同与台账差异]
owner: 演示采购组
roles_allowed: []
prerequisites:
  sources: [contract_terms, active_prices]
  measures: []
  wiki_docs: [guide]
eval_cases: [discount-01, discount-02, discount-03, discount-04, discount-05, discount-06, discount-07, discount-08]
---

# 核对渠道采购折扣

1. 确认用途、渠道、模型范围和时点。未指定用途时分列能核实的口径，涉及财务决策先澄清。只问渠道时按模型分别列出。明确只查台账时直接查台账。
2. 用当前可见定义核对字段。短名用于找候选，同名多码须消歧，完整版本与区域变体分开。无有效映射时不跨来源拼接。
3. 合同按渠道、内部模型查支付比例，乘 10 得折数。台账按编号查折数，保留原值。快照、条款有效日和日内窗分别核对，缺字段就标明未核。
4. 非空也要核对目标组合。追问遗漏时重新检查用途与对象，不拿另一渠道结果代答。零行仅说明筛选范围。结果未取全、断连或依赖不可见时保留已核实部分，只建议授权范围内可执行的下一步，不披露隐藏资产。
5. 输出对象、来源、快照、原值及单位、折数、未核条件。台账未匹配不能证明无合同、审批失败或实际未执行。
