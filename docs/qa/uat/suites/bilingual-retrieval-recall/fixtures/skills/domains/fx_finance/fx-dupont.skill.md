---
name: fx-dupont
title: 杜邦分析
version: 1.0.0
domain: fx_finance
status: published
owner: xingchen
roles_allowed: [demo_readonly, lucy_admin]
triggers:
  - 杜邦分析
  - 杜邦分解
  - ROE 分解
  - 净资产收益率
description: fx_finance 默认财务场景。用归母净利率、总资产周转率和权益乘数分解 ROE；缺上年期末数据时只给能算的因子。
---

# 杜邦分析

按《杜邦分析口径（归母口径）》执行。先取本年与上年两个期末的总资产与归母权益求平均，再分别计算三个因子，最后核对三因子乘积是否等于归母净利润除以平均归母权益。
