# UAT-SUITE-QUERY-COMPILE · 语义查询 SQL 编译与独立授权

| 元数据 | 内容 |
|---|---|
| Suite ID | UAT-SUITE-QUERY-COMPILE |
| 总账 | [REQ-0377](../../../../backlog/entries/REQ-0377-query-compile.md) · P1 · v0.46.0 非核心 |
| 关联 | [Spec](../../../../specs/lucy-20261231-query-compile-spec.md) · [Plan](../../../../plans/lucy-20261231-query-compile-plan.md) · [测试台](../../INDEX.md) |
| 版本与结果 | v1.1 · S5 · **PASS WITH GAP**（2026-12-31 隔离 Docker 2C/4Gi 全真验收通过，Doris/Kerberos 与客户外部会话缺口留存；见 [S5 收口记录](../../../../reviews/2026-12-31-req0377-s5-closure-record.md)） |
| 验收面 | strict · WebUI、管理 API、纯 MCP 与真实客户端 · MIP linked |
| 执行入口 | [夹具](fixtures.md) · [验收步骤](cases.md) · [跑次约定](../../CONVENTIONS.md) |

## 核心样例

[客户原任务](../../../../backlog/entries/REQ-0377-query-compile.md#来源与背景)要求业务系统取得 SQL 并自行执行。按 [MJ 形态与证据边界](../../../../reviews/2026-12-31-req0377-reassessment.md#mj-evidence)增加日期等值与半开区间，Doris 三臂及 MySQL 对照独立判定。复现题“按地区汇总已付款订单金额，只给 SQL，不要执行”。订单及区域为合成数据，不能当作客户现场结果。

## 顺序与判定

1. R0 核实授权与隔离环境、候选和对照提交、工具配置与观测链。先用已授权查询产生一条已知业务查询，证明数据库与网关传感器能看见它。清分时窗，避免对照污染编译证据。
2. Day-0 约 5～10 分钟。先验证类型证据，QC-09 新增编译授权并回放 MJ-A 后，依次做 QC-01、03 的查询拒绝、02 合法对照、07 撤销与重授。失败先修复复验，保留首轮记录。快验不能代替全部 QC。
3. 全量执行 QC-01～18。真实客户端、直接 MCP、外部执行、浏览器、管理 API、自动化故障注入各自出证。与[注册兼容套件](../mcp-tool-registry-and-compatibility/suite.md)核对旧版工具发现与调用。若同版提供 REQ-0198 或 REQ-0376，再分别核验协议边界与自查，保持独立判定。
4. MIP linked 针对共享工具鉴权、发布屏障及编译资源竞争。按[专项](../mcp-inquiry-performance/suite.md)执行 UAT-MIP-01～05 的合法、拒绝、恢复与计时场景，基线和并发依其适用规则补 06～09。专项有自己的样本与判定，不能用 QC-11 代替。合入前按真实差异复核。
5. 每项记录步骤、预期、实际、轮次和脱敏证据。发现业务语句、数据披露、权限错误、合法查询失效均记 FAIL。缺环境或无法观测记 BLOCKED，未开始记 NOT RUN。原失败与恢复分列，未齐不宣称 PASS。

## 跑次

- [2026-12-31 真实 Docker + 前台 Chrome + 纯 MCP + MySQL 8.4 跑次](runs/2026-12-31-claude-docker-lean/report.md)（`project-lucy:req0377-uat` `sha256:2494070c…`，对应修复提交 `92553b1dd`，**PASS WITH GAP**）
