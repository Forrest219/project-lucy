# 夹具 — `UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP`

| 项 | 值 |
|---|---|
| 档位 | `lean`（最低充分档；不启用 `target-10k`／`scale`） |
| Compose | `deploy/compose/docker-compose.demo.yml`，隔离项目名 `lucy-uat-req0264` 与独立端口（开跑前记录实际端口映射）；`docker compose down` 保卷 |
| 镜像 | 候选 `project-lucy:demo`（记录完整 `LUCY_GIT_SHA`、`LUCY_GIT_DIRTY=0`）；改前对照使用独立基线镜像／镜像标签并记录完整 SHA |
| KTX / 适配器版本 | 记录镜像内 KTX 实际版本（基线 2026-12-18 线上为 KTX 0.16.0）；记录语义层 loader 版本 |
| 语义目录 | 复用 demo 模板 `examples/docker-demo/project-template/semantic-layer/demo-mysql/_schema/dataforai.yaml`；缺少的确定性夹具在隔离栈内追加小型测试连接／Schema／表（不入库，随隔离栈清理） |
| 身份 | 写授权 Ops Agent、只读授权 Ops Agent、无 grant 或仅 `lucy_ops_probe_reader` / `template_ops_observer` Agent、对照 Explorer 问数 Agent；各自短期 MCP token；凭据只存隔离栈与 `inbox/req0264-uat/`，不入库、不在证据中写明文；跑后撤销 |
| 数据卷 | 改前／候选各自独立 named volume 或不可变快照；跑次结束 `docker compose down` 保留；确认弃用才 `down -v` |

## 测试夹具要素（确定性冻结，跑前写入 evidence）

1. **Manifest 基线**：至少一个连接含两个 Schema（其中一对仅大小写不同，用于 `AMBIGUOUS_SCHEMA`）；既有表节点保持逐字节不变；准备 1 段（`tbl`）、2 段（`schema.tbl`）、3 段（`db.schema.tbl`）物理表名各一，末尾段与路径 `table` 大小写不敏感一致；另备末尾段不一致的负控。
2. **create-only 负控**：已存在的表名（`TABLE_ALREADY_EXISTS`）、空表节点、非白名单节点键（`SCHEMA_APPEND_UNKNOWN_KEY`）、`columns[].expr` / `role`（`OVERLAY_ONLY_KEY`）、YAML 解析失败（`YAML_PARSE_ERROR`）。
3. **standalone shadow**：同连接同名 `semantic-layer/<conn>/<table>.yaml` 含 `table:` 或 `sql:`，用于 `EXISTING_STANDALONE_SHADOW` 告警；另备清理指引。
4. **overlay 版本**：为同一张表准备 6 个 overlay 版本（`table-yaml-history` 保留 5 版），用于 `history` 保留期、`diff` 两版本对比（`unified_diff`）与 `candidate_yaml` 对比；版本元数据严格对齐 `TableYamlVersionSummary`，含 `version_id`、`created_at`、`operation`、`content_hash`（不含 `actor`，操作人归因在 `config_change_log` 核验）。
5. **短名冲突**：两个 Schema 下同名短表，用于 SC-09 的 `source_ambiguous` 拒绝与「不自动消歧」断言。
6. **第二条连接与 0 表新连接**：用于 SC-02 跨连接负控与 SC-01 可见性同源（grant 覆盖连接 A、Agent 绑定连接 B；另备已在 `ktx.yaml` 配置但 0 启用表的连接验证权威连接集合）。
7. **写后管线故障注入**：隔离可控的 `reloadCatalog`、`validateSource`、`applySharedSemanticLegality` 失败注入（测试专用开关／替身，非生产凭据），记录 `persisted` / `runtimeAck` 与失败阶段；注入后恢复。
8. **并发写者**：可在预演后、提交前插入同名表或修改同一 Manifest 其他表节点的隔离写者；记录时序、锁内重演日志与最终磁盘状态。
9. **审计与对照**：`config_change_log`、`/admin/ops-steps`、`access_log` 可查询；对照 Explorer 黄金题集（至少 1 条原合法查询）与独立 SQL 真值。
10. **改前基线**：保留独立基线镜像／标签与独立数据卷或快照；同身份同数据、命中／未命中任务、等价合法请求基线，各 10 轮交替计时（MCP／API 分列）、调用次数、错误与恢复（缺失基线即判 `BLOCKED`）。

## 清理与恢复

- 撤销所有临时 MCP token／凭据（记录撤销时间）；
- 恢复隔离栈测试配置（授权编辑／开关／故障注入替身）；
- `docker compose down` 保卷并记录项目／容器清理证据，确认弃用数据后才 `down -v`；无遗留无主容器。

## 未覆盖 / 限制

- `history` / `diff` 仅覆盖 per-table overlay 版本（元数据不含 `actor`）；Manifest 版本历史与回滚读取不在本条出口（回滚走 release recovery journal）。
- 单次只追加一张表；不覆盖 `tables[]` 批量原子性。
- 表级授权不在本条范围；`OpsGrant` 只有连接域。
- 新表进入 Agent 检索面仍需 `enabled-tables` 与 reindex；本套件只证明回执透出 `nextSteps`。
- `X-MCP-Tool-Profile: legacy` 双 profile 路由归 `REQ-0252`；若本条先于 `REQ-0252` 合入，双 profile 交叉验证后置到 `REQ-0252`。
- 不新增超出 lean 档的数据规模；不跑 `target-10k`／`scale`。
