---
name: fx-attendance-anomaly
title: 考勤异常排查
version: 1.0.0
domain: fx_ops
status: published
owner: xingchen
roles_allowed: [demo_readonly, lucy_admin]
triggers:
  - 迟到
  - 早退
  - 加班
description: fx_ops 行政场景。排查迟到、早退与异常加班。
---

# 考勤异常排查

按员工与日期汇总打卡记录，标出迟到早退与超过半小时的加班。
