# 2026-12-13 fix11q-rc1 定向回归证据

候选镜像 `project-lucy:0.42.0-fix11q-rc1`（Id `sha256:ddca3e8b7c6ccad03fb0818f6bcdaff339d69eb9ac62eed7af13a6f002384f42`；Git `c243bc03` + REQ-0263 未提交补丁，dirty）。数据栈 `lucy-h42-site-v2`（15 来源合成物化 + 四固定视图 `PHYSICAL_VIEWS_QUALIFIED`），候选 Lucy `lucy-h42-candidate`（纯 MCP :19481）。

文件：

| 文件 | 内容 |
|---|---|
| `probe-11-detail.jsonl` | 五条明细题（FE-07/FE-09/Q08/Q13/API-15 简化版）逐题回执：行数、SQL、重复计数、hasGroupBy |
| `probe-fetch.jsonl` | 六个取全任务（integration 身份）：COMPLETE、页数、累计行数、独立 oracle 行数、multiset-match |
| `probe-fetch-interactive.jsonl` | API-04 interactive 身份双身份抽验：COMPLETE rows-match multiset-match |
| `probe-api15-full.jsonl` | API-15 双身份 35 列（含保留字 duplicate/update/normal）：multiset 精确一致、无 GROUP BY |
| `*.stderr.log` | 探针 stderr（oracle 尾注错误属探针自身迭代，不影响回执） |

独立 oracle：全部经 Doris FE `mysql --batch --raw` 直查（SQL 文件注入，保留字反引号引用），canonical 多重集逐值对账；DATE 线格式按同日归一。

运行说明：候选凭据/语义/固定视图配置位于 `inbox/h42-candidate-20261213/`（git 忽略）；数据栈由 `deploy/compose/docker-compose.hezhou-042-site-v2.yml` 显式项目启动。
