# Lucy v0.44.0 客户测试环境部署与现场验证指南

> 文档类型：客户测试环境部署、回退与 20 项现场销项操作手册（Runbook）
> 适用版本：`v0.44.0` 客户测试验证候选（`productionReady=false`，未经 GitHub 受保护 runner 放行链）
> 创建日期：2026-12-21（Asia/Shanghai）
> 关联手册：[现场复验与销项清单](20261220-v662110f1-field-verification-closure-runbook.md) · [执行层卡死恢复 SOP](semantic-execution-stale-recovery.md)

---

## 一、版本定位与适用边界

1. **交付定位**：本版直接跳过 `0.43.1` 补丁，基于包含 Wave 5（`PR #172–#179`）与 Wave 6（`LUCY-009`、`LUCY-037`）的 `0.44.0` 冻结候选构建 `linux/amd64` 离线测试包，面向客户**测试环境**开展现场验证与存量问题销项。
2. **明确边界**：
   - 本包为**客户测试验证候选**（`productionReady=false`），未通过 GitHub 受保护 runner 自动放行链；请勿直接部署至客户生产环境。
   - 原规划的无头运维 MCP（`REQ-0264` Schema Manifest MCP、`REQ-0175` Wiki 正文 MCP）已顺延至 `v0.45.0`，不在本版验证范围内。
   - **安全默认项（`REQ-0137`）**：RLS 受保护表分析型查询扩展的 4 把 Kill-Switch 与 4 把 Phase 0 标志全部**默认 `false`**，升级后行为与既有行级权限安全边界保持一致；如需专项灰度测试，须由管理员显式开启并单独核验。

---

## 二、升级前强制准备与备份（禁止跳过）

> **硬性回退原则**：本版升级后若需回退，**一律执行停服卷恢复（Restore）**，**禁止**仅依赖 `helm rollback`（Helm 回滚不会还原持久化卷中的配置、SQLite 审计热库与索引状态）。

1. **核对交付三元组**：部署前核对交付包随附的三元组完全一致：
   - 源码提交 SHA（40 位）
   - 客户镜像 Digest（`linux/amd64` 单架构，`sha256:...`）
   - 离线包文件名与 `SHA256`（并确认 `verify-customer-upgrade-package.py` 独立复验通过）
2. **核对引导密钥**：确认 `webui-bootstrap-token` 与离线包成套就绪。
3. **停服并执行完整卷备份**：
   - 停止正在运行的 Lucy Pod / 容器实例，避免备份期间 SQLite 与配置文件出现半写状态。
   - 对挂载数据卷（含 `ktx.yaml`、`config/`、`webui/config/access.yaml`、`.ktx-ui/`、审计库与索引目录）执行完整归档，落盘 `initial-backup.json` 与 `backup-<timestamp>.tgz`。
   - 计算并记录 `backup-<timestamp>.tgz` 的 `sha256sum`，确认备份归档可正常 `tar -tzf` 列表读取后再继续升级。
4. **回退预案**：若升级后 2 分钟首检或 P0 必测项出现阻断故障，立即停服、清空目标卷、按已校验的 `backup-<timestamp>.tgz` 原位解压恢复，再切回旧版镜像启动并复核 `/api/health`。

---

## 三、MCP 协议兼容与逃生配置（`REQ-0252`）

本版引入统一规范的 MCP 工具注册表与分类命名，对既有客户端采取**无感兼容**策略：

