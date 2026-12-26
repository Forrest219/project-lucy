# UAT-SUITE-REQ0262-DECODENAMING 跑次报告（2026-12-25 lean / Wave P0）

- **套件**：`UAT-SUITE-REQ0262-DECODENAMING`（`REQ-0262` **Wave P0**；Wave P1/P2 不在本 PR 范围）
- **环境档位**：隔离 Docker `lean`（`deploy/compose/docker-compose.demo.yml` + 可写 evals 卷覆盖，项目名 `lucy-req0262-uat`，镜像 `project-lucy:req0262-uat`，MySQL 8.4 `demo-db`）
- **结构化证据**：[`summary.json`](summary.json) 及各 `DEC-*.json`
- **结论**：**PASS WITH FINDINGS（9/10 用例组全 PASS；`DEC-04` Docker 内临时目录无 WAL 触发 `BUILTIN_ID_ACCESS_RECOVERY_REQUIRED` fail-closed 且原文件字节未改，精确冲突 diff 由单测覆盖）**

## 1. 逐项实测结果

| 用例 | 判定 | 明细 | 说明 |
|---|---|---:|---|
| `DEC-R0` | PASS | 3/3 | 健康检查 200、容器可达、基线 `builtin_id_schema_version=2` |
| `DEC-01` | PASS | 9/9 | 可写 evals 卷：中性/旧 YAML 双读单写、冲突 `400 CONFLICTING_SCHEMA_ALIAS`、结果 JSON 双读、CLI eval runner 单写 `eval_result_version` |
| `DEC-02` | PASS | 3/3 | 中性/旧 YAML 规范化 hash 一致、下载仅导出中性键、`X-Lucy-Suite-Hash` 一致 |
| `DEC-03` | PASS | 9/9 | v2→v3 迁移（`builtin_id_schema_version=3`、`platform-telemetry`、资产目录、时间戳备份、二次幂等 noop、重启健康） |
| `DEC-04` | **FINDING（fail-closed）** | 1/3 | 临时 `mktemp -d` 目录在 WAL 恢复门禁处先行拒绝（`BUILTIN_ID_ACCESS_RECOVERY_REQUIRED`），原文件字节未改；精确 `BUILTIN_ID_CONFLICT` diff 已由服务端单测覆盖。 |
| `DEC-05` | PASS | 6/6 | 原 Token 纯 MCP：业务 `demo-mysql` 查询成功、遥测 `platform-telemetry` 查询成功、业务 Agent 越权查遥测被拒 |
| `DEC-06` | PASS | 4/4 | `system_catalog_explorer` 删除保护（`403 PROTECTED_ROLE`）、角色列表曝光、`template_config_operator` copy 合同正反控 |
| `DEC-07` | PASS | 5/5 | 审计化 `v3→v2` 回滚、二次回滚幂等 noop、重启后原业务 Token 查询正常 |
| `DEC-08` | PASS | 2/2 | 网关错误信封中性枚举在运行期代码锚定 |
| `DEC-09` | PASS | 3/3 | 品牌配置修改后 Eval 协议 hash 与内置角色 ID 不变（正交不变性） |

## 2. 边界与回收

- Wave P1（HTTP 头 `X-Gateway-*` / Cookie `console_*` / `_detail_row_count` / 基线削减）与 Wave P2（SQLite 物理列）不在本轮范围，**不声称已完成**。
- 临时凭据文件（`.owner-password`）已排除不入 git。
- 环境回收：`docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-req0262-uat down` 已执行（保留 named volume）。
