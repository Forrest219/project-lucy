# REQ-0252 · 2026-12-30 最新集成候选 lean 全矩阵补验

**PASS WITH FINDINGS** · v0.45.1 · S5 · 候选 `7e76df5b5`（`integration/v0451-s5-1230`） · [前轮记录](https://github.com/Forrest219/project-lucy/blob/7e76df5b5035655e5ff7da68626d153f80fa9656/docs/qa/uat/suites/req0252-catalog-filter-and-cursor/runs/2026-12-30-codex-round2.md) · [用例](../cases.md) · [夹具](../fixtures.md) · [UAT-MIP](../../mcp-inquiry-performance/suite.md)

本轮在最新集成提交 `7e76df5b5` 上补齐 **SC-01～SC-10 与 SC-12 全变体（含独立物理表名）** 的全真隔离验收，**11/11 全部 PASS**，消除「跨候选借绿」缺口；结合前轮已实测的 302s 过期、4096 淘汰、同卷双进程续页、发送前 `catalogProof` 截断、全局策略降级恢复、lean 20 并发/取消、原候选 `target-10k` 两轮 5000 项 25 页遍历及本轮局部 MCP 计时对照（`7.03 ms / 9.72 ms` vs 主干 `9.9 ms`），2026-12-30 委托人拍板采用 **方案 B**，同意本条功能合同以 **`PASS WITH FINDINGS`** 收口 **`S5`**。

## Findings（未验证范围，划归 v0.45.1 Release Gate 必过项）

以下两项为本轮未覆盖范围，明确登记为 **v0.45.1 Release Gate（发布取证）必过项**，本条功能合同收口不替代发布取证，历史原版 v0.44.0 S5 与原套件结论亦独立保留：

1. **最新集成候选 `7e76df5b5` 上的 `target-10k` 复测与万表高并发/取消/宿主预算耗尽组合（SC-11）**：原候选 `0e3d3e9ad` 已跑通隔离 `target-10k` 两轮 5000 项 25 页遍历（单页中位 127～143 ms，零重零漏），lean 已跑通 20 并发满额繁忙与取消；本机当前无现存 `target-10k` 具名卷且宿主机剩余磁盘仅 3.6 GiB（未强行重灌），由 v0.45.1 Release Gate 规模环境兜底验证。
2. **`mip linked` 专项 [UAT-MIP](../../mcp-inquiry-performance/suite.md) 正式认可跑次**：今日正式恢复预检（`actions/runs/52586174560`）仍为 HTTP 402 未进入矩阵；保留 `suite-faces.json` 中 `mip: linked` 风险标记不改档，系统级性能门禁由 v0.45.1 Release Gate 统一取证。

## 环境与隔离边界

- 候选代码：`integration/v0451-s5-1230`（`7e76df5b5`），通过 Compose override 只读挂载 `webui/server` 与 `webui/config` 至底座镜像 `project-lucy:req0363-s5`（`sha256:51431bc84664`，Lucy `0.45.1`，KTX `0.16.0`）。
- 隔离项目：双套 Docker SQLite lean 栈 `lucy-uat-0252-s5-on`（开启目录缓存，`56181`/`58883`）与 `lucy-uat-0252-s5-off`（`LUCY_CATALOG_CACHE_DISABLED=true`，`56182`/`58884`）。均经正式 `/api/auth/bootstrap` 与 `/api/semantic-assets/reindex` 确认执行层 `verified` 且 `degradedAgents=[]`。
- 夹具与角色：两连接 `alpha`（56 表，其中 `a_rates` 绑定独立物理表名 `phys_vendor_ledger`，`hidden_rates` 隐藏，`no_desc_tbl` 无描述，`p00_pad`～`p50_pad` 51 张填充表耗尽 8192 UTF-16 预算，`z_terms` 位于尾部）与 `beta`（`a_rates` 跨连接同名、`b_only`）。6 个合成身份覆盖完整正控、仅连接、旧 `lucy_catalog`、旧 `kx_catalog`、无目录直查、双角色 `u_split`（`role_branch_a` + `role_branch_b`）。角色热更新均走正式 `PATCH /api/admin/roles/:roleId`（`dryRun=false` 带 `version`）。未操作客户环境，敏感令牌与真实游标均未入库。

## 逐项判定（候选 `7e76df5b5`）

| 编号 | 判定 | 本轮实测结果与覆盖边界 |
|---|---|---|
| SC-01 | PASS | 严格客户端按真实 `tools/list` schema（`additionalProperties=false`，含 `scope`/`connection_id`/`connectionId`/`query`/`limit`/`cursor`）校验空参（57 项）与定向 `query` 送达；`keyword` 客户端本地拦截，协议直送服务端拒绝 |
| SC-02 | PASS | `sources`（`alpha`）得 `a_rates`、`z_terms` 且连接清单为空；`all` 跨连接得 `alpha.a_rates`、`beta.a_rates`、`alpha.z_terms` 且连接清单仅含 `alpha`、`beta`；`connections`（`query=alp`）仅得 `alpha` 且来源为空；未知连接统一返回空页（`has_more=false`，无 `next_cursor`） |
| SC-03 | PASS | `connection_id=alpha` + `connectionId=ALPHA` 同值合一；9 组负例（双键异值冲突、纯空白 `query`、`limit=0/201/1.5/"10"`、空 `cursor`、未知 `scope`、未知键 `offset`）双路径拒绝且不回落全量；纠正后同身份检索 `仓储盘点` 得 `alpha.main.b_stock` |
| SC-04 | PASS | 共同词、相斥词（`b_stock`）、不存在词（空）、大小写 `RATES`（`a_rates`）、**独立物理表名 `phys_vendor_ledger`（精准命中 `alpha.main.a_rates`）** 均符合真值；跨字段拼接 `stock仓储`、字面 `%`/`*`、隐藏词 `hidden_only` 均返回空 |
| SC-05 | PASS | 57 项空参宽页总描述恰为 8192 UTF-16 码元，`missing`（`no_desc_tbl`）/`present`/`truncated`（`z_terms`）三态齐全；检索 `尾部专词` 在截断前精准命中 `alpha.main.z_terms`（返回 `present`）。换位与删词对照另见 [v0-recheck](2026-12-29-codex-v0-recheck.md) |
| SC-06 | PASS | `limit=1` 逐页得 `a_rates` → `z_terms` 且末页 `has_more=false` 无游标；重放同一游标仍得 `z_terms`；`limit=2` 恰满页直接结束；51 项 `页界样本` 默认页长翻两页（50 + 1）与 `limit=200` 单页并集逐项一致 |
| SC-07 | PASS | 换词、换页长、换范围、换连接、未知游标、换身份（`u_legacy_lucy`）6 类旧上下文全部拒绝，提示移除 `cursor` 从首页重开，不泄旧项；重开首页正常。302s 过期、4096 淘汰与同卷双进程续页另见 [v0-recheck](2026-12-29-codex-v0-recheck.md) 与 [boundary](2026-12-29-codex-boundary.md) |
| SC-08 | PASS | 仅连接角色 schema 仅含 `connections`，越权叠 `limit=0` 仍优先报权限拒绝（审计 `tool_forbidden`），`query=a` 页长 1 依次得 `alpha` → `beta`；旧 `kx_catalog` 角色规范入口与旧别名可用且禁止 `connections`/`lucy_catalog`；无目录角色不声明目录工具、直送拒绝，但已知来源 `data_schema_get`/`data_query_run` 直查成功；双角色 `u_split` 三代不拼权（初始仅见 `alpha.a_rates`、可单读甲不可查甲、可查乙不可读乙 → 给乙补 `lucy_catalog` 后可见甲乙两项且乙仍不可读定义 → 撤回后旧游标拒绝、暖缓存不再返乙、已知乙直查仍可用） |
| SC-09 | PASS | 开启缓存（冷/暖）与关闭缓存（独立栈）逐页成员与终止信号完全一致；管理接口热收窄移除 `z_terms` 后，新旧会话旧游标立即拒绝、目录仅见 `a_rates`、读 `z_terms` 被拒；恢复权限后旧游标不复活、新首页恢复两项。发送前屏障与策略降级另见 [boundary](2026-12-29-codex-boundary.md) |
| SC-10 | PASS | `legacy` profile 空参 `lucy_catalog` 57 项顺序与规范空参一致；`connection_list` 别名可用且试图扩张 `scope=all` 被拒；已知来源 `data_query_run` 直查不增加目录调用 |
| SC-11 | FINDING（拆归 Release Gate） | 局部实测与原候选万表两轮 5000 项 25 页遍历（见 [legacy-retest](https://github.com/Forrest219/project-lucy/blob/7e76df5b5035655e5ff7da68626d153f80fa9656/docs/qa/uat/suites/req0252-catalog-filter-and-cursor/runs/2026-12-29-codex-legacy-retest.md)）及 lean 20 并发/取消（见 [boundary](2026-12-29-codex-boundary.md)）均通过；2026-12-30 委托人拍板方案 B，将最新候选 `target-10k` 重测、万表高并发/取消/宿主预算耗尽组合与 `mip linked` 专项 [UAT-MIP](../../mcp-inquiry-performance/suite.md) 正式跑次划归 **v0.45.1 Release Gate 必过项** |
| SC-12 | PASS | 同一授权快照宽页与窄页成员、顺序、终止信号和续页边界完全一致，可复核交接 `REQ-0357` |

## 审计隐私与局部 MCP 计时

- **审计零泄露**：核查 `lucy-uat-0252-s5-on` 容器内 `/data/lucy/.ktx-ui/audit.sqlite` 的 `access_log` 共 246 条目录审计行（`allowed`: 159、`invalid_arguments:data_catalog_list:parameters`: 39、`invalid_arguments:data_catalog_list:cursor`: 33、`tool_forbidden`: 15），检索词（含中文业务词、隐藏词、独立物理表名 `phys_vendor_ledger`）与游标值明文泄露均为 **0**。
- **局部 MCP 计时**（同一隔离 SQLite lean 栈与 `u_full` 身份，预热 1 次后连续 5 次客户端往返中位数，错误 0；对比基线引用 [第二轮](https://github.com/Forrest219/project-lucy/blob/7e76df5b5035655e5ff7da68626d153f80fa9656/docs/qa/uat/suites/req0252-catalog-filter-and-cursor/runs/2026-12-30-codex-round2.md) 主干 `86af9177b` 空参对照 9.9 ms，仅作局部对照，不替代 `mip linked` 专项）：

| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---:|---:|
| MCP 计时 | 空参目录（57 项） | 9.9 ms | 7.03 ms |
| MCP 计时 | 定向筛选目录（采购折扣，缓存开） | 9.9 ms | 9.72 ms |
| MCP 计时 | 定向筛选目录（采购折扣，缓存关） | 9.9 ms | 11.07 ms |
| MCP 计时 | 已知来源单源直查（`a_rates.row_count`） | 354.4 ms | 374.39 ms |

## 清理

`lucy-uat-0252-s5-on` 与 `lucy-uat-0252-s5-off` 均已按项目前缀执行 `docker compose down`（保留具名卷），未影响同机其他容器与卷。