| 项目 | `v0.44.0` 默认行为 | 老客户端兼容与逃生方案 |
|---|---|---|
| `tools/list` 工具命名 | 默认 `canonical` profile（`data_*` / `metric_*` / `wiki_*` / `skill_*` / `gov_*` / `obs_*`） | 若存量宿主硬编码校验旧工具名列表，在 MCP 请求头追加 `X-MCP-Tool-Profile: legacy` 即可切回旧版清单 |
| `tools/call` 工具调用 | 同时接受规范名与存量旧工具别名 | 存量直接按旧名发起的 `tools/call` 自动路由至规范实现，无需立刻改写提示词或脚本 |
| `serverInfo.name` | 中性化为 `semantic-mcp-gateway` | 若监控或客户端断言硬编码旧服务端名，请同步更新为 `semantic-mcp-gateway` |
| 权限校验顺序（`REQ-0200`） | 未授权工具或子动作在参数校验与对象读取前直接拒绝 | 属预期安全收紧；若出现新拒绝，先核对角色授权配置而非参数格式 |

---

## 四、升级后 2 分钟健康首检

服务启动就绪后，按以下 4 步完成快速首检（全部通过再进入功能复测）：

1. **版本与提交对齐**：请求 `GET /api/health`，确认：
   - `lucyVersion` 为 `0.44.0`
   - `gitSha` 与交付三元组中的冻结 SHA 一致
2. **执行层与连接健康度（`LUCY-009`）**：请求 `GET /api/admin/mcp-runtime/status` 与 `GET /api/admin/semantic-execution/status`，确认正常业务连接健康度清晰，未被内部运维连接 `lucy-ops` 的未激活态拖成 `unknown`。
3. **明细就绪自检（`REQ-0286` / `REQ-0212`）**：查看管理端明细就绪状态卡片（`detailReadiness`）；若升级后提示需要确认索引代次，按管理端引导执行一次零变更同步索引（`reindex`），确认展示「已重新确认代次；无内容变更」且纯明细查询恢复可用。
4. **基础 MCP 握手抽检**：使用测试 Token 发起 `initialize` 与 `tools/list`，确认默认返回 `canonical` 规范工具集且 `serverInfo.name = "semantic-mcp-gateway"`；附带 `X-MCP-Tool-Profile: legacy` 请求头可返回旧版工具集。

---

## 五、三梯队 20 项现场复验清单

本清单在 [现场复验与销项清单](20261220-v662110f1-field-verification-closure-runbook.md) 既有 18 项基础上，补齐 Wave 6 新增的 **`LUCY-009`** 与 **`LUCY-037`**，共 **20 项**；另附 1 项顺带补证（不阻断本轮）。

### 梯队 1：P0 必测闭环（8 项 + P0-2 `sn` 冒烟，全绿方可考虑转正）

| 台账 ID | 重点能力 | 通过标准与必留证据 |
|---|---|---|
| **`LUCY-022`** | 行权限渠道排除 + 账号例外 | 对受控表 `qa_rowperm_orders`（12 行）按正确载荷保存回读；受限身份调 `read_source` 正常返回元数据，查询行集精确等于 `[1,4,7,8,9,10]`（6 行）。留存保存回读 JSON 与双身份 MCP 回执 |
| **`LUCY-021`** | 对账冷启动 + 四维证据包导出 | ① `hours=24` 与 `hours=168` 正式对账返回 200 且 `asOfProof.ok=true`；② `GET /api/admin/audit/reconciliation/export?pack=closure_v1&hours=168&limit=50` 输出业务方/助手/表/资产四维 CSV 与 `completenessExplanation`；③ 缺 `ledger_seq` 仍 409 fail-closed |
| **`LUCY-031`** | 执行卡死观测与 SOP 恢复 + `sn` 冒烟 | ① `GET /api/admin/semantic-execution/status` 可见 `waitingDigest`/`waitingGeneration`/`releaseContext`；② 按恢复 SOP 执行 `reindex` + `recover(reverify)` 可解闸；③ 授权身份查 `dwd_cost_gpu_server_price_info_dtl.sn`（`dt=2026-12-09`）正常返回无 hidden 报错 |
| **`LUCY-036`** | 规范短名与物理表名双通 | 分别用规范短名与限定物理表名（`库名.表名`）读取同一授权表结构，均成功返回 |
| **`LUCY-027`** | 升级重启后明细自检与零变更重索引 | 核验 `detailReadiness` 自检与 WebUI 引导；待发布为 0 时零变更重索引显式展示代次确认文案，纯明细恢复成交 |
| **`LUCY-012`** | 正式导出追平稳定性（F01） | 投影追平 `1→0`、S 后新事件场景下正式导出不再误拒 409 |
| **`LUCY-013`** | SelectDB/Hive 慢拒绝回退（F02） | 慢合法语法拒绝后继续回退后续语法并正常返回字段 |
| **`LUCY-014`** | 30 天滚动窗口调用 ID 归属（AUDIT-01） | 重建后同一调用 ID 归属唯一、详情编号与流水一致 |
| **`LUCY-015`** | 宽表/多表混合权限缩批收敛（F04） | 整批 `deferred` 后客户端缩批收敛完成，留存完成态截图/日志 |

