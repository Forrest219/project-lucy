# Fixtures — UAT-SUITE-TRACE-LEDGER

| 键 | 值 |
|---|---|
| WebUI | `http://127.0.0.1:55176` |
| Health | `http://127.0.0.1:55176/api/health` |
| MCP Proxy | `http://127.0.0.1:57881/mcp` |
| Compose | `deploy/compose/docker-compose.demo.yml` |
| Lucy 容器 | `compose-lucy-1` |
| 审计库（容器内） | `.ktx-ui/audit.sqlite`（`LUCY_AUDIT_DB` 可覆盖）；导出走 WebUI `GET /api/admin/audit/export-v2`／`export-pack-v2` |
| MCP Bearer 文件（本机） | 同 [escape 套件 fixtures](../source-ambiguity-mcp-escape/fixtures.md)：`~/.cursor/mcp.json` 中本机 `lucy` 的 `Authorization`（跑前 `initialize` 探针须 200）。**不**把 token 写入仓库／runs |
| 连接与表 | `demo-mysql`；`superstore_orders.order_count`（合法查询）；`kc-starrocks` 不用 |
| 混合流量脚本（**待造**） | 一次发出：`initialize`、`notifications/initialized`、`tools/list`、`ping`、`lucy_begin_question`、合法 `lucy_query`、被 ACL 拒绝的 `lucy_query`、被门闩拒绝的 `lucy_query`、`wiki_search`、`wiki_read`、不存在的工具名。**发送侧独立生成清单**（`test_run_id`、类别、期望落库数，写入 `runs/`），关联键＝请求头 `User-Agent: lucy-uat/<test_run_id>`（落 `user_agent`）＋唯一 JSON-RPC id `<test_run_id>-<序号>`（落 `rpc_request_id`）；无 id 的通知与 `ping` 按（UA，方法）计数。用于与 `access_log` 双向差集（UAT-TRC-01）。脚本由实现授权后落 `scripts/uat/`，**本文件不假定其存在** |
| 故障注入（UAT-TRC-03） | 在 demo 审计库临时建触发器，使对 `access_trace_span` 的 INSERT `RAISE(ABORT, …)`；用例结束 `DROP TRIGGER`。命令在跑次里原样记录 |
| 错误文本映射夹具（UAT-TRC-07） | 按下节三族表准备独立gold：新外部body整段external_text（真实连接错误＋独立UTF-8 bytes/hash）；Lucy自有固定码／受控模板（原REDACTED与误伤表）；升级前legacy冻结输出（不回写）。不得再把真实上游IP错误的期望写成同时保留局部REDACTED上下文；不使用真实客户地址或凭据。 |
| 本地回退夹具（UAT-TRC-06 场景②） | 临时让 `wiki_search` 的上游调用失败而本地检索可用（容器内临时停 KTX MCP 子进程后调用，调用完恢复）；记录命令；结束必须恢复并确认上游健康 |
| 来源 IP 配置（UAT-TRC-08） | 五种：默认（不设 `LUCY_TRUST_PROXY`）；设 `LUCY_TRUST_PROXY`＋`LUCY_TRUSTED_PROXY_CIDRS`（含测试对端）并带 `X-Forwarded-For`；带 `X-Real-IP`；对端不在可信CIDR内伪造XFF；同一不可信对端仅伪造X-Real-IP。每次改配置须记录并还原；只验来源分类，ACL／限流地址影响另列实测 |
| 客户基线（参考，非验收值，**不可核：仓外材料**） | 客户全量流水 23,687 行：协议请求无 `trace_id` 占 61%；`primary_status=unknown` 占 64%；`client_ip` 仅 2 个取值 |
| 规模夹具（UAT-TRC-11） | 复用 P1-31 的合成账本夹具 `webui/scripts/page-event-loop-sweep.mts` 的沙箱审计库，扩到 10 万 trace（含对应 span 行）；扩容脚本是 Plan 步骤 0 的交付物，**本文件不假定其存在**；容量预算取 Spec O6 冻结值（每 trace span 表＋索引平均 ≤ 8 KB） |

## 已交付夹具与脚本（2026-11-17；表中「待造」措辞以本节为准）

