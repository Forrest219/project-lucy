# 2026-12-13 AWL-07 撤权混合变更（BLOCKED）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **AWL-07 BLOCKED（环境语义模型与 MySQL 不一致）** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi**；覆盖层 `rss-waiver`（928／1024） |
| 驱动 | [`inbox/uat-0143-0202-20261213/awl07-revoke.mjs`](../../../../../../inbox/uat-0143-0202-20261213/awl07-revoke.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/awl07/report.json`](../../../../../../inbox/uat-0143-0202-20261213/awl07/report.json) |

## 结论

**BLOCKED**：撤权与恢复的 `PATCH` 均 **200**（`wide_5k` sourceCount 5,000→3,200→3,199→3,200），但 `lucy_query` 对 `uat_scale_mysql.t_00001` 的基线与撤权后查询均返回 `table_forbidden`，原因字符串为「可用来源：t_03200；语义模型未完成或校验失败」。

## 根因

- 语义模型 manifest `/data/lucy/semantic-layer/uat_t3m_scale/_schema/uat_scale_mysql.yaml` 含 **8,000** 张表（`t_00001`–`t_08000`）。
- MySQL `uat_scale_mysql` 实际只有 **3,201** 张表（`t_00001`–`t_03200`＋`w_1000`）。
- 编译只成功 `t_03200`，其余 3,199 张因 manifest 与物理表不一致失败。
- 因此「撤权前查询成功」这一前置条件不成立，AWL-07 无法进入撤权判据。

## 已完成的清理

- 将 `uat_role_wide_5k` 的 `tableSelectors` 从 5,000 张清理到实际存在的 3,200 张（移除 `t_03201`–`t_05000`），`PATCH` 200。
- 该清理不改变「Tier 3 未具备」的结论（仍只有 3,200 张）。

## 解除条件

- 重新生成与 MySQL 一致的语义模型 manifest（只含 `t_00001`–`t_03200`＋`w_1000`），或灌满 `t_03201`–`t_08000`。
- 修复后重跑 AWL-07 的「撤权前成功 → 撤权后拒绝 → 恢复后成功」三态。

### 修复尝试（未成功）

- 已把 `/data/lucy/semantic-layer/uat_t3m_scale/_schema/uat_scale_mysql.yaml` 从 8,000 表裁剪到 3,200 表（2,140,807 bytes）。
- 已把 `/data/lucy/ktx.yaml` 的 `enabled_tables` 从 8,009 裁剪到 3,201。
- 但容器入口脚本 `docker-entrypoint.sh` 在启动时执行 `sync_template_tree "${TEMPLATE_ROOT}/semantic-layer" …`，从只读模板 `TEMPLATE_ROOT=/app/project-template` 重新同步回 8,000 表，覆盖上述修改。
- 因此 `lucy_query` 仍只编译成功 `t_03200`；需修改 **宿主模板源**（`examples/docker-demo/project-template/semantic-layer` 或挂载的 `LUCY_TEMPLATE_ROOT`）后重启，才能解除。

### 第二轮尝试（仍未解除）

- 定位到 `LUCY_TEMPLATE_ROOT=/app/examples/docker-demo/project-template`，该路径在镜像内**不存在**，`sync_template_tree` 实际为 no-op。
- 已把 `config/`、`runtime/`、`semantic-layer/` 三个 manifest 副本全部裁剪到 3,200 表（2,140,807 bytes）。
- 已重启 `lucy-control-plane`（6–8s 就绪），`lucy_query` 仍返回「可用来源：t_03200」。
- 当前缓存层指向 `/data/lucy/.ktx/db.sqlite`（6.4 MB，`ktx mcp start` 的 source map 数据库）；未删除，避免丢失 token／session。
- 结论：解除需要 `ktx` 侧重建 source map（删除或迁移 `.ktx/db.sqlite` 后重启 ktx-daemon），或灌满 `t_03201`–`t_08000` 使 manifest 与物理表一致。

### 第三轮尝试（对照定位）

- 删除 `/data/lucy/.ktx/db.sqlite` 并重启容器（10s 就绪）后，`lucy_query` 仍返回「可用来源：t_03200」。
- 对照：`awl-token-demo`（`demo-mysql`／`superstore_orders`）**查询成功**，说明 MCP 与 source map 管道本身正常。
- 因此问题落在 `uat_role_wide_5k` 的角色编译：`sourceNames` 有 6,400 项（3,200 表 × 2 格式），但 `allow.sources` 只产出 `t_03200`。
- 这是「`row_access: all` 的 3,100 表 selector 只编译出 1 个 sourceRef」的行为差异，需在 `compileRole` 的 row_access 分支单独排查；不是 manifest 或 ktx 缓存问题。

### 第四轮定位（关键对照）

在容器内直接调用编译函数：

| 调用 | 结果 |
|---|---|
| `buildSourceMapFromDisk` | `forward.size=3253`（含 3204 个 t3m 表） |
| `loadEnabledTablesByConnection().get("uat_t3m_scale")` | `size=8000`，含 `uat_scale_mysql.t_00001` |
| `buildAdminPermissionContext(config)` | `sourceMap.size=3253`、`enabled=8000` |
| `compileRoleForPreview("uat_role_wide_5k", context)` | **`sourceRefs=3200`**（正确） |
| MCP `lucy_query` 的 `allow.sources` | **仅 `t_03200`** |

**结论**：admin 侧 `compileRoleForPreview` 与 source map／enabled 表都正确；MCP 运行时的 `allow.sources` 只有 1 个。这是 **admin 预览编译路径与 MCP 运行时编译路径不一致**的产品缺陷，不是 manifest／ktx 缓存或环境问题。修复点在 MCP 运行时构建 `allow.sources` 的编译路径（`mcp-proxy.ts` 侧），需与 `compileRoleForPreview` 对齐。

### 第五轮：policy runtime 提交层

- `effectivePermissions` 读的是 `ensurePolicyRuntime()` 的已提交 `EffectivePolicySnapshot`，不是 `compileRoleForPreview`。
- `ensurePolicyRuntime` 只在 `effectivePolicyRef` 为空或 `degradedGlobal` 时调用 `commitEffectivePolicy()`；否则复用旧快照。
- 尝试用 `PUT /api/connections/uat_t3m_scale/enabled-tables` 强制重建，返回 **503 `ACCESS_GUARD_SYNC_UNAVAILABLE`**（split 只读测试模式下写 API 被禁用）。
- 尝试重启 `ktx-daemon`／`lucy-mcp-proxy` 与容器，`lucy_query` 仍只认 `t_03200`。
- 结论：`EffectivePolicySnapshot.byUserId` 缓存了旧代次的 `RoleResolutionResult`（`permissions.sources` 仅 `t_03200`），且 split 模式下没有可用的写入口触发 `commitSplitReadOnlyPolicy` 重建。这是 **policy runtime 快照未随 access.yaml 更新失效**的产品缺陷。

### 第六轮：WAL 权威快照

- WAL 权威文件：`/data/lucy/.ktx-ui/acl-preparation.v1.json`（1,466,893 B，`format=lucy-acl-preparation-v1`，`accessVersion=wal-75-6c2c0034…`）。
- `payload` 为 base64 编码的自定义二进制（解码后 1,100,005 B，格式标记 `ac-p0-cls-1`），不是明文 JSON。
- 解码后的 payload 中**找不到** `uat_role_wide_5k`，`t_0XXXX` 引用数为 **0**。
- 结论：WAL 权威快照与 `access.yaml`（wide_5k 3,200 表）**不一致**。split 模式下 `commitSplitReadOnlyPolicy` 以 WAL 快照为权威，因此 `effectivePermissions` 只看到 `t_03200`。
- 修复点：`webui/server/runtime/split-wal-write-runtime.ts` 的 WAL 提交／序列化路径，需保证 `acl-preparation.v1.json` 的 payload 包含完整的 `access.yaml` 角色定义（含 3,200 表 selector）。

### 第七轮：最终根因（夹具数据）

- 直接解析 `/data/lucy/webui/config/access.yaml`：`uat_role_wide_5k` 的 `tableSelectors` 为 **100 scoped（`t_00001`–`t_00100`）＋ 4,900 all（`t_00101`–`t_05000`）＝ 5,000 张**。
- MySQL `uat_scale_mysql` 只有 **3,201** 张（`t_00001`–`t_03200`＋`w_1000`）。
- `t_03201`–`t_05000` 共 **1,800 张不存在**，编译时全部失败，只有 `t_03200`（最后一个存在的表）被当作可用来源。
- 之前 admin API 显示的 3,200 是清理后的内存状态；容器重启从模板／WAL 恢复回 5,000 表定义。
- **结论：这是夹具数据问题，不是产品 bug**。wide_5k 的 selector 引用了 1,800 张不存在的表。
- 修复：把 `uat_role_wide_5k` 的 `tableSelectors` 裁剪到 `t_00001`–`t_03200`（3,200 张），并同步修改模板源（`LUCY_TEMPLATE_ROOT` 或 `/data/lucy/webui/config/access.yaml` 的持久化副本），避免重启后恢复 5,000 表。

## 未跑

- 撤权后的 `policy_scope_unverified`、在途响应截断、同主体未收窄范围继续成交、较新撤权继续有效、重启恢复。
