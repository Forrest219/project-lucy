# UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP — Schema Manifest 新增表追加与单表语义只读 MCP

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP` |
| 总账 ID | `REQ-0264`（P0，`v0.44.0` 无头运维 MCP 先行闭环；不入 0.40 五道闸历史分母） |
| 目标 | 证明持有效 `allow.ops`（`semantic` 域 + 显式连接）的治理 Agent 可经纯 MCP 读取授权连接下的单表语义资产（Manifest 片段／overlay／overlay 版本／Diff），并以 `preview → commit` 方式 create-only 追加一张新表；覆盖锁内重演、before-image CAS、幂等、审计归因、写后管线、问数主路径与既有 REST／`lucy_ops_source_import` 回归 |
| 合同回链 | [Spec v0.3-draft](../../../../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md)（SC-01–SC-12）· [Plan v0.3-draft](../../../../plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md) · 常青需求池 [REQ-0264](../../../../backlog/entries/REQ-0264-ops-schema-manifest-append-and-semantic-read-mcp.md) · 勾连 [e2e-ledger](../../../../governance/e2e-ledger.md) · [评审记录](../../../../reviews/2026-12-18-req0264-spec-suite-review.md) |
| 当前判定 | **NOT RUN** · v0.3-draft（按第 1 轮评审修订；未获终稿确权与开发授权，未执行） |
| 必做面 | MCP · API · strict · Docker lean · `mip local`（局部对照） |
| cases / fixtures / runs | [cases.md](cases.md) · [fixtures.md](fixtures.md) · [runs/](runs/README.md) |

## 必做／可选

| 必做 | 可选 |
|---|---|
| OSM-R0（环境与基线冻结）、OSM-01（SC-01）、OSM-02（SC-02）、OSM-03（SC-03）、OSM-04（SC-04）、OSM-05（SC-05）、OSM-06（SC-06）、OSM-07（SC-07）、OSM-08（SC-08）、OSM-09（SC-09）、OSM-10（SC-10）、OSM-11（SC-11）、OSM-12（SC-12） | 无 |

## 执行顺序

1. **OSM-R0 环境与基线冻结**：启动隔离 Docker lean 栈，记录镜像摘要、完整 Git SHA、`gitDirty=false`、KTX 版本与 `tools/list` 原始 Schema（`canonical` 与 `X-MCP-Tool-Profile: legacy` 两态）；准备四类身份（写授权 Ops Agent、只读授权 Ops Agent、无 grant／仅运维探针包 Agent、对照 Explorer 问数 Agent）；准备含已有 Manifest、overlay 版本、standalone shadow、大小写 schema、1/2/3 段物理表名、短名冲突与第二条连接的夹具；冻结改前基线（同题 3 次计时与调用次数）。
2. **授权隔离与四视图只读（SC-01～SC-03）**：验证 `tools/list` 可见性与连接范围同源、`connections: ["*"]` 不列出、跨连接／跨 grant 拒绝、无 grant／探针包直调拒绝；执行 `gov_source_semantic_get` 的 `list` / `detail` / `history` / `diff` 四视图，核对 `list` 字段、Manifest + overlay 来源标注、overlay 5 版保留期、零客户库连接、256 KiB 截断与 `ops_semantic_target_not_found`。
3. **单表追加、锁内复核、幂等与写后管线（SC-04～SC-08）**：执行 `gov_schema_manifest_apply` 的 `dry_run: true → commit` 闭环；验证 P1-90 全错误面（`INVALID_SCHEMA_APPEND_BODY`、`SCHEMA_MANIFEST_NOT_FOUND`、`AMBIGUOUS_SCHEMA`、`TABLE_ALREADY_EXISTS`、`TABLE_NAME_MISMATCH`、`OVERLAY_ONLY_KEY`、`SCHEMA_APPEND_UNKNOWN_KEY`、YAML 解析失败、`EXISTING_STANDALONE_SHADOW`）；并发写者与撤权导致 `confirm_digest` / grant 失配时锁内拒绝且零写入；同键重放与异参冲突；`reloadCatalog`／`validateSource`／`applySharedSemanticLegality` 故障注入的 `persisted` / `runtimeAck` 终态；`config_change_log` 与 `/admin/ops-steps` 的 `source=mcp`、`actor`、`delegated_from`、`actorType`。
4. **主路径、写权转换、回归与清理（SC-09～SC-12）**：追加新表并 reload 后，对照 Explorer 原合法查询 100% 成交且未隐式扩权；新表短名冲突按 `source_ambiguous` 拒绝；按 `REQ-0161 §5.2.1` 验证首次获写、扩权、失权重授三组路径与 Ops 角色自签写权 Token 拒绝；回归既有 REST `POST /api/schema-manifests/:conn/:schema/tables` 与 `lucy_ops_source_import`；静态核对工具名／入参 `snake_case`、`columns` 业务负载不改写与术语；撤销临时凭据、恢复配置、`docker compose down` 保卷。

## 边界

- 本套件只覆盖纯 MCP 控制面与必要 API／存储约定；不评 WebUI 浏览器计时（本条不触及用户可见页面）。
- `history` / `diff` **只覆盖 per-table overlay 版本**（`table-yaml-history`，5 版保留期）；Manifest 版本历史与回滚读取不在本条出口，回滚走 release recovery journal。
- 单次只追加一张表；不提供 `tables[]` 批量语义。批量追加若需要，另立原子性合同。
- `OpsGrant` 只有连接域，没有表级范围；授权后该连接内所有已纳管表对只读工具可读。表级隔离另立合同。
- `gov_schema_manifest_apply` 提交后仍需 `PUT /api/connections/<conn>/enabled-tables` 与 `POST /api/semantic-assets/reindex` 才能让新表进入 Agent 检索面；本套件只证明回执透出 `nextSteps`，不把文件可读写成 Agent 可检索。
- 登记本套件 **≠** 开发授权；**≠** 可上线；**≠** 发布取证。禁止用 vitest／CR／读代码冒充本套件 PASS。

## 环境档位

`lean`（最低充分档；隔离 Compose 项目名 `lucy-uat-req0264` 与端口，复用 demo 模板 `examples/docker-demo/project-template/semantic-layer/demo-mysql/_schema/dataforai.yaml` 与既有 named volume；仅补齐不满足的确定性夹具）。`mip local` 保留改前／候选真实 MCP 耗时、调用次数、错误与恢复对照；若实际 diff 触及共享授权屏障、全局响应提交或问询热路径，按 `DEVELOPMENT.md` 升级 `mip linked`。会话结束必须 `docker compose -f deploy/compose/<file>.yml down`（保留 named volume），仅在确认弃用数据后 `down -v`。

## 证据与总判定

按[测试台约定](../../CONVENTIONS.md)判定：保留脱敏 MCP 报文、磁盘 Manifest／overlay 变更前后快照、overlay 版本列表、`config_change_log` 与 `/admin/ops-steps` 审计记录、对照 Explorer 查询真值、故障注入记录与清理证据。逐项全过且清理完成才可登记 PASS；任一必做项 FAIL 或未执行，按 `FAIL`／`NOT RUN`／`BLOCKED` 如实登记，不得以「或按实测记录」替代。
