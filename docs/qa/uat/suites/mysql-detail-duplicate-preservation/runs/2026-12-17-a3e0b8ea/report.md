# REQ-0267 S5 复验（2026-12-17 · 合并候选 a3e0b8ea）

**PASS · S5 功能合同收口。** 合并 `origin/main`（REQ-0282）后的候选 `a3e0b8ea9a70558d7840ea2ce120bef78c02c160`（镜像 `sha256:a34c7e68…`）完成 MD-01–08 全项复验。

| 项 | 结果 |
|---|---|
| MD-01–04 | 20/20 PASS（双身份 12 行/1 额外副本，独立真值逐格一致） |
| MD-05 / MD-08 | 3/3 PASS（发布切代窗口旧结果零行；审计/预算一致） |
| MD-06 | 3/3 PASS（单名额拒绝、断连释放、单终态） |
| MD-07 MySQL | 6/6 PASS（5.7/8.0/8.4 × 仅 driver/显式，独立连接与物理库） |
| MD-07 Doris/Hive | 2/2 PASS（原生 Doris 12 行、Hive 6 行，均未被新路径接管） |
| UAT-MIP pr | 双侧 340/340、无 D8 回退、哨兵 PASS |

工程门禁：`tsc --noEmit` 0 错；REQ-0267 相关 9 套件 187/187 PASS；`lint:spec-docs`／`lint:inventory-stage`／`check-e2e-ledger`／`lint:codename-freeze` 通过。

≠ 可上线；≠ 发布取证。nightly/release/upgrade PRE/POST 与客户交付仍归 Release Gate。
