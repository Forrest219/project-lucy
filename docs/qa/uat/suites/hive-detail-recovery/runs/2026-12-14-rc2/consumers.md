# RC2 · DS/GR/PG/EX 旧消费端兼容核验（consumer-rc2）

| 元数据 | 内容 |
|---|---|
| 跑次 | `2026-12-14-rc2` · 离线消费端验证 |
| 基线 | `516be9f889ce30037a01b4900d47515c6228abe1` |
| live_client SHA256 | `51679262c492a813fb067f9abb51417d7fddb234b90fd2776ded978877019161`（与 RC1 GR-02 冻结一致） |
| 执行面 | 本机离线：冻结 `live_client.py` 解析、隔离 `127.0.0.1` 临时 SSE、产品 vitest（tmp 项目根／审计 SQLite） |
| 禁止项已遵守 | 未改产品；未启停 Docker；未连接 `project-lucy-*`／外部 MCP；未读私有身份卷或 `*.out`；无密钥／行数据 |
| 复跑 | `inbox/mj270/consumer-rc2/scripts/run_all.sh` → 再 `scripts/07_publish_evidence.sh` |
| 总退出码 | **0**（`consumers-run-summary.json`） |

仅覆盖消费端可离线证明的分支；D2／真实宿主／冻结工作台构建等见 BLOCKED。

## 资产盘点

| 资产 | 结论 | 条件／说明 |
|---|---|---|
| 冻结 `live_client.py` | **available** | 仓库路径与 SHA 匹配；见 `consumers-inventory.json` |
| 管理 API 旧调用（无 `guidanceVersion`） | **executable_offline** | 经 `buildServer` + tmp 项目；非现场 Docker |
| 新工作台呈现 `presentDetailPublicationGuidance` | **available** | 产品 Panel 纯函数；消费真实 handler 响应 |
| 516be9f8 工作台构建制品 | **BLOCKED** | 仓库／证据树无冻结可执行构建；条件：提供带摘要的旧构建 |
| 真实 Cursor／Claude 宿主 | **BLOCKED** | 离线验证禁止连已运行服务与凭据；条件：隔离候选 + 具名宿主版本复测 |
| D2 Hive 直连 | **BLOCKED** | 需 hive-jd 文件凭据与候选直连路由；条件：结合主实验单独核验 |
| G1／G2 活表探针 | **BLOCKED_for_live_probe** | 离线仅验脱敏 payload／单测形状；活表需独立身份夹具 |

## 分支结论

| 合同点 | 结果 | 证据 | 说明 |
|---|---|---|---|
| DS-04/05 空列（native + YAML） | **PASS（解析）** | `consumers-live-client-parse.json` | 旧 `payload()` 得 0 列；无崩溃、无默认全列、无虚构 `start_pv`。**不声称** live MCP 往返 |
| DS 可见来源 4 列 | **PASS（解析）** | 同上 | 列名稳定 |
| GR-02 摘要有／无 | **PASS（解析）** | 同上 `gr_summary_pair` | 列／grain 不变；`detailEligibility` 可有可无 |
| G1 `catalog_governed` 形状 | **PASS（解析）** | 同上 + `consumers-gr-ds-unit.tail.log` | 旧客户端保留摘要字段；生产侧单测 exit 0 |
| G2 overlay 形状 | **PASS（单测）** | `gr-ds-unit` | 活表 G1/G2 仍 BLOCKED |
| DS-03 · D1 多段 SSE | **PASS（隔离）** | `consumers-d1-sse-framing.json` | ephemeral localhost；整包／事件间切／事件中切；A/B 按 JSON-RPC id；隐藏标记不泄漏到 A。**不声称** 候选 Proxy 协商版本 |
| DS-03 · D2 | **BLOCKED** | inventory | 见上 |
| PG-05 管理 API v1/v2 | **PASS** | `consumers-pg-api-vitest.tail.log` · `consumers-pg05-consumer-vitest.tail.log` | 活跃重建：legacy 省略 `action`；v2=`check_release_status`；corrupt lock 双方不建议 sync；错误旧客户端「缺省即 sync」可检出 |
| EX-05 recovery 解析 | **PASS（形状）** | live-client-parse `ex_*` | `failed`／`unknown` + `traceId` 可抽出。**不声称** 真实断连注入 |
| 交互宿主全文矩阵 | **BLOCKED** | inventory | 缺冻结宿主 |

## 测试命令与退出码

```text
bash inbox/mj270/consumer-rc2/scripts/run_all.sh
```

| 步骤 | 退出码 |
|---|---|
| inventory | 0 |
| live_client_parse | 0 |
| d1_sse | 0 |
| pg_api_vitest | 0 |
| pg05_consumer | 0 |
| gr_ds_unit | 0 |
| **overall** | **0** |

脱敏样本：`inbox/mj270/consumer-rc2/fixtures/desensitized-samples.json`（`consumers-fixture-sha256.txt`）。

## 失败／阻塞

- **无失败步骤。**
- **BLOCKED**：旧工作台构建、真实交互宿主、D2 Hive 直连、G1/G2 活表、真实 EX 断连注入。不得用构造响应冒充上述链路已通过。

## 风险与建议提交边界

- 离线验证只新增 `inbox/mj270/consumer-rc2/**` 与本目录 `consumers.md`／`consumers-*`；**不要**把本结论染绿全套或改 INDEX／suite。
- 解析 PASS ≠ 候选联调 UAT PASS；候选 Proxy／宿主／Hive 直连仍须独立跑次。
- 建议后续提交边界：仅证据与 inbox 脚本；产品改动属其他车道（离线验证未改产品）。

## 证据清单

归档时省略机器路径、主机信息和请求明细。离线脚本仅存在于本地临时目录。

- [consumers-run-summary.json](./consumers-run-summary.json)
- [consumers-inventory.json](./consumers-inventory.json)
- [consumers-live-client-parse.json](./consumers-live-client-parse.json)
- [consumers-d1-sse-framing.json](./consumers-d1-sse-framing.json)
- [consumers-exits.txt](./consumers-exits.txt)
- [consumers-pg-api-vitest.tail.log](./consumers-pg-api-vitest.tail.log)
- [consumers-pg05-consumer-vitest.tail.log](./consumers-pg05-consumer-vitest.tail.log)
- [consumers-gr-ds-unit.tail.log](./consumers-gr-ds-unit.tail.log)
- [consumers-fixture-sha256.txt](./consumers-fixture-sha256.txt)
