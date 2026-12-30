---
title: 渠道折扣核对示例
summary: 说明合同支付比例与生效台账折数的核对范围。
visibility: private
allowed_roles: []
sl_refs:
  - sandbox/demo/contract_terms
  - sandbox/demo/active_prices
---

# 渠道采购折扣（合成示例）

合同按渠道、内部模型和条款起日记录，支付比例乘以 10 得到折数。生效台账按价格编号记录折数。两者均不能证明审批过程或实际结算。台账与合同使用不同编码，本例没有提供对应关系。仅在获准且有可核验映射时对照同一对象，不能按相似名称拼接。

合同 channel 为渠道标识，model 为内部模型，starts 只给起始日，不能证明全天或长期有效。rate 为空时折数未知。台账仅提供 channel_id，不能用合同渠道名替代，edition 与内部模型是否对应需另核。