### 梯队 2：高频体验、Wave 6 与协议兼容快验（9 项）

| 台账 ID | 重点能力 | 通过标准 |
|---|---|---|
| **`LUCY-028`** | 过滤字段前置护栏 | 误填业务分组名 → 查库前拦截、`filter_field_is_segment`、`retryable=false`；不存在列名 → `invalid_filter_field`、`retryable=false`；正确列名或 `segments` 正常返回 |
| **`LUCY-037`** | Wave 6 报错归类与查询护栏 | ① 过滤普通字符串值不再被误判跨源；② 年份粒度错配与分组排序全空提前拦截；③ 字段不存在 / 语法不支持 / 真实权限不足三类报错清晰区分，非权限拒绝不再附带全量连接与表清单 |
| **`LUCY-009`** | Wave 6 `lucy-ops` 健康度隔离 | 业务连接正常且 `lucy-ops` 未激活时，整体连接健康度不再被标为 `unknown` |
| **`LUCY-002`** | 跨 Schema 同短名表保存与编译 | 全量保存与 Source Map 编译不再报 `duplicate_source_name` |
| **`LUCY-003`** | 无度量逐行明细 grain | 原两表逐行无度量明细采用元数据 grain 正常返回行数据与 SQL |
| **`LUCY-023`** | 访问日志来源 × 结果筛选计数 | 两类来源 × 三种结果组合计数清晰，不再默认混列独立鉴权失败 |
| **`LUCY-024`** | 企业品牌全局一致 | 刷新/重登/跨页后标题、Favicon、通知主题与正文均同步企业品牌 |
| **`LUCY-025`** | 帮助中心中性化 | 帮助中心抬头、导航与正文无残留内部代号 |
| **`LUCY-034`** | SQL Server / StarRocks 方言修复 | SQL Server 清理两段名配置后无 `Invalid object name`；StarRocks 中文列名/反引号查询正常 |

### 梯队 3：P2 体验快验（2 项）与顺带补证

| 台账 ID | 重点能力 | 通过标准 |
|---|---|---|
| **`LUCY-026`** | Excel 导入合并表头提示 | 合并表头（如 `A1:B1`）提示精确区间并建议取消合并；普通空列提示不变 |
| **`LUCY-035`** | Agent 弹窗角色选择器 | 支持搜索、分组与安全批量选择，长名称完整可读 |
| **顺带补证（不阻断）** | `REQ-0288` Phase 0 三笔查询后端对齐 | 采集客户环境对应三笔查询的后端执行对齐证据并归档，供后续迭代参考 |

---

## 六、QA 证据脱敏与回传格式

每条销项须同时具备 **修复版本/SHA + 验证环境 + 脱敏原始回执/截图**（脱敏要求：隐去 Token、真实凭据、内网 IP 与敏感业务明细）。执行完毕后按以下单行格式汇总回传，供研发侧批量将 `BUG-TRACKER.md`/`.csv` 中通过项由 `待验证` 推进至 `已关闭`：

```text
LUCY-xxx | PASS/FAIL/BLOCKED | 环境与SHA | 证据文件路径或关键回执摘录
```
