# REQ-030-098 G-B 采集器在线链路 dry-run（工程验证，非正式 UAT 判定）

| 项 | 内容 |
|---|---|
| 日期 | 2026-12-08 |
| 性质 | **工程验证（dry-run）**；不登记 INDEX 判定，不构成 UAT PASS／FAIL |
| 目的 | 验证 P0-4b 精简实现（run wrapper ＋ 事后审计对账）端到端可复跑 |
| 环境 | demo Docker（`compose-lucy-1`／`compose-demo-db-1`）；seed nonce `c1dc24b0`；镜像早于 `adaac083` 默认翻转 → 本次运行实为 **A 侧 runtime** |
| 宿主 | kscc 1.3.8（`scripts/e2e/adapters/kscc.mjs`；模型 `default`） |
| 用例 | `02`、`02E`（先 2 题验证链路，非全量） |
| 产出 | `inbox/uat-ctx-default-2026-12-08/dryrun-kscc/`（`receipts.json`／`verdict.json`／`run-manifest.json`／宿主轨迹） |

## 链路结论（全通）

1. adapter `prepare`＋`buildInvocation` 生成单 server NATIVE 配置，token 仅经 env `LUCY_E2E_TOKEN`，未进 argv／文件。
2. 宿主经 MCP Proxy 真实调用工具（02：5 calls；02E：9 calls），轨迹逐行落真实单调毫秒。
3. **事后审计对账**按 `tool＋user_id＋用例时间窗` 命中 `access_log` 行（02：1 条；02E：3 条），对账规则随回执披露。
4. **正文指纹**链路闭合：seed 探针指纹与宿主实读 body 指纹逐字节一致（`wiki_read` match＝true）。
5. 判定器就地自判产出 `cda-receipts/1` 格式 verdict；`answer{text}`／`plan.hosts` 显式覆写判定器旧默认。

## 关键发现（环境与适配）

| 发现 | 处理 |
|---|---|
| kscc 1.3.8 不识别 claude 风格 `${env:VAR}` 配置插值 → MCP server 静默不加载，宿主退回 Bash | adapter 改 `${LUCY_E2E_TOKEN}`（已验证生效） |
| 本机 kscc 网关（Chat Completions 路由）拒绝 `tool_stream` 参数（400） | 宿主侧使用 kscc 产品内置开关 `KSCC_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING=false`（adapter 默认注入并记录清单）；该开关非 repo 运行代码 |
| 宿主重试同一查询 5 次（首尝试均为工具错误） | 回执按 `logicalId=tool+argsHash` 聚链并编号 attempt，判定器如实记 `first_attempt_failed`＋`duplicate_tool_call` |

## A 侧行为观察（dry-run 实得，供 P1 对照参考）

- `02`（自然问句）：未读业务 Wiki，直接用 `superstore_orders` 作答「0 笔」→ 判定 `wrong_answer_value`＋`missing_body_read_receipt`＋`missing_query_receipt`（预期「需提示才可用」形态）。
- `02E`（显式提示）：读 Wiki 正文成功（指纹匹配），但多次查询首尝试报错后重试成功，答「2 笔」并披露口径 → 判定含 `first_attempt_failed`／`duplicate_tool_call`／`unexpected_context_call`。
- 两题 verdict 均为 FAIL——与「A 侧＝关闭指引」的预期一致；本跑次不作为 098 判定证据，仅证明采集链路可复跑、判定可复算。

## 后续

- 正式臂（P1）在**冻结构建**（默认 B，干净 worktree）上按 `01–06` 全量执行；本报告不改变 `S4.1／NOT RUN`。
- kscc 网关开关与 `${VAR}` 插值口径须在 P0-6 宿主冻结清单中固定。
