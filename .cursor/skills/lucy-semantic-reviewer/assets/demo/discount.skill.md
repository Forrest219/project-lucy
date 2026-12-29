---
name: channel-discount
title: 渠道采购折扣核对
domain: procurement
version: "1.1.1"
status: draft
description: 按指定用途核对渠道与模型版本的合同约定或生效台账，说明各自覆盖范围。
triggers: [渠道采购折扣, 采购几折, 合同与台账差异]
owner: 演示采购组
roles_allowed: []
prerequisites:
  sources: [contract_terms, active_prices]
  measures: []
  wiki_docs: [guide]
eval_cases: [discount-01, discount-02, discount-03, discount-04, discount-05, discount-06, discount-07, discount-08, discount-09, discount-10, discount-11, discount-12, discount-13, discount-14]
---

# 核对渠道采购折扣

1. 纯换算直接说明单位，不查表。原价乘支付比例得到应付金额，不是折扣率。只给型号、区域或时点且上下文没有必要渠道时先澄清，不能拿型号试查渠道。结算决策另核依据。明确只查合同或台账时限定一个来源，泛问时分列可核口径。
2. 核对当前身份可用的定义。合同用 channel 查渠道，完整标识等值，简称只按完整短语做安全字面匹配并核实全名。空输入、只有通配符或多码歧义时先澄清。台账只有 channel_id，需明确台账编码或有效授权映射，不把名称填进编码列。
3. 合同一次返回 channel、model、starts、rate，区分版本与区域。支付比例乘 10 得折数，空值不补零。起始日不能证明结束日、日内时段或任意时刻有效。台账取 channel_id、edition、price_id、discount，按编号保留原折数。没有版本或渠道映射就不拼接。
4. 结果非空仍核对目标组合。仅复用同一身份、范围、对象与快照下的可靠证据，版本追问只补缺项。换渠道时重核目标，权限变化后重新检查可见范围。用户提供的数值不能当作证据。
5. 给出来源、对象、可核实的快照、原值、单位及未核事项。零行只说明当前筛选未命中，不推断未审批或未执行。未取全、断连或权限不足时仅报告已核部分，避免披露隐藏资产。证据足够即停。
