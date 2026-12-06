# LCR C 步子集——配置/问数工具面取证（WAL 权威候选）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-06 |
| 候选 | `lucy-v0.40@750f43bc`（dirty=false）；镜像 `sha256:503b3fc8…`；隔离 `lucy-gday0`（WAL 权威，2C/4Gi，target-3m） |
| 范围 | C 步 LCR-02（AC3）/LCR-05（AC6）工具面；浏览器臂与写路径用例不覆盖 |
| 结果 | **LCR-02 工具面 PASS；LCR-05 工具级拒绝 PASS**；其余 LCR 用例未跑（见边界） |

## 夹具

- `uat_config_tester`：role `lucy_config`，workloadClass integration，Token 已签发（WAL 写端口 policyRev wal-3，`runtimeAck=true`）。
- `uat_qa_tester`：role `demo_readonly`，workloadClass interactive，Token 已签发（wal-4，`runtimeAck=true`）。
- 两个 Agent 经 `POST /api/admin/agents`＋`/tokens` 创建（非浏览器）。

## 取证

| 用例 | 实测 |
|---|---|
| LCR-02（AC3）tools/list | `uat_config_tester` 仅见 **2 个配置工具**：`lucy_ops_connection_tables`、`lucy_ops_source_import` |
| LCR-02 白名单外拒绝 | `lucy_catalog` → `Access denied: tool_forbidden`；`wiki_search` → `tool_forbidden`；`lucy_query` → 参数校验层 `connection_required`（**见发现 F1**） |
| LCR-02 授权内调用 | `lucy_ops_connection_tables` 可达（空参→`ops_target_unresolvable: targets 必须是非空数组`，属参数门禁，授权已过）；`lucy_ops_semantic_source_upsert` → `tool_unclassified`（本波次未注册，拒绝正确） |
| LCR-05（AC6）tools/list | `uat_qa_tester` 仅见 **10 个数据面工具**，无 `lucy_ops_*` |
| LCR-05 工具级拒绝 | 直接调用 `lucy_ops_connection_tables` / `lucy_ops_source_import` → **`ops_not_granted:<tool>`**（isError=true，符合 Spec 判据） |
| LCR-05 业务状态 | 拒绝后 WAL 无新 policy_revision（只读调用，零写入） |

## 发现

- **F1（拒绝层不一致，待归因）**：无权 Agent 调用 `lucy_query` 返回参数校验错误 `invalid_arguments:connection_required`（工具已进执行器、仅参数未过），而 `lucy_catalog`/`wiki_search` 返回显式 `tool_forbidden`。两类白名单外工具的拒绝形状不同，建议在 D 修复 Plan 中一并核对授权门禁顺序（授权判定应在参数校验之前或统一错误码）。

## 边界

- C 步未覆盖：LCR-01/03/04/06/07A/B/C/09/10/11（写路径/浏览器/故障注入臂）；RWD-403、CDP-04/06/07、CDP-01 注入脚本未执行——统一后置到 D 步修复候选重跑（与宽 Role 写路径共享候选）。
- 浏览器臂（LCR-09 前台复制等）须真实 Chrome，另行跑次。
- ≠ 功能合同收口；≠ UAT PASS；≠ 可上线。
