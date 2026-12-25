# REQ-0291 · 查询过滤字段校验复验

2026-12-24（上海） · **PASS** · [用例](../../cases.md) · [逐请求记录](requests.csv) · [历史对照](../../evidence.md)

本次按 v0.2 的 SC-01～06 验收。最关键的差异出现在两个连接都有 `orders` 时。主连接上 `valid_rows` 只是一条 segment。修复前代理借用了另一连接同名列的定义，向上游下发后报错。修复后代理在下发前建议改用 `segments`，纠正后为 6 行、合计 600。另一连接上的合法同名列仍查到 6 行、合计 600。

## 基线和重放

- 在本机 OrbStack 运行 `deploy/compose/docker-compose.sqlite-demo.yml`，独立项目 `lucy-0291-2a433f44`（A/F）和 `lucy-0291-twin-2a433f44`（B/M/W/V），数据卷互相隔离。使用 lean，直接验证纯 MCP。未涉及 WebUI、导航或客户实例。
- 宿主 Node 22.20.0 以仓库 `scripts/smoke/p0-sqlite-demo-smoke.mjs` 的初始化、登录和 MCP 会话流程调用真实代理。容器 Node 22.23.5，已有 ARM64 镜像 ID `sha256:bd979091bcee74de261a45d80e030fc35c79e5b9f5df4933f46894c5967f1e94`。只读挂载候选 `webui/server`，不把底图标签当成本次出包。没有改 KTX。
- 从 `ca8037ab` 到 `dddf0b2d`，仅校验模块和测试变化。A1 执行时工作树有这两个未提交文件，随后原样提交。双连接复验使用提交后的源码，基线只读覆盖改前校验模块。容器内 `query-guardrails.ts` 的 SHA-256 前缀分别为 `02bcedcd8654`、`a91e32937deb`。0 表示对照，1 表示候选。两侧使用相同数据、策略和入口，换臂由 Compose 重建服务。
- A 单连接目录 `gen-idx_20261224_092910_593_4f717285`。B 在 SQLite demo 的两份独立样本上分别发布 `gen-idx_20261224_093518_172_40986482`、`gen-idx_20261224_093523_392_abfd2ad0`。沿用原样本 6 行，每行金额 100，East 3 行、West 2 行、North 1 行。两表加 `install_day='2026-12-18'`，均无 `install_date`。主表注册 `valid_rows` 条件为金额大于 0，第二张表用整型列 `valid_rows=1`。full 允许两侧，east 仅主连接并以 `region=East` 强制过滤。
- 对每个角色顺序发 `tools/call` → `lucy_query`，固定 `measures=["orders.row_count","orders.total_amount"]`，除注明外显式选择主连接。过滤使用 `{field,op:"=",value}`。A 用原目录，B 测双连接，M 加入度量对照，W 热身后重复，V 验权限不泄露，F 在单连接做上游故障。F 的表改名仅发生在隔离合成库，finally 恢复后用原条件重查。
- 以 `set + start_ms` 定位 [152 条记录](requests.csv)。按串行时间窗独立计数容器内发往 7878 的 `sl_query`，不计目录查询。旁路观察 `ClientRequest.end`，只保留时间、工具、强制过滤存在性和谓词匹配标记，不记录原始流量或改变响应。以只读 SQL 查询 `access_log` 的 `lucy_query` 行，按项目、顺序、时间和分类关联。审计写入可晚于客户端回执，例如 M1 首笔晚 148 ms。A0 早期样本仅保留请求与下发统计，候选、双连接两臂与故障复测均有审计 ID。不同项目 ID 不可混用。下发窗口未见重复调用。

## 判定

