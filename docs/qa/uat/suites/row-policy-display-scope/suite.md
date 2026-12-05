# UAT-SUITE-ROW-POLICY-DISPLAY-SCOPE — 宽角色行级策略页查看范围

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-ROW-POLICY-DISPLAY-SCOPE` |
| 总账 | REQ-0189 |
| 合同版本 | Spec／Plan v1.0 |
| 关联 | [Spec](../../../../specs/lucy-20261204-row-policy-display-scope-spec.md) · [Plan](../../../../plans/lucy-20261204-row-policy-display-scope-plan.md) · [正文](../../../../backlog/entries/REQ-0189-row-policy-display-scope.md) |
| 环境 | 本机 Docker demo。RPDS-01／02 要宽授权夹具；RPDS-04 要 Hive。真实前台 Chrome 1920×1080。浏览器耗时与 API 耗时分列 |
| 验收面 | `suite-faces.json`：`faces=[webui, api, mcp]`、`tier=strict` |
| MIP | 显式豁免。本套件只证明修复后一次已授权问数仍成交，不主张问数暖态性能 |
| 结果 | **PASS**（[2026-12-05-cursor-rpds-hive](runs/2026-12-05-cursor-rpds-hive.md)；RPDS-R0／01–06。开发台仍 S4。≠ 功能合同收口；≠ 可上线） |

## 必做用例

| 用例 | Spec | 判据 |
|---|---|---|
| RPDS-R0 | 前置 | 记录镜像身份、gitSha、档位、角色表数、引擎、行策略数、Agent 数。镜像早于本修复 → 整套 BLOCKED |
| RPDS-01 | SC-01 | 打开宽角色行级策略页：模板批量 0 次，展示预览 0 次，页面不停留在读取模板 |
| RPDS-02 | SC-02 | 搜索唯一表名：批量与预览各 1 次且只含该表；预览带 `requestedOnly`；60 秒内 2xx；响应 1 张表且无确认 |
| RPDS-03 | SC-03 | 小角色局部预览无确认；带行策略的保存确认覆盖完整授权；零行策略保存说明文字成功 |
| RPDS-04 | SC-04 | 在 Hive 上重做 RPDS-01 与 RPDS-02。无 Hive 或表数不足 → BLOCKED，整套不得 PASS |
| RPDS-05 | SC-05 | 目录绑定角色打开该页时模板批量为 0，并出现既有不支持提示 |
| RPDS-06 | SC-06 | 修复后一次已授权纯 MCP 问数成交。不记录为性能结果 |

步骤、预算和证据表见 [cases.md](cases.md)。夹具见 [fixtures.md](fixtures.md)。

## 判定纪律

- 6 张 MySQL 表的快速 200 不能关闭 RPDS-01、RPDS-02 或 RPDS-04。
- 单测、读代码和本文件的登记都不是跑次。
- 任一必做项 FAIL 或 BLOCKED，整套不得 PASS，也不得 PASS WITH GAP。
- 查看请求在 60 秒时仍 pending，或响应体是网关 HTML，记 FAIL。
- 展示预览的响应含确认，或表数多于请求表数，记 FAIL。

## 跑次

- [2026-12-05-cursor-rpds-hive](runs/2026-12-05-cursor-rpds-hive.md) — **PASS**
- [2026-12-05-cursor-rpds-blocked](runs/2026-12-05-cursor-rpds-blocked.md) — **BLOCKED**（历史：无 Hive／旧镜像）
