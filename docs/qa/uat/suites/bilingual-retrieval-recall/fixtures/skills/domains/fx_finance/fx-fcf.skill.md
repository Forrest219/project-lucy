---
name: fx-fcf
title: 自由现金流测算
version: 1.0.0
domain: fx_finance
status: published
owner: xingchen
roles_allowed: [demo_readonly, lucy_admin]
triggers:
  - 自由现金流
  - 资本开支
  - 现金覆盖能力
description: fx_finance 默认财务场景。简化自由现金流等于经营现金流加资本开支（负数）；融资租赁项仅部分年度披露。
---

# 自由现金流测算

先取经营活动现金流量净额，再加购置及预付固定资产及设备款现金流（源数据为负）。不要再减一次；调整后口径须披露适用期间。
