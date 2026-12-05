# 2026-12-05 Cursor — 行策略显示范围（REQ-0189）Hive 补夹具后 strict UAT

| 元数据 | 内容 |
|---|---|
| Suite / REQ | `UAT-SUITE-ROW-POLICY-DISPLAY-SCOPE` / **REQ-0189** |
| 合同 | [suite](../suite.md) · [cases](../cases.md) · [fixtures](../fixtures.md) |
| 档位 | 本机 Docker demo（`55176`／MCP `57881`）；前台 Chrome 1920×1080 |
| 总判定 | **PASS**（RPDS-R0／01–06 全必做通过）。开发台仍 S4。≠ 功能合同收口；≠ 可上线 |

## 环境与夹具

| 项 | 值 |
|---|---|
| 镜像 | `sha256:50d6901c…`（`project-lucy:demo`，含修复后 `demo:upgrade`） |
| `gitSha` | `8214d4b9…`（`gitDirty=true`） |
| Hive HS2 | `lucy-uat-hive-hs2`（compose `docker-compose.uat-hive-local.yml`）；库 `uat_scale_hive` **200** 表 |
| Hive 宽角色 | `uat_role_hive_wide`＠连接 `uat_hive_rpds`（`driver/engine=hive`）；显式表 **200**；行级策略 **0**；Agent **0** |
| 小角色 | `uat_role_small`（20 表；跑中曾写入 1 条行条件并已回滚为 `row_access: all`） |
| 目录绑定 | `uat_role_catalog_bound` |
| 问数身份 | 临时签发 `demo_agent` Token（不入跑次正文） |

证据：[fixture-probe.json](evidence/fixture-probe.json)。

### 夹具说明（Hive 接入）

1. 起本地 HMS＋HS2，种 200 张表，`compose-lucy-1` 接入 `lucy-uat-hive` 网络。  
2. ACL／角色解析只读 `ktx.yaml` 的 `enabled_tables`，因此本跑在 `ktx.yaml` 登记 `uat_hive_rpds`（`driver: hive`）并写入 `config/semantic-layer/uat_hive_rpds/_schema/uat_scale_hive.yaml`。  
3. 纯 `hive-connections.yaml` 配置面可列出 Hive，但尚不能单独支撑角色 `tableSelectors` 解析——本跑以 ktx 侧 Hive 驱动条目满足「连接列表可见且可挂宽角色」；问数臂仍用既有 MySQL `demo_agent`（RPDS-06）。

## 用例结果

| 用例 | 结果 | 浏览器耗时 | API 耗时 | 要点 |
|---|---|---|---|---|
| RPDS-R0 | **PASS** | — | — | 镜像含修复；Hive 宽角色 200／0；见 fixture-probe |
| RPDS-01 | **PASS** | 切入行级策略 Tab 后主要内容即时可见（＜1s） | 5s 观察窗内模板批量／展示预览 POST **0** | `uat_role_hive_wide`；无「读取模板中…」 |
| RPDS-02 | **PASS** | 搜索 `t_0200` 至卡片离开加载 ≈ 即时 | 模板批量 **1×**／`1034ms`；预览 **1×**／`1026ms`；皆 2xx | 请求表仅 `t_0200`；`requestedOnly=true`；响应 1 表且无 confirmation |
| RPDS-03 | **PASS** | 小角色单表预览即时；保存确认→提交约 1.3–4s 量级 | 展示预览 `811ms`（1 表、无 confirmation）；`confirmationOnly` 预览含 **affectedTables=20**；PATCH commit `4089ms`（带 `rowPolicyConfirmation`）；零行策略说明文字 PATCH commit `2899ms`（**无** `rowPolicyConfirmation`） | 小角色写路径已回滚 |
| RPDS-04 | **PASS** | 同 RPDS-01／02（本跑宽角色即为 Hive） | 同左 | 连接 `uat_hive_rpds`／`engine=hive`／200 表 |
| RPDS-05 | **PASS** | 目录绑定页即时 | 切入行级策略 Tab 后 5s 观察窗模板／预览 POST **0** | 文案「启用目录绑定不支持行级策略」 |
| RPDS-06 | **PASS** | — | MCP 问数约 **5.8s** 整段（含 initialize／catalog／read_source／query） | `demo_agent`：`lucy_query` `superstore_orders.order_count` 返回数据行；附录耗时，不入性能基线 |

## WebUI 计时索引

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 0.9 s | 1034 ms |

取 RPDS-01／02：前台切入后主要内容 ＜1s；搜索触发模板批量 API `1034ms`（预览 `1026ms`）。浏览器与 API 分列。

## Findings

| ID | 说明 | 影响 |
|---|---|---|
| F1 | 产品设计上的 `hive-connections.yaml` 与角色 ACL（`loadEnabledTablesByConnection`←ktx）尚未打通；本跑用 ktx `driver: hive` 夹具完成 RPDS-04 | 不否定本套件合同；后续若主张「仅 Hive 配置面即可挂宽角色」需另开缺口／修复 |

## 判定

必做项均 PASS → 整套 **PASS**。≠ 功能合同收口；≠ 可上线。
