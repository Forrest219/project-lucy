# REQ-0222 · D10 写入口与发送出口盘点（接入前，只读）

| 项目 | 记录 |
|---|---|
| 日期 | 2026-12-25 |
| 候选 | `c1a52f368c118dee980bf8cd5048ba5a0dd1171a` 的运行代码。本盘点在文档分支 `f46afe3f` 上只读核对，未改运行代码 |
| 方法 | 从 HTTP、管理、MCP、后台、恢复入口追到首个可见写点，并核对目录与响应提交出口。这是源码盘点，不是并发注入实测 |
| 结论 | 盘点已完成。D10 写前登记尚未接线。受影响场景 A 基线、两档 A 高水位和隔离原型仍未做。不得接入服务 |

核心 Spec 阶段保持 S5。FUP 保持 FAIL。修后 D10-01–12 仍为 NOT RUN。

## 当前泄露与发送挂点

`data_catalog_list` 在 `tool-profile.ts:291–292` 归一到 `lucy_catalog`；`scope=connections` 转为 `connection_list`。`mcp-proxy.ts:9000–9003` 接收翻译结果。目录处理在 `mcp-proxy.ts:11467–11561`。

`acl.ts:3674–3676` 把 Manifest 分区键挂到已授权来源。`catalog-cache.ts:391–396` 继续带出这些键。`trimCatalogPartitionProjection`（`mcp-proxy.ts:6477–6532`）在 `warn` 时原样保留来源；`connectionId` 缺失或函数抛错时也返回未裁剪结果。

目录处理器调用 `res.writeHead`／`res.end`。默认 MCP POST 已由 `beginGatedResponse`（`mcp-proxy.ts:15663`）包住，因此这两处是缓冲写入。真正交给传输的点是 `response-commit.ts:443–444` 的 `send.writeHead`／`send.end`。`commit()` 在 `response_prepared` 落盘后仍会 `await` 释放观察者（`:405–416`），然后才进入同步复核和发送（`:418–444`）。D10 要求的最终同步段必须覆盖这整个响应依赖。

## 写入口

Plan 冻结表中的行号与当前源码一致。D10 写前登记尚未出现在这些函数里。

| 类别 | 入口 | 首个可见写点 | 现状 |
|---|---|---|---|
| 模式、连接、表、来源 | `POST /api/connections` → `createConnection`；`POST .../remove` → `removeConnection`；`POST .../schemas`／`.../schemas/remove` → `addSchema`／`removeSchema`；`PUT .../endpoint` → `updateConnectionEndpoint`（`project.ts:2680`）；`PUT .../partition-guard` → `setPartitionGuardMode`（`project.ts:4470–4491`） | `writeKtxYaml`（`project.ts:679`）。未持锁时先取 KTX 写锁，再进入展示写屏障，然后 `safeWrite` `ktx.yaml` | 共享写函数存在。没有 D10 写前登记 |
| 启用表 | `PUT /api/connections/:connId/enabled-tables`（`index.ts:3055–3188`） | 先取 `withKtxYamlWriteLock` 和展示写屏障，再 `auditedWriteFile` 直接写 `ktx.yaml`（`index.ts:3139–3141`），随后 `reloadCatalog` 和 `commitEffectivePolicy`。这条路径不经过 `writeKtxYaml` | 只登记 `writeKtxYaml` 会漏掉启用表保存 |
| 发布和字段 | `POST /api/semantic-assets/publish` → `publishSemanticAssets`（`semantic-assets.ts:3727`）；`POST /api/semantic-assets/releases/:id/restore` → `submitSemanticRestore`（`semantic-release-restore.ts:555`） | 发布激活后 `activateFieldExposureServingFromSnapshot`（`semantic-assets.ts:2600`，调用点 `:4789`）。复核真值是 `readPublishAuthority`（`publish-authority.ts:425`）和 `comparePublishAuthority`（`:684`），二者只读 | 发布链可追到激活点。没有 D10 写前登记 |
| 权限与身份 | 角色 `POST/PUT/DELETE /api/admin/roles*`；Agent `POST/PUT/DELETE /api/admin/agents*`；令牌签发／吊销／续期；行策略与降级路由 | 角色和行策略走 `writeAccessYaml`（`access-config.ts:295`）→ `writeAccessYamlInBarrier`（`:411`）→ `writeAccessConfigFileWithAuditClosure`（`:522`）。Agent 另有本地包装（`agents.ts:343`），最终仍进入同一审计闭合写。令牌路径在展示写屏障内直接 `auditedWriteFile` 写 `access.yaml`（`tokens.ts:1042`、`:1117` 等），再 `commitPolicyRuntimeAck`。WAL 路径在 `guarded-wal-commit.ts:81–87` 先 `persistWalNarrowingGuard`，再 `commitPreparedWalRevision`（`wal-revision-commit.ts:69`）。内存生效点是 `commitEffectivePolicy`（`acl.ts:5626`）和 `installConfirmedAclPreparation`（`acl.ts:5789`） | 持久化与内存生效分列。收窄在写入提交后调用 `narrowAuthorization`（`access-config.ts:1123`，`agents.ts:503`，`tokens.ts:1363`）。只登记 `writeAccessYaml` 会漏掉令牌写 |
| 启动、恢复、后台 | `startServer`（`index.ts:5064–5090`）先恢复响应台账和控制投影游标，再听 MCP 端口。冷启动在接流前 `ensureOpsEvidence`（`index.ts:4888–4889`）和 `commitEffectivePolicy`（`:4906`）。运维批量重载在 `ops-ktx-batch.ts:721` 提交策略 | 恢复路径会写配置或重装内存策略。重启后必须重新完成现有权威恢复才能接流 | 默认单进程同时启动 WebUI 与代理。拆分入口仍受 `split-runtime-gate.ts:1–17` 显式开关限制 |

