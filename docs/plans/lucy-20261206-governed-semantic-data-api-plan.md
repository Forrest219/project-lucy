# 受治理语义数据 API（Governed Semantic Data API）实施计划（0.46 核心）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 受治理语义数据 API（Governed Semantic Data API）实施计划 |
| 文档类型 / 版本 | 实施 Plan／v1.0 |
| 撰写日期 / 目标版本 | 2026-12-06（v0.3／v0.4 修订：2026-12-08；v1.0 S2 终稿确权：2026-12-25）／本 Plan 只覆盖 Phase 1：`v0.46.0`（核心，2026-12-28 自 `v0.45.0` 推迟）；Phase 2 随 `v0.50.0` 另立 Spec 与 Plan |
| 稳定 ID | REQ-0198（[需求正文](../backlog/entries/REQ-0198-governed-semantic-data-api.md)） |
| 状态 | S2｜终稿已确权（v1.0，与配对 Spec 同码镜像，见[S2 增量终审记录](../reviews/2026-12-25-req0198-s2-incremental-review.md)；本 Plan 只覆盖 Phase 1（0.46 核心），设计冻结，未获开发授权；2026-12-28 目标版本自 `v0.45.0` 推迟至 `v0.46.0`；未改运行代码；UAT：NOT RUN；≠ 可上线） |
| 授权边界 | 本 Plan 已随配对 Spec 完成 S2 终稿确权与设计冻结，**不构成**开发授权或上线放行；正式开代码前须另获委托人 S3 开发授权 |
| 验收 | 对齐配对 Spec §6 `SC-01`–`SC-09`（含 §7 Q4 冻结的初始配额与 SC-06 退化 ≤ 20% 门槛）；交互合同 E1–E32 浏览器验证（`1920×1080`） |
| 配对 Spec | [Spec](../specs/lucy-20261206-governed-semantic-data-api-spec.md) v1.0 |

