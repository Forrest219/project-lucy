# UAT-SUITE-OPS-OBSERVABILITY — 平台运维可观测只读探针

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-OPS-OBSERVABILITY` |
| 总账 | **REQ-0228** |
| 合同版本 | Spec／Plan v1.0（S3；首批出口＝A1／A2／B＋本套件；A3 已拆为后续切片；切片 C 不在范围） |
| 关联 | [Spec](../../../../specs/lucy-20261209-ops-observability-control-surface-spec.md) §4 SC-01–SC-14 · [Plan](../../../../plans/lucy-20261209-ops-observability-control-surface-plan.md) · [正文](../../../../backlog/entries/REQ-0228-ops-observability-and-control-surface.md) |
| 环境 | 本机 Docker demo（lean，`npm run demo:upgrade` 平滑升级，保留数据）；真实纯 MCP（经 `:7879` Bearer 鉴权的代理入口）；管理员会话仅用于 Owner 经既有 Role／Agent API 建角色、绑 Agent、签 Token；**无浏览器必做臂**（不改 WebUI 可见面） |
| 验收面 | `faces=[api,mcp]`（API 只用于授权夹具搭建；被测面是 MCP） |
| 结果 | **PASS WITH FINDINGS**（S5｜[2026-12-09-cursor-ops-day0](runs/2026-12-09-cursor-ops-day0/report.md)；[收口](../../../../reviews/2026-12-09-req0228-s5-closure-record.md)。≠ 可上线） |
| 范围 | 首批出口＝切片 A1／A2（六个探针：`lucy_ops_runtime_status`、`lucy_ops_publish_status`、`lucy_ops_connection_status`、`lucy_ops_semantic_inventory`、`lucy_ops_skill_inventory`、`lucy_ops_wiki_inventory`）与切片 B（`lucy_ops_diagnose`）。**A3**（`audit_coverage` 新增字段）已由委托人拆为后续切片，**不在本套件必做范围**；切片 C 不在范围。 |

## 夹具与执行前置

| 代号 | 定义 | 缺失时 |
|---|---|---|
| D | 候选 Docker 镜像含 REQ-0228 A1／A2（／B）实现（记录镜像 ID、`gitSha`、dirty 标记、WebUI／MCP 地址；健康检查真实 ready，非仅 HTTP 200） | 整套 BLOCKED |
| O | Owner 会话：经既有 Role API 复制 `lucy_ops_probe_reader` 模板创建**正式**角色，并创建绑定该角色的 Agent、签发 Token | OPS-02 起 BLOCKED |
| P | 真实纯 MCP 宿主（Codex／Cursor／Claude Code 任一）以该 Token 经 `:7879` 连接，能 `tools/list` | OPS-10 BLOCKED；其余用例可用 MCP 客户端脚本替代并注明 |
| F | 独立夹具清单：已知连接数、语义 Manifest／overlay 文件数、Skill 文件数、含无权页与冻结页的 Wiki 目录（含坏 ACL 页、含带敏感名称页）、已知 `request_id` 的因果记录 | 对应用例 BLOCKED |
| S | 默认用量固定流水（仅轮询 Agent、业务与轮询混跑 Agent、既有控制面调用各一） | OPS-08 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| OPS-R0 | 前置 | 记录镜像 ID、`gitSha`、KTX 版本、WebUI／MCP 地址；Docker healthy 且 health 数据真实 ready；升级前后原 named volume 与账号／ACL／audit 保留 |
| OPS-01 | SC-01／02 | 对每个已交付探针真实调用：同一信封、无顶层 `ok`／标量 `worst_state`、`requested`／`items`／`returned`／`summary` 逐项一致；`unready` 项 `as_of=null`；缺源项诚实 `unready` 并带原因码，不得 `ok`／0／`ready:true`；pending 三类 `pending_total` 不为 0 |
| OPS-02 | SC-03 | 未绑探针角色身份：工具不在 `tools/list` 且直调被拒；仅有模板未建正式角色时绑定失败；Owner 建角色并绑 Agent 后，**同一 Token** 能发现、直调、成交；错域 grant 不列出且直调拒绝；仅授 `wiki` 域不得读到其他域工具；空 `asset_kinds` 保存被拒 |
| OPS-03 | SC-03 | L1（未登记／无工具授权／错域）、L2（无效参数，含 `on_demand`）、L3（控制面不可用）三层线级错误以**真实 MCP 响应抓取**的固定样本断言稳定码，不靠错误文本；401／503／无响应超时分别抓样 |
| OPS-04 | SC-04／05 | 调用前后 `config_change_log` 无新行、`ktx.yaml` 摘要不变、无 reindex／reload；冷缓存下对 KTX 零 `initialize`／`tools/list`、零客户库调用；响应扫描不含路径、摘要、Token、堆栈、SQL；wiki 页面键／目录仅出现在 `wiki_inventory`，Skill 仅计数 |
| OPS-05 | SC-06 | 各探针读数与独立夹具清单逐项核对（字段、时点、计数）；Admin API 对照仅作兼容性检查 |
| OPS-06 | SC-11 | `connection_status`：`last_test_result` 返回最近已存结果＋时效，无结果 → `no_cached_result`，跨进程不可达 → `cache_not_reachable`；`column_drift` 无已验证缓存 → `unready:no_verified_cache`；传 `on_demand` 被 `invalid_arguments` 拒绝 |
| OPS-07 | SC-13 | `wiki_inventory`：含无权页与冻结页，响应任一字段不含正文与角色名；冻结投影不可读／子目录不可读／坏 ACL／读取失败／敏感名称五分项；无 `wiki` 域 grant 身份调用被拒；`wiki_search`／`wiki_read` 对他人行为不变 |
| OPS-08 | SC-14 | 默认用量谓词与「业务用量」名称不变；相同历史输入下 W0／W1／Q1–Q6 与基线一致；加入探针流水后默认榜按预期增量并披露「含控制面调用」；「不含控制面调用榜」对三条固定流水精确，`_` 通配符负控通过 |
| OPS-09 | SC-09／07 | 主路径：持既有 `lucy_ops_reader` 身份查 `ops_*` 行为不变；探针故障不影响 `lucy_query`；未绑探针角色 Agent 管理路径不变；已绑探针角色 Agent 的 Operator 改绑被拒并指引 Owner，Owner 代办成交，原 Token 查数与探针仍成交；`ops_*` 无新增活态表 |
| OPS-10 | SC-10 | 真实纯 MCP 宿主：混合问题只验路由组件与已交付活态子题，各带 `as_of`，不合成单一数，缺一半时披露「另一半未取」；含 `diagnose` 的真实诊断混合题（「最近异常从何时开始？」）在切片 B 交付后补 |
| OPS-11 | SC-08 | `diagnose`（**切片 B 交付后才可跑，之前保持 NOT RUN**）：仅给 `request_id` 不返回他请求；都不给 → `invalid_arguments`；ENOENT／读失败／超时三类 `unready`；窗内无记录 → `no_entries_observed`＋`unknown`（不产出 `not_found`）；全坏行、截断、与缺口并存各一例；越界 → `invalid_arguments`；无诊断授权身份被拒；无 PII／堆栈 |
| OPS-12 | SC-12 | 文档同步：Skill／Wiki 三份拷贝逐字节一致、排除集与 `CONTROL_PLANE_TOOLS` 一致；`CLAUDE.md` 无运维规则正文；§1.2 分配表与题库／REQ-0226 正文无矛盾 |
| OPS-13 | 门禁 | 定向 vitest（`ops-probe*`、`ops-probes-a2`、`ops-probe-mcp-wiring`、`ops-probe-usage-and-routing`、`admin-roles`、前端权限草稿镜像）全绿；`tsc --noEmit`、`lint:spec-docs`、`lint:inventory-stage`、`lint:terminology` 通过 |

## 执行顺序

1. OPS-R0 → OPS-13（单测门禁）→ OPS-12 → OPS-02 → OPS-01／OPS-03 → OPS-04／OPS-05 → OPS-06／OPS-07 → OPS-08／OPS-09 → OPS-10。
2. OPS-11 在切片 B 交付并通过独立评审后执行。
3. 浏览器臂、`audit_coverage` 新增字段（A3）、切片 C 动作类不在本套件必做；出现即记为范围外，不得写成 PASS 证据。

## 判定纪律

- 单测全绿 ≠ 套件 PASS；必须有 Docker 真实升级后的 MCP 跑次落盘（`runs/`）。
- 任一必做 FAIL／BLOCKED 保留，整套不得 PASS／PASS WITH GAP。未交付的 OPS-11 保持 NOT RUN 时，整套不得判 PASS。
- 不得把 REQ-0226 的统计答复或 REQ-0225 的发布权威结果算进本套件通过条件。
- 夹具仅用 lean 档；不重灌规模底座。

## 跑次

- （尚无）