| 夹具 | 实际落位 | 说明 |
|---|---|---|
| 混合流量＋发送清单 | `scripts/uat/trace-span-ledger-uat.mjs`（TRC-01/02/03/04/05/06/10；`all` 一次跑完） | 每个请求带 `User-Agent: lucy-uat/<run>` 与唯一 JSON-RPC `id`（`<run>-<序号>`），与 `rpc_request_id` 做双向差集；无 `id` 的通知按（UA，方法）计数 |
| 环境 | 宽目录沙箱 `lucy-uat-wide`（`scripts/uat/uat-wide-sandbox.mjs`），**不是 demo 审计库**：TRC-03 故障注入在沙箱审计库建触发器、用后 `DROP` | 与 demo 隔离，避免污染 demo 账本 |
| 规模夹具 | `webui/scripts/span-ledger-scale.mts`（临时沙箱库，真实写入路径＋按时间平移克隆至 10 万 trace） | 事件环为进程内度量，未走 HTTP `/api/livez`，也未与 PAGE-SWEEP 同跑 |
| 仍缺 | TRC-07 脱敏夹具、TRC-08 来源 IP 配置、TRC-09 改前构建、TRC-06 场景②与旧行对照 | 记 **NOT RUN**，见 runs |
| 已知限制 | 正式完整导出 `mode=complete` 因 F-02（`access_log_asof_meta` 为空）失败关闭 | TRC-05 改用 `mode=diagnostic` 读 `spans.csv` 并单列缺口 |

## 通用约定

### TRC-07 0.43三文本族gold（D11优先）

2026-12-12本次仅文档授权澄清已确权REQ-0219 D11的适用优先级，不改产品行为、运行授权、历史S5与runs。以下是待交付夹具要求，不主张脚本或测试已存在。

| 族／输入 | 独立gold与通过条件 |
|---|---|
| 新外部body：隔离连接指向 `10.255.255.1:3306` 或 `127.0.0.1:1` 触发真实错误；可达时另用合法请求触发sl_query；合成body覆盖内部地址／路径／工具／凭据与公网/版本字符串 | 在D11边界独立捕获文本原UTF-8字节，不规范化、不import产品sanitize；计算N和SHA-256 H，gold唯一为 `[external_text bytes=N sha256=H]`。完整占位非空非NULL，API／适用CSV／两代包只读同值，新记录／出口不含任何该body原串或哨兵；公网/版本也不要求保留。受控注入臂与真实错误臂分别标证据等级，不用mock冒充真实路径。 |
| Lucy自有受控模板／结构化原因 | 固定码与模板成员按白名单预先登记，稳定原因如连接失败／超时在另字段验证；敏感槽位按原REDACTED_ADDR/PATH/TOOL替换。受控文案中公网IPv4（8.8.8.8）／公网IPv6（2001:4860:4860::8888）／版本1.2.3.4／时间戳／端口样式串／公网文档域名不误伤。任意外部文本不得归入此族。 |
| legacy旧行 | 升级前原行及输出全文hash冻结，候选保持原值不回写；原局部REDACTED预期仅用于对应旧输出/受控函数。旧敏感样本只留私有附件引用，不写公共runs、不复制进新增字段。 |
| 原O8局部字符串子项 | hdfs纯字符串函数及基线无法合法触发的sl_query原子项继续保留vitest／未验等级；真实外部body出现hdfs/sl_query时仍整段占位，不能以此要求REDACTED局部上下文或把vitest写成UAT PASS。 |

三族预期清单至少含 `fixtureKey/textFamily/origin/rawBytes/rawSha256/expectedStored/expectedReasonField/expectedReasonCode/legacyHash/evidenceLevel`；原始文本仅在隔离合成私有附件，公共manifest保存摘要。按族逐项对账后可判本版TRC-07，不再以两套互斥规则永久BLOCKED。

- 每个用例的结果写入 `runs/YYYY-MM-DD-<agent>-<short>.md`，包含容器 `gitSha`、`gitDirty`、`derivation_version`。
- 抽取证据用只读 SQL 查询调用流水与 `access_trace_span`；查询语句写进跑次。

## 禁止

- 把 Bearer／密码写入 runs／INDEX／inbox 明文
- 用 vitest／CR 冒充本套件 PASS
- 为凑绿而在审计库里手工插入 `trace_id` 或 span 行（规模夹具的合成账本只用于 UAT-TRC-11 的沙箱库，不得用于其他用例）
- 遗留故障注入触发器