> 2026-12-30 排期勘误。本文件保留 v1.0 合同及历史终审。0.46 放行须按[范围单所列 v1.3 专项稿及配套验收](https://github.com/Forrest219/project-lucy/blob/70a1bb727a09b466de739cf9b0cc573503e0053d/docs/releases/v0.46.0-scope.md)核对，不能仅用本稿放行。

## 修订记录

- `v1.0`（2026-12-25）：随配对 Spec 升级至 S2 终稿确权（见[S2 增量终审记录](../reviews/2026-12-25-req0198-s2-incremental-review.md)），同步记录新术语登记、Q2–Q4 闭环冻结与交互评审 Q1–Q6 通过；设计冻结，待 S3 开发授权。
- `v0.4-draft`（2026-12-08）：随 Spec v0.4-draft 同步修订（吸收 KSXC 终审 F1–F5 与二次交叉审阅 N1–N4；仍为 S1，≠ 终稿确权，≠ 开发授权）：① T1 补 `AgentDetail.tsx` 行内「最近 MCP 访问」改为协议中性文案，浏览器验证扩充 `/admin/agents/:userId` 与 E25–E32；② T2 补 `segments` 支持、严格子集校验与分端点信封（`/openapi.json` 豁免 `meta`）；③ T4 取消存量历史行全表回填（改为 additive 列 + 读路径 `COALESCE`），补 `inferred_turns` 与 MCP-only 监控隔离，并落定鉴权前粗限流 429 汇总日志与指标端点；④ 验收补齐 `target-3m` 数据夹具档；任务表合计修正为 `3.2` 人周并注明与路线图弹性区间差异。
- `v0.3-draft`（2026-12-08）：随 Spec v0.3 交叉审阅修订。范围收窄为 Phase 1；补任务拆分、改动范围与估时；验收对齐 SC-01–SC-09；完成定义改按 Phase 1 计；终稿确权口径改为仓库定义；风险补充审计写入争用、伪造身份片段耗尽额度、配置写丢失 `protocols` 字段。同日随 Spec §7 Q1 初裁，T1 改为签发时设定 `protocols`。同日 Q1 修订为 WebUI 主路径：T1 含签发页协议多选与列表只读标签；浏览器验证改为触发态四行式。同日委托人批准本优化套件并交 KSXC CLI 独立审阅（仍为 S1；≠ 终稿确权；≠ 开发授权）。
- `v0.2-draft`（2026-12-06）：对齐飞轮路线图 v0.2 分波。

## 目标

在 0.40 单机控制面／数据面隔离底座（REQ-0171）之上，以最小架构债务挂出与 MCP 平级的只读 REST 语义数据接口（Phase 1），同时确保零逆向升级、不改 KTX 上游、不拖垮 MCP 在线问数主路径。治理方经 WebUI Token 凭据页选择接入协议签发凭据。Phase 2（固化语义端点）不在本 Plan 内，其输入约束见 Spec §5.1。

## 开工前置

1. **0.40 核心底座就位**：REQ-0171（控制面／数据面隔离、Role 索引求值、SQLite WAL 权威存储、UDS 连续代次同步）及 0.40 五道闸完成。
2. **版本范围拉取**：2026-12-28 委托人批准将 `REQ-0198` Phase 1 自 `v0.45.0` 改挂 `v0.46.0`；不再列入 `v0.45.0` 拉取清单，12 月 29 日批准列为 0.46 发版阻断项，改期另行裁定。
3. **待裁定项闭合**：Spec §7 Q1 已裁定（WebUI 签发选择 + 列表只读标签；签发后不可修改），委托人另行裁定 Q2–Q3；Q4 的默认值在 S2 前按隔离 Docker 压测冻结。
4. **术语与契约冻结**：将 Spec「Terminology Compliance」中的新术语登记至 `webui/docs/00-product-terminology-standard.md`，冻结 §2.3 错误码表、OpenAPI 3.1 契约与 `SC-01`–`SC-09` 硬门槛；交互评审六问在 S2 前改为「通过」。
5. **终稿确权与开发授权**：经 Codex CLI 终审（或无 Codex 时委托人明示确权）完成 S2 终稿确权，并另获委托人明示开发授权后方可修改运行代码。

## 任务拆分（Phase 1，v1.0 历史估算约 3.2 人周）

改动范围为指示性，以开工时的代码现状为准。

| # | 任务 | 指示性改动范围 | 估时 | 对应 SC |
|---|---|---|---|---|
| T1 | Token `protocols`：数据模型、缺省 `["mcp"]`、快照同步；签发 API 可选 `protocols`；`/mcp` 拒绝不含 `mcp` 的 Token；续期与配置写保真；WebUI 签发页「接入协议」多选、`/admin/tokens` 与 `AgentDetail` tokens Tab 只读标签（含将「最近 MCP 访问」改为协议中性「最近访问」）、成功页按协议展示样例；管理 API OpenAPI 与命令样例 | `webui/server/security/`、`webui/server/proxy/acl.ts`、`webui/server/admin/`、`webui/src/pages/admin/NewToken.tsx`、`Tokens.tsx`、`AgentDetail.tsx` | 0.7 人周 | SC-02、SC-07 |
| T2 | Data API 适配器：路由挂载、严格 schema（含 `segments`，拒 `{ expr }`／裸字符串 `filters`／空 `measures`）、catalog／query 复用 Policy Runtime 与字段暴露门禁、上游会话复用 §4.3 代持（`data_api` 默认会话、上限与 TTL）、断连取消、分端点响应与 `meta` 信封（`/openapi.json` 豁免 `meta`）、错误码表、CORS 关闭 | `webui/server/proxy/` 下新增 Data API 适配模块，复用 `lucy-query-normalization.ts`、`field-exposure.ts` | 1.0 人周 | SC-01、SC-03、SC-04、SC-05 |
| T3 | 两层限流与独立并发池：鉴权前全局与来源 IP 粗限流（1 分钟窗汇总日志 `[lucy-data-api-throttle]` + 指标端点计数）、可信反向代理配置、按 Token 分桶、并发上限按 KTX 容量封顶、`Retry-After` | 数据面进程配置与适配模块 | 0.3 人周 | SC-06、SC-09 |
| T4 | 审计与监控隔离：`access_log`（叠加 `endpoint_id='data-api-http'`）与 `auth_failure_log` 纯 additive 新增 `channel` 列（禁止全表回填，读路径 `COALESCE` 归类）；`inferred_turns` 重建与 MCP-only 调用监控默认视图排除 `data_api`；审计查询与导出支持按通道过滤 | `webui/server/proxy/audit.ts`、`ingress-registry.ts` 及审计查询导出 | 0.3 人周 | SC-09 |
| T5 | OpenAPI 3.1 由运行时 schema 生成、仓库内产物与漂移测试；Python 轻客户端（≤300 行）与 Java 生成 DTO 加薄封装 | OpenAPI 生成脚本、客户端示例目录（开工时定位） | 0.4 人周 | SC-08 |
| T6 | 隔离 Docker 验收 + WebUI 浏览器验证：权限等价（含 `segments`）、撤权、过载隔离（`target-3m` 口径）；按交互合同 E1–E32 取证；测试台登记 UAT 套件 | `scripts/uat/`、`docs/qa/uat/`、`docs/reviews/` 或 `docs/ui-ux-feedback/` | 0.5 人周 | SC-01–SC-09 |

## 验收

- 自动化与隔离 Docker 验收逐条覆盖配对 Spec §6 `SC-01`–`SC-09`。
- `2C/2Gi` 隔离 Docker 与完整 `target-3m` 数据夹具档（或 S2 冻结的显式等价子集）下按 REQ-0171 SC-01 口径并行运行 MCP 负载与 Data API 超配额压测，验证 MCP 主路径零非预期 `502/503`、零非预期 SSE 断连、零 `>30s` 超时，并记录 KTX 队列深度、源库连接占用与 MCP 审计写入延迟。
- WebUI 浏览器验证覆盖交互合同 E1–E32（见下节）。
- 正式立项后在测试台 `docs/qa/uat/INDEX.md` 登记独立 UAT 套件与 `e2e-ledger.md` 勾连。

## 浏览器验证

- 路由：/admin/tokens、/admin/tokens/new、/admin/agents/:userId/tokens/new、/admin/agents/:userId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27、E28、E29、E30、E31、E32
- 证据：未执行

## 完成定义

- Phase 1 的 `SC-01`–`SC-09` 在隔离 Docker 实机验证通过，Python／Java 轻客户端冒烟绿灯，且交互合同浏览器证据覆盖 E1–E32。
- 权限回归集与 MCP 主路径回归无退化；默认仅 MCP 的 WebUI 签发路径行为与现状一致。
- 本条功能合同收口不表示可上线。

## 风险

- **定位漂移风险**：若后续需求试图引入原生 SQL 透传、跨源 Join、分页拉全量或高并发 OLTP 缓存，会触发逆向升级；须以 Spec §1.3 四条硬边界拦截。
- **单机资源争用风险**：代理内独立并发池不能单独隔离 KTX 单进程队列、源库连接与 SQLite 审计写入；须在 SC-06 中实测并收紧默认并发与行上限，必要时关联 REQ-0139 多副本演进。
- **额度冒用风险**：若限流在鉴权前按客户端提供的身份片段分桶，攻击者可耗尽他人额度；须坚持鉴权前只按全局与来源 IP 限流（Spec D1）。
- **存量 Token 暴露面扩大风险**：必须坚持 `protocols` 缺省为 `["mcp"]`，且签发后不可修改；WebUI 默认勾选仅 MCP。
- **配置写丢字段风险**：续期、WebUI 或其他配置写路径若整体覆写 Token 条目，会静默丢失 `protocols`，导致第三方系统突然被拒；T1 须审查所有写路径，SC-02 覆盖。
- **成功页误导风险**：仅 `data_api` 的 Token 若仍展示 MCP 客户端片段，会诱导不可用配置；成功页须按协议切换样例（SC-02／E14／E22）。
