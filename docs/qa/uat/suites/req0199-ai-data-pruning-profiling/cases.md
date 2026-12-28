# UAT-SUITE-REQ0199-AI-DATA-PRUNING-PROFILING 用例清单

## 验证边界

**ADPP-09 与字段暴露归因**　复用发布、索引和版本就绪证明，固定候选、数据、角色与问句，只切换一个允许修剪的目标列并等同步完成。核对原可见、隐藏后不可读、合法指标仍可查，再恢复验证。引用字段仍受保护，明细拒绝规则不放宽。

记录两侧请求、拒绝子码和指标真值。边界或合法查询异常才转对应修复。误选改善另需真实误选问句。共享会话按原 ID 去重，保留 ADPP-09、原 MIP 和首败复测。 [投入决定与证据](../../../../backlog/entries/REQ-0199-ai-data-pruning-and-profiling.md#来源与背景)

## 原验收用例

> 逐条对齐 `REQ-0199` Spec `SC-01`–`SC-10` 与交互合同 `E1`–`E18`；最低充分夹具档：`lean` 隔离 Docker。

| 用例 ID | 覆盖 SC | 档位 | 测试步骤与核心断言 |
| --- | --- | --- | --- |
| `ADPP-R0` | `SC-01`, `SC-06` | `lean` | 核验硬前置 `P1-26`（`REQ-030-047`）已合入且 `UAT-EXPOSURE-02-R`／`03`／`04` 全绿；运行 `npm run lint:codename-freeze`、`npm run lint:design-system`、`npx tsc --noEmit` 与新增 Vitest 单测全部 0 失败；核验容器 `gitSha` 与只读探查配置（全局并发 2、单连接 1） |
| `ADPP-01` | `SC-01` | `lean` | 在隔离 Docker 中通过 WebUI 与 `gov_field_exposure_set` 写入宽表裁剪草稿并发布激活；确认台账仅落盘 `<contentRoot>/exposure/<conn>/<source>.yaml`、KTX 上传列表不含 `exposure/**`、publish 与 reindex 全程零 `composeOverlay` 报错 |
| `ADPP-02` | `SC-02` | `lean` | 分别在 MySQL、PostgreSQL、SQLite 宽表夹具调用 WebUI 预览 API 与 `gov_table_preview`（测试 `limit=20`、`limit=200` 钳制至 `100`、超长 2KB 文本列与大载荷）：断言返回 `<= 100` 行、单格 `<= 512B`、总载荷 `<= 256 KiB`、`truncated: true`、`rowCountEstimated` 准确标注，SQL 拦截器断言默认路径零 `SELECT COUNT(*)` 发出；对未支持引擎（如未认证 Hive）断言显式返回 `501 PROFILING_ENGINE_UNSUPPORTED` |
| `ADPP-03` | `SC-03` | `lean` | 调用 WebUI 画像 API 与 `gov_table_profile`（`sampleRows=1000` 及 `sampleRows=9999` 钳制至 `5000`）：断言准确识别全空列（`all_null`）、单值常量列（`single_constant`）与冗余技术列（`technical_noise`）；已被指标／维度／Row Policy 引用的列标记 `referenced: true` 且不进入一键建议裁剪；300s 内二次读取命中缓存，`refresh: true` 触发重算 |
| `ADPP-04` | `SC-04` | `lean` | 保存字段暴露草稿后未发布前，用普通问数方 MCP 执行 `lucy_query` 断言线上仍按旧代次全列可查；尝试隐藏被指标或 Row Policy 引用的列，`dryRun: true` 与正式保存均返回 `409 FIELD_EXPOSURE_REFERENCED` 与精确引用清单；移除冲突后保存并发布激活，确认 MCP 发现面隐藏未暴露列且点名查询返回 `field_not_exposed` |
| `ADPP-05` | `SC-05` | `lean` | 注入慢表查询（>5000ms 预览 / >8000ms 画像）断言硬超时中止并返回中文可执行提示；同时发起 3 个并发探查请求（或同连接 2 个并发请求）断言超限请求立即返回 `429 PROFILING_BUSY`；探查高压期间同步采样 `/api/livez` 与数据面 MCP `lucy_query` 确认零阻塞与零超时 |
| `ADPP-06` | `SC-06` | `lean` | 核验 `CANONICAL_CONTROL_PLANE_TOOLS` 与 `CONTROL_PLANE_TOOLS` 仅登记 `gov_field_exposure_get`、`gov_field_exposure_set`、`gov_table_preview`、`gov_table_profile`（零 `lucy_ops_*` 名称）；通过 `gov_field_exposure_set` 写入草稿后在 WebUI `TableEditor` 读取并反向修改，断言双端状态 100% 一致且幂等键重试不重复写入 |
| `ADPP-07` | `SC-07` | `lean` | 使用 Explorer 身份、系统运维-only 身份、以及仅获连接 A `OpsGrant` 的治理身份分别调用 4 个 `gov_*` 工具与管理 REST API 访问连接 B：全部按先鉴权后参数校验（`REQ-0200`）fail-closed 返回 `403`；核查控制面审计日志确认记录治理操作摘要且不包含任何样本行明文值 |
| `ADPP-08` | `SC-08` | `lean`（真浏览器） | 真实前台 Chrome `1920×1080` 打开 `/catalog/:conn/:schema/:table`「字段」页签（`E1`–`E9`）与 `/connections/enabled-tables` 快速探查抽屉（`E10`–`E18`），记录浏览器与 API 分列计时：验证空态、局部加载、超时／429／409 B1 冲突错误、0 条筛选、部分截断弱提示、唯一 primary 按钮、常驻「业务暴露裁剪 ≠ 列级安全」口径，并确认无样本 CSV 导出按钮、无单单元格复制按钮、无新增主导航或页内分页 Tab |
| `ADPP-09` | `SC-09` | `lean` | 对未配置字段暴露台账的存量业务表执行 MCP `lucy_query` 与 WebUI 表结构编辑保存：确认全列暴露语义与主路径 100% 兼容，关联 `UAT-MIP` 无时延退化 |
| `ADPP-10` | `SC-10` | `lean` | 对已裁剪宽表调用 `profileTableColumns` 与 `gov_field_exposure_get`，断言输出的 `exposedColumns`、`approxDistinct`、`nullRate`、`isUniqueCandidate` 与 `sampleTopValues` 严格排除未暴露列且满足 `REQ-0116` 下游 Join 推断消费契约 |
