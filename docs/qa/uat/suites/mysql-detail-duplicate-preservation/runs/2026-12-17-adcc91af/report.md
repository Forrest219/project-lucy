# REQ-0267 合并候选复验（2026-12-17 · adcc91af）
+
+**PARTIAL · MD-06 待重跑。** 合并 `origin/main`（REQ-0278）后的候选 `adcc91afbfbc85d8bbb6e6230152ebedcf0a06a4`（镜像 `sha256:256520b3…`）已完成 MD-01–05、MD-07、MD-08 复验；MD-06 的单名额拒绝通过，断连释放两条因慢查询在 abort 前完成，需调稳夹具后重跑。
+
+| 项 | 结果 |
+|---|---|
+| MD-01–04 | **20/20 PASS**（`summary.json`） |
+| MD-05 / MD-08 | **3/3 PASS**（`windows.json`） |
+| MD-06 | **1/3**（单名额拒绝 PASS；断连释放时序待重跑） |
+| MD-07 MySQL | **6/6 PASS**（5.7/8.0/8.4 × 仅 driver/显式；`matrix.json`） |
+| MD-07 Doris/Hive | **2/2 PASS**（原生 Doris 12 行/1 额外副本；Hive 6 行；均未被 `lucy_mysql_raw_detail` 接管；`doris-hive.json`） |
+
+工程门禁：`tsc --noEmit` 0 错；REQ-0267 相关 9 套件 187/187 PASS。
+
+**S5 尚未在合并候选上重新登记**：需先重跑 MD-06，再更新 Spec/Plan/INDEX/e2e-ledger 的候选与摘要。
