# UAT Suite · 受治理语义指标 API

| 字段 | 内容 |
|---|---|
| 套件编号 | `UAT-SUITE-REST-SEMANTIC-API` |
| 范围 | [REQ-0198](../../../../backlog/entries/REQ-0198-governed-semantic-data-api.md) · [Spec](../../../../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [Plan](../../../../plans/lucy-20261206-governed-semantic-data-api-plan.md) · v1.8（2027-01-01 委托人批准按最新最小充分规范校准） · SC-01–09、目录 SC-12、SC-15/16 服务端核心契约及 E1–E36 |
| 用户任务 | [LUS-003](../../../../stories/LUS-003-programmatic-data-consumption.md) · [用例](cases.md) · [夹具](fixtures.md) |
| 验证面 | api、webui、mcp，`mip local`（`mcp-proxy.ts` 仅增隔离 `/api/v1/data/*` 分支且未改 `/mcp` 热路径；完整 `UAT-MIP` 归版本候选 Release Gate） |
| 资源 | 隔离 Docker 最低配置 `2C/4Gi`、`lean`（显式 `split+WAL` + 真实 MySQL `DECIMAL(18,2)` 业务表与语义资产发布）；`target-3m` 混压与整套 `UAT-MIP` 归版本候选 Release Gate。 |
| 状态 | **PASS（v1.8）**（2027-01-01 候选 `337597dbd` 全真 `2C/4Gi` `lean` `C01–C09` + 前台 Chrome `1920×1080` `E1–E36` + `mip local` 全部通过，详见 [2027-01-01 v1.8 收口报告](runs/2027-01-01-v18-lean-closure/report.md)；≠ 可上线） |

## 执行与判定

1. 按[约定](../../CONVENTIONS.md)核对候选提交、镜像、显式 `split+WAL` 配置、资源配额（`2C/4Gi` `docker inspect`）、身份与权限。未启用对照使用普通默认栈（确认 REST 404 且拒绝双协议签发，原 MCP 正常）。隔离 Compose 用独立项目名，结束 `down` 保留卷。证据不含凭据明文、游标原文、原始敏感业务行。
2. Day-0 与功能收口均在真实 Docker 栈执行，覆盖 `cases.md` 全部核心功能子项：
   - 协议签发与隔离（`POST /token-issuances` 幂等、冲突 409、明文不重出、条件吊销；MCP-only 调 REST `403`、REST-only 调 `/mcp` `protocol_forbidden`）；
   - 真实 MySQL `DECIMAL(18,2)` 业务表 + 语义资产发布，执行 `GET /api/v1/data/openapi.json`、`GET /api/v1/data/catalog`（含多页游标与定向 `source` 定义）与 `POST /api/v1/data/query`（对照独立 SQL 与同权纯 MCP 结果一致、金额字符串无浮点漂移、不可无损返回 `422`）；
   - Fail-closed 拒绝与恢复（非法契约/SQL/detail/page `400`、`require` 缺过滤 `400`、游标篡改 `400`/失权 `403`/扩缩权 `409`、吊销即时拦截、重授恢复）；
   - 并发/限流隔离与 **`mip local`** 同栈计时对照（超配额触发 `429 + Retry-After`、伪造前缀不扣他人额度、超限期间健康 MCP 零错误并记录 `| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |`）；
   - D7 审计分通道（`access_log.channel='data_api'`、`auth_failure_log.channel='data_api'`、MCP 默认视图不计入）；
   - 4 条 WebUI 路由真实前台 Chrome `1920×1080` 验证（E1–E36 + 浏览器与 API 分列计时，证据落 `docs/reviews/`）；
   - Python 薄客户端真连隔离 Docker 跑通（Java 客户端保留仓库交付源码，真连归可选／CI）。

## 迁出至 Release Gate 的系统级项（不阻断单需求 S5）

按 2027-01-01 委托人批准（依据 [`spec-and-ledger-governance.md#acceptance-scope`](../../../../governance/spec-and-ledger-governance.md#acceptance-scope) 与 [`scale-baseline.md#new-contracts`](../../../../qa/uat/scale-baseline.md#new-contracts)），以下重型系统级验证移交版本候选 Release Gate 统一取证，保留原记录口径：

- `SC-06` 完整 `target-3m` 10 分钟混压、KTX 队列／审计写入 P95 采样与整套 `UAT-MIP`；
- `A08.4` 3×120s 控制面 CPU 高压对照（归 `REQ-0171`／版本稳定性专项）；
- 整版备份恢复与旧格式读者接管演练（归版本升级回退取证）；
- `F2` Moz S-005 外部封存控制账／日报发报矩阵（保留在客户端示例单测）与 Java 运行时真连（归可选／CI）。