## 冻结表未列、但会改目录可见配置的写点

| 写点 | 位置 | 影响 | 盘点结论 |
|---|---|---|---|
| 运维证据连接块 | `ops-evidence/connection-block.ts:298` 和 `:325` 直接调用 `writeKtxYaml`。启动和 CLI `ensure` 都会走到这里 | 可能新增或改写连接及 `enabled_tables`，从而改变目录来源集合 | 实施时必须纳入写前登记。不能只登记 Plan 表中的 `project.ts` 行号 |
| 连接级查询护栏 | `query-guard.ts:196–218` 的 `setConnectionQueryGuard` 直接调用 `writeKtxYaml` | 改 `query_guard`，不改分区键本身，但走同一配置写函数 | 当前未找到生产 HTTP 调用点。若后续接线，仍须登记共享写函数，而不是只登记已知路由 |
| 语义层保存与追加 | `semantic-layer.ts:1026`、`:1497`；`schema-manifest-append.ts:282` | `auditedWriteFile` 写 Manifest 或 overlay。发布激活前这些文件已可能改变目录描述和字段暴露输入 | 若 D10 以已发布同代视图为准，保存草稿本身不是 serving 生效点；一旦这些写入会改变当前服务可见视图，就必须登记 |
| 审计文件写 | `auditedWriteFile`（`config-audit-write.ts:272`） | 多条治理写最终落到这里。Wiki、Skill、品牌和评测写不改变分区键目录投影，不在本补件登记范围 | D10 不能假设所有配置写都经过 `writeKtxYaml` 或 `writeAccessYaml` |

`enabled-tables` 保存会在写入后调用 `reloadCatalog` 和 `commitEffectivePolicy`（`index.ts:3161`、`:3188`）。这是配置写之后的目录重载和权限内存生效点。目录请求可能在这些步骤之间读到新表集和旧策略，或相反。D10 必须按同代快照判断，不能只看文件已落盘。

## 发送出口

| 出口 | 位置 | 现状 |
|---|---|---|
| 默认 MCP POST | `beginGatedResponse`（`mcp-proxy.ts:15663`） | 处理器 `end` 先入缓冲。`gated` 失败时不放行内容 |
| GET 订阅／透传 | SSE 走 `forwardDurableSubscription`；非 SSE 走 `installGatedResponseForAdmittedRequest`（`:15621`） | 同样先闸后放。目录工具不走这条 GET 出口 |
| 目录成功响应 | `mcp-proxy.ts:11560–11561` | 发生在已安装的闸门内。最终交付仍是 `response-commit.ts:443–444` |
| 最终交付 | `response-commit.ts:418–444` | `isCurrent` 复核后同步 `writeHead`／`end`。此前 `beforeFlush` 仍是异步等待 |
| 撤权屏障 | `authorization-barrier.ts` 在闸门之前安装 | 闸门发送仍经过屏障自己的发送时检查。D10 不得覆盖或绕开现有观察者 |

## 对后续实施的约束

- 写前登记必须落在共享写函数，而不是只落在 Plan 已列路由。至少覆盖 `writeKtxYaml`、`enabled-tables` 的 `auditedWriteFile`、访问配置审计闭合写、令牌对 `access.yaml` 的直接审计写、WAL 提交、发布激活和恢复。
- 目录裁剪必须发生在缓存命中或构建之后、序列化之前，并覆盖 `lucy_catalog`、`kx_catalog` 和 `data_catalog_list`。
- 最终放行必须在同一事件循环的同步段复核身份、权限代、发布代、字段暴露和连接模式。`warn` 不得再原样回退。
- 本盘点不代替受影响场景 A 基线、隔离原型或 D10-01–12。
