---
name: fx-ar-aging
title: Receivables Aging Analysis
version: 1.0.0
domain: fx_finance
status: published
owner: xingchen
roles_allowed: [demo_readonly, lucy_admin]
triggers:
  - ar aging
  - receivables aging
description: English control skill. Bucket accounts receivable by days outstanding and report the share of each bucket.
---

# Receivables Aging Analysis

Bucket receivables by days outstanding (0-30, 31-60, 61-90, 90+) and report each bucket's share of total receivables.
