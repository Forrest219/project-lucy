# 2026-12-06 Cursor — REQ-0161 Lane 0161-α（独立可推进项）

| 项 | 内容 |
|---|---|
| 范围 | TB-161-A（新卷与参考模板两路径，AC1／AC2）；TB-161-C Step 5（Docker demo 说明）；TB-161-C 定向 LCR-06（AC7 负向，API 层）；AC11 材料盘点（不跑正式性能跑次） |
| 不在范围 | Step 3 复制 UI（172 串行）、LCR-07A／B／C、LCR-03 Schema 移除、LCR-09 浏览器臂、LCR-10、AC11 正式跑次与基线接受 |
| 候选 | 镜像 `project-lucy:demo`，`gitSha=aa368ae0e2201c99366eb81c036748659aef607b`，`gitDirty=true`（未重建镜像，复用现有标签；与 171／172 WIP 无关，但**不是**最终共享候选） |
| 环境 | 两个隔离 Compose 项目，各自新卷：`lucy-lcr-a1`（WebUI `55201`／MCP `57901`／MySQL `53311`）与 `lucy-lcr-a2`（`55202`／`57902`／`53312`）。未触碰用户的 `compose` 项目（`55176`／`57881`） |
| 证据 | [alpha-probe.json](evidence/alpha-probe.json)（只读探针输出，无 Token／Cookie）；[alpha-probe.mjs](evidence/alpha-probe.mjs) |
| 结论 | **α 项内的 AC1／AC2（API 层，含正式路径与模板路径）、AC3（工具面，仅配置 Agent）、AC7 负向（API 层）：PASS**；**凭据跨卷隔离：PASS**；Step 5 文档已写入。AC6（问数 Agent 看不到工具）本跑次未复核。整套 LCR **仍未收口**，不是 PASS。≠ 功能合同收口；≠ UAT PASS |

## 1. TB-161-A：新卷的正式路径与模板路径

| 检查 | 结果 |
|---|---|
| 全新卷 A 种下正式 `lucy_config`（`source: yaml`） | PASS：`allow.ops` 恰为两条 grant（`lucy_ops_connection_tables`／`governance`，`lucy_ops_source_import`／`semantic`），连接均为 `demo-mysql`；无数据面 `tools`、无数据连接、无通配 |
| 全新卷 A 的 `demo_config` | PASS：`roles=[lucy_config]`，签发前 `tokens=[]` |
| 所有者签发 `demo_config` 凭据（`expires_in=30d`，先 dryRun 后提交） | PASS：HTTP 200；明文只在签发时返回，存于本机 0600 临时文件（收尾时删除），未写入仓库 |
| 纯 MCP `initialize` + `tools/list`（卷 A 凭据） | PASS：200；仅见 `lucy_ops_connection_tables`、`lucy_ops_source_import` |
| 第二个全新卷 B 上，卷 A 凭据 | PASS：`initialize` 返回 401（`Unauthorized`）。证明凭据不跨卷 |
| 卷 B 删除测试 Agent `demo_config` 后删除无引用的正式 `lucy_config` | PASS：删除 Agent 成功；删除 Role 前 `ROLE_IN_USE` 报告已解除；删除后同 ID 解析为参考模板（`source: template`） |
| 从参考模板复制（`newRoleId=lcr_a2_config_copy`，授权连接 `demo-mysql`） | PASS：提交成功，复读 `allow.ops` 与固定授权面一致 |
| 新 Agent 绑定复制角色并签发凭据，纯 MCP `tools/list` | PASS：200；仅见两项配置工具 |

注：卷 B 的测试凭据在收尾时已吊销（见第 4 节）。

## 2. TB-161-C Step 5：Docker demo 说明

已在 [examples/docker-demo/README.md](../../../../../../../examples/docker-demo/README.md) 末尾新增「Config Assistant Role `lucy_config` (REQ-0161)」一节，覆盖：授权工具与资产种类、首次签发（一次性明文、0600 本机保存、按卷签发）、宿主挂载现状（仅一次性 WebUI bootstrap token 挂入）、连接精确匹配、纯 MCP 预览-提交流程、范围拒绝的三类响应与处置、数据恢复路径、formal Role 与参考模板同 ID 的解析规则。

说明中的错误码与 `plan_id`／`confirm_digest` 字段均对照 [`control-plane.ts`](../../../../../../../webui/server/ops/control-plane.ts) 工具登记与本跑次的实测响应书写。

