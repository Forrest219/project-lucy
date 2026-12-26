# UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP — Schema Manifest 新增表追加与单表语义只读 MCP

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP` |
| 总账 ID | `REQ-0264`（P0，`v0.44.0` 无头运维 MCP 先行闭环；不入 0.40 五道闸历史分母） |
| 目标 | 证明持有效 `allow.ops`（`semantic` 域 + 显式连接）的治理 Agent 可经纯 MCP 读取授权连接下的单表语义资产（Manifest 片段／overlay／overlay 版本／Diff），并以 `preview → commit` 方式 create-only 追加一张新表；覆盖无嵌套锁死锁、C4.9 锁内重演、before-image CAS、幂等、单一审计归因、写后管线故障状态机、问数主路径与既有 REST／`lucy_ops_source_import` 回归 |
| 合同回链 | [Spec v1.0](../../../../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md)（SC-01–SC-12）· [Plan v1.0](../../../../plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md) · 常青需求池 [REQ-0264](../../../../backlog/entries/REQ-0264-ops-schema-manifest-append-and-semantic-read-mcp.md) · 勾连 [e2e-ledger](../../../../governance/e2e-ledger.md) · [R1](../../../../reviews/2026-12-18-req0264-spec-suite-review.md) · [R2 S2](../../../../reviews/2026-12-18-req0264-s2-adversarial-review.md) · [R3 复审](../../../../reviews/2026-12-19-req0264-s2-reverification-r3.md) · [S2 确权](../../../../reviews/2026-12-19-req0264-s2-final-confirmation.md) |
| 当前判定 | **PASS WITH FINDINGS** · v1.0（S5 功能合同已收口；2026-12-25 隔离 Docker `lean` 首轮 `0974d46d`＋复测 `1bfc9109` 59/59 PASS，`mip local` 10 轮交替无超线；保留非阻断 `G-01`/`F-01`） |
| 必做面 | MCP · API · strict · Docker lean · `mip local`（含可打假退化红线） |
| cases / fixtures / runs | [cases.md](cases.md) · [fixtures.md](fixtures.md) · [runs/](runs/README.md) |

## 必做／可选

| 必做 | 可选 |
|---|---|
| OSM-R0（环境与基线冻结）、OSM-01（SC-01）、OSM-02（SC-02）、OSM-03（SC-03）、OSM-04（SC-04）、OSM-05（SC-05）、OSM-06（SC-06）、OSM-07（SC-07）、OSM-08（SC-08）、OSM-09（SC-09）、OSM-10（SC-10）、OSM-11（SC-11）、OSM-12（SC-12） | 无 |

## 执行顺序

1. **OSM-R0 环境与基线冻结**：启动隔离 Docker lean 栈，记录镜像摘要、完整 Git SHA、`gitDirty=false`、KTX 版本与 `tools/list` 原始 Schema（默认 `canonical` 态；若同列车 `REQ-0252` 已合入则同时记录 `X-MCP-Tool-Profile: legacy` 态，否则显式登记 `REQ-0252` 后置交叉项）；准备四类身份（写授权 Ops Agent、只读授权 Ops Agent、无 grant／仅运维探针包 Agent、对照 Explorer 问数 Agent）；准备含已有 Manifest、overlay 6 版、standalone shadow、大小写 schema、1/2/3 段物理表名、短名冲突与第二条连接的夹具；冻结改前基线（10 轮交替计时与调用次数；缺失基线即 `BLOCKED`）。
2. **授权隔离与四视图只读（SC-01～SC-03）**：验证 `tools/list` 可见性与 `ktx.yaml` 已配置连接集合同源、`connections: ["*"]` 不列出、无 grant／探针包直调 `ops_not_granted:<tool>`、跨连接／跨 grant 拒绝 `ops_grant_unmatched`；执行 `gov_source_semantic_get` 的 `list` / `detail` / `history` / `diff` 四视图，核对 `list` 字段与无授权计数开销、`detail` 独立 `manifest_yaml` + `overlay_yaml`、overlay 5 版保留期（对齐 `TableYamlVersionSummary`，无 `actor`）、`diff` 标准 `unified_diff`、零客户库连接、256 KiB 截断与 `ops_semantic_target_not_found`。
3. **单表追加、C4.9 锁内复核、幂等与写后管线（SC-04～SC-08）**：执行 `gov_schema_manifest_apply` 的省略 `dry_run` 默认预演 → commit 闭环（验证无嵌套锁死锁）；验证 P1-90 全错误面与 `access_log` 的 `notExecuted` 归类；并发写者与撤权导致 `confirm_digest` / grant 失配时锁内拒绝且零写入（`persisted: false, runtimeAck: false`）；同键重放（`replayed: true` 且 `audit.sqlite` 行数不递增）与异参冲突；`reloadCatalog`／`validateSource`／`applySharedSemanticLegality` 故障注入的 `persisted: true, runtimeAck: false` 终态；`config_change_log` 与 `/admin/ops-steps` 的单一归口 `source: "mcp:gov_schema_manifest_apply"`、`actorType: "mcp_control_plane"`、`actor`、`delegated_from`（无重复 `schema_manifest_append_api` 行）。
4. **主路径、写权转换、回归与清理（SC-09～SC-12）**：追加新表并 reload 后，对照 Explorer 原合法查询 100% 成交（非预期错误率 0%）且未隐式扩权；新表短名冲突按 `source_ambiguous` 拒绝；按 `REQ-0161 §5.2.1` 验证首次获写、扩权、失权重授三组路径与 Ops 角色自签写权 Token 拒绝；回归既有 REST `POST /api/schema-manifests/:conn/:schema/tables` 与 `lucy_ops_source_import`；核对 `mip local` 退化红线；静态核对工具名／入参 `snake_case`、`columns` 业务负载不改写与术语；撤销临时凭据、恢复配置、`docker compose down` 保卷。

## 边界

- 本套件只覆盖纯 MCP 控制面与必要 API／存储约定；不评 WebUI 浏览器计时（本条不触及用户可见页面）。
- `history` / `diff` **只覆盖 per-table overlay 版本**（`table-yaml-history`，5 版保留期，元数据不含 `actor`）；Manifest 版本历史与回滚读取不在本条出口，回滚走 release recovery journal。
- 单次只追加一张表；不提供 `tables[]` 批量语义。批量追加若需要，另立原子性合同。
- `OpsGrant` 只有连接域，没有表级范围；授权后该连接内所有已纳管表对只读工具可读。表级隔离另立合同。
- `gov_schema_manifest_apply` 提交后仍需 `PUT /api/connections/<conn>/enabled-tables` 与 `POST /api/semantic-assets/reindex` 才能让新表进入 Agent 检索面；本套件只证明回执透出 `nextSteps`，不把文件可读写成 Agent 可检索。
- `X-MCP-Tool-Profile: legacy` 路由归 `REQ-0252`；若本条先于 `REQ-0252` 合入，本套件在默认 `canonical` 态独立判定，双 profile 交叉项由 `REQ-0252` 补齐。
- 登记本套件 **≠** 开发授权；**≠** 可上线；**≠** 发布取证。禁止用 vitest／CR／读代码冒充本套件 PASS。

## 环境档位与 MIP 退化红线

`lean`（最低充分档；隔离 Compose 项目名 `lucy-uat-req0264` 与端口，复用 demo 模板 `examples/docker-demo/project-template/semantic-layer/demo-mysql/_schema/dataforai.yaml` 与既有 named volume；仅补齐不满足的确定性夹具）。`mip local` 保留改前／候选 10 轮交替真实 MCP 耗时、调用次数、错误与恢复对照：
- **基线缺失红线**：无改前基线镜像／采集记录 → 判定 `BLOCKED`，不得判 PASS；
- **正确性红线**：对照 Explorer 合法查询非预期错误率必须为 **0%**；
- **延迟退化红线**：`gov_source_semantic_get` 与对照 Explorer 热路径 p50／p95 耗时相对改前基线退化不得超过 **20%**（基线 < 500ms 时绝对增量 ≤ 150ms），超线判 `FAIL` 或 `BLOCKED` 归因；
- 若实际 diff 触及共享授权屏障、全局响应提交或问询热路径，按 `DEVELOPMENT.md` 升级 `mip linked`。

会话结束必须 `docker compose -f deploy/compose/<file>.yml down`（保留 named volume），仅在确认弃用数据后 `down -v`。

## 证据与总判定

按[测试台约定](../../CONVENTIONS.md)判定：保留脱敏 MCP 报文、磁盘 Manifest／overlay 变更前后快照、overlay 版本列表、`config_change_log` 与 `/admin/ops-steps` 审计记录、`access_log` 拒绝归类、对照 Explorer 查询真值、故障注入记录、MIP 10 轮对照表与清理证据。逐项全过且清理完成才可登记 PASS；任一必做项 FAIL 或未执行，按 `FAIL`／`NOT RUN`／`BLOCKED` 如实登记，不得以「或按实测记录」替代。