| 场景 | 关键输入和证据 | 实测 |
|---|---|---|
| SC-01 | A1 #22、25；B0 #25 → B1 #47；M1 #93 | 单连接及双连接误用均为 `filter_field_is_segment`。修正为 `segments:["orders.valid_rows"]` 恢复 6/600。双连接基线为上游失败 |
| SC-02 | A1 #23、28；F1 #48、50 | `orders.install_date`、裸名（指定 `sourceName=orders`）、嵌套 OR 及 AND 均为 `invalid_filter_field`，有查列指引。AND 另含合法金额叶子 |
| SC-03 | A1 #21、24；B1 day、mixed；F1 #49 | 无过滤、日期相等均为 6/600。日期或金额与 East 组合为 3/300 |
| SC-04 | A1 #31～38；B1 的 east；V1 #161～165 | east 的无过滤、已授权日期、合法 segment 都为 3/300。请求 West 得 0/null。所有下发都有强制谓词，拒绝均为零下发。隐藏连接和虚构连接同为 `unknown_or_forbidden_connection`，没有返回隐藏连接名。猜 segment 和未知字段同为 `invalid_arguments`，无隐藏数据 |
| SC-05 | A1 #22、23；F1 #48～52 | 两个明确误用均为 `retryable=false`、`fix_input`、`not_executed`，落库 `validation_failed`。North 查询真故障 #51 有一次下发，仍为 `upstream_error / failed / upstream_failed`。恢复后 #52 同条件为 1/100 |
| SC-06 | B1 #47～55；M0/M1 measure；字段单测 | 显式主连接报 segment，第二连接合法列 6/600。省略连接由原 `connection_required` 拦截，未知来源走 `source_ambiguity_gate`。全域字符串表达式筛 East 为 3/300。`row_count=3` 两臂均执行成功并返回空集。真实入口先做连接校验，内部多候选、缺列目录和列与 segment 同名分支另以单测隔离验证 |

受限身份先执行 `scoped-filter-guard.ts`，未知列和隐藏列必须不可区分。嵌套形态提前返回 `row_policy_query_shape_forbidden`，字符串和不允许的字段走 `invalid_arguments`。这些拒绝均按原策略审计，未向该身份提供专用提示。确定性输入错误的两个专用码以可判定且有权请求为准。

## mip local

差异限于结构化过滤字段的可见候选选择，未修改授权、调度、预算、共享缓存或下发机制。每格为真实客户端一次往返时间。W 为预热后同场景三次的中位数。调用数按每次请求计。

| 类型 | 场景 | 对照耗时 | 候选耗时 | 下发与结论 |
|---|---|---|---|---|
| MCP 计时 | A 单连接 segment 拒绝 | 33 ms | 59 ms | 0 → 0，同专用码 |
| MCP 计时 | A 不存在列 | 31 ms | 29 ms | 0 → 0，同专用码 |
| MCP 计时 | A 无过滤 | 1744 ms | 512 ms | 1 → 1，6/600 |
| MCP 计时 | A 改用 segments | 387 ms | 345 ms | 1 → 1，6/600 |
| MCP 计时 | B 主连接误用 | 1659 ms | 41 ms | 1 → 0，从上游报错变为本地拒绝 |
| MCP 计时 | B 第二连接合法列 | 360 ms | 1499 ms | 1 → 1，候选的首笔实际下发移到此处 |
| MCP 计时 | W 全域日期 | 552 ms | 377 ms | 1 → 1，6/600 |
| MCP 计时 | W 全域度量 | 457 ms | 376 ms | 1 → 1，空集 |
| MCP 计时 | W 全域 segments | 499 ms | 376 ms | 1 → 1，6/600 |
| MCP 计时 | W 受限日期 | 423 ms | 366 ms | 1 → 1，3/300 |
| MCP 计时 | W 受限度量 | 56 ms | 39 ms | 0 → 0，原权限拒绝 |
| MCP 计时 | W 受限 segments | 429 ms | 376 ms | 1 → 1，3/300 |

保留 M 日期单次 419 → 1014 ms 的波动。W 未复现持续回退。两个角色与两个连接的合法返回均符合样本，首笔开销与局部代码耗时不能等同。此处没有做全系统性能或发布判定。

## 自动化与边界

在 `webui` 用 Node v24.14.1、Vitest 单 worker。字段单测改前 4 失败、12 通过。首次回归在沙箱内因监听端口被拒，解除测试环境限制后 10 文件 144/144 通过，`npm run typecheck` 通过。覆盖 `query-filter-field-validation`、`req0307-query-guardrails`、`source-ambiguity-gate` 及其 overlay 缓存、`mcp-proxy-row-policy-by01-by18`、`row-policy-audit`、`inquiry-feedback-review`、`query-guardrails`、`query-guard`、`order-by-alias`。

两套 Compose 已 down 并保留具名卷。未改历史判定，未补签 12 月 20 日的开发指令。部署指导缺失、已执行故障的额外诊断及客户现场结果仍按原需求边界另核。