## 3. TB-161-C 定向 LCR-06（AC7 负向，API 层）

对正式 `lucy_config` 作为复制源的 copy 合同，四种连接输入：

| 输入 | 预览 | 提交 | 复核 |
|---|---|---|---|
| 空连接列表 | 拒绝 `CONFIG_ROLE_OPS_CONNECTION_INVALID`（空连接不允许提交） | 拒绝，同码 | 角色不存在（404） |
| 未知连接 `no-such-connection` | 拒绝 `CONFIG_ROLE_OPS_CONNECTION_INVALID`（非本实例连接 ID） | 拒绝，同码 | 404 |
| 通配符 `*` | 拒绝 `CONFIG_ROLE_OPS_CONNECTION_INVALID`（不允许通配） | 拒绝，同码 | 404 |
| 精确 `demo-mysql` | 预览通过 | 未提交（探针只做预览，避免为负向测试额外写入） | — |

结论：负向三项在预览与提交两层均被拒绝，无业务写入。「确认修正为有效连接后可继续」在预览层通过。浏览器界面中的同一行为属于 LCR-09，本跑次未覆盖。

## 4. AC1／AC2 收尾与凭据回收

- 两个测试凭据（卷 A、卷 B）已吊销。两者随后的纯 MCP `initialize` 均返回 401；卷 A 的 `demo_config` 的 `tokens` 列表为空（卷 B 未单独复读列表）。
- 注意：`DELETE /api/admin/agents/:userId/tokens/:label` 不接受 `dryRun`。本跑次的预览调用实际已执行吊销，后续提交因此返回 `TOKEN_NOT_FOUND`。收口结论不受影响，但此路由的预览语义与其他写路由不一致，已在此记录。
- 测试 Agent 与复制角色保留在两个卷中，供后续同卷复核。两个隔离栈在本跑次结束后停止（`docker compose down`，**未加 `-v`**，卷 `lucy-lcr-a1_lucy-demo-data`、`lucy-lcr-a2_lucy-demo-data` 保留）。临时凭据文件与 Cookie 已从 `/tmp` 删除。用户的 `compose-lucy-1`（`55176`／`57881`）未受影响。

## 5. AC11 材料盘点（未跑正式性能跑次）

| 材料 | 现状 | 缺口 |
|---|---|---|
| 场景角色 `demo_readonly`（`allow_readonly`） | 在全新卷 A 上存在 | — |
| 场景角色 `compat_fixture_no_lucy_query`（`deny_no_query`） | **全新卷不存在**（`ROLE_NOT_FOUND`） | 需由 P1-78 夹具种入；不能用其他角色替代 |
| 配对合法对照与 `lucy_admin` 身份 | 未在本跑次准备 | 需随 P1-78 runner 的 seed 在候选上生成 |
| 题组 P1-54 与 P1-79 长链 | 仓库内已版本化（见 [fixtures.md](../../mcp-inquiry-performance/fixtures.md)） | — |
| 既有 `SEED_ONLY` 基线 | 存在 `1-lucy-aoc-req0170-capB…@46a6413…` 与 `1-lucy-mip-uat-capB…@5593add…` | 候选与指纹不同，**不能**用于本候选的相对判定；`LATEST.json` 不存在 |
| 具名接受 | 无 | 须委托人明示（谁、何时），由 `acceptBaseline()` 写入 |
| 最终候选 | 当前为 `aa368ae0`（dirty） | 须在 171／172 合入后的最终共享候选上重新 seed 与采样 |

结论：AC11 的材料缺口（夹具角色、身份、同候选 seed、委托人接受）均不能由 α 独立补齐，必须等最终候选。本跑次未启动 P1-78 runner，避免在非最终候选上产生新的 `SEED_ONLY` 记录。

## 6. 文档与其他改动

- 修改：`examples/docker-demo/README.md`（新增一节，英文，与该文件既有风格一致）。
- 未修改：`webui/**` 运行代码、`roles.ts`、`tokens.ts`、`ops-ktx-batch.ts`、Spec／Plan 状态、UAT INDEX 现值。
- 未执行：`git commit`。

## 7. 边界

- ≠ 功能合同收口；≠ UAT PASS；≠ 可上线。
- α 结果不替代 LCR-02、LCR-05、LCR-07 系列及 LCR-09 浏览器臂在最终候选上的正式判定。
