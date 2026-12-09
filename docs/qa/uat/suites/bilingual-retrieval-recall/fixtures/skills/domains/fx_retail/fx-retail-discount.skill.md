---
name: fx-retail-discount
title: 折扣与亏损拆解
version: 1.0.0
domain: fx_retail
status: published
owner: xingchen
roles_allowed: [demo_readonly, lucy_admin]
triggers:
  - 折扣
  - 高折扣
  - 亏损订单
description: fx_retail 零售场景。按折扣区间拆分利润并穿透亏损订单。
---

# 折扣与亏损拆解

先用 high_discount 分段，再按折扣区间汇总销售额与利润；亏损订单明细用 loss_rows 分段穿透。
