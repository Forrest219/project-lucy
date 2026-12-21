# 单一工具注册表与持久操作兼容迁移 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan |
| 架构对齐 | MCP §2.2 · MCP §4.4 · MCP §6.1 · MCP §6.3 · MCP ADR-01 · MCP ADR-02 · MCP ADR-03 · MCP ADR-04 · AUTH-06 · AUTH-12 · AR-02 · AR-04 · AR-05 · ADJ-002 · ADJ-004 · ADJ-005 |
| 版本 | v1.0 |
| 日期 | 2026-12-19 |
| 目标版本 | v0.44.0 |
| 状态 | S5｜功能合同已收口（2026-12-19 委托人确认；[收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)；≠ 可上线；≠ 发布取证） |
| 本次优化计划版本 | v0.44.0 |
| 本次优化批次 | P0 |
| 授权边界 | 委托人批准终稿与开发落地至 S5，并于 2026-12-19 明示确认 S5 收口 |
| 测试台 | [UAT-SUITE-MCP-TOOL-REGISTRY](../qa/uat/suites/mcp-tool-registry-and-compatibility/suite.md)（PASS WITH FINDINGS） |
| 验收 | [Spec](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) SC-01–SC-12；见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md) |

## 目标

以单一 `ToolRegistry` 收口分散在五处的工具清单与硬编码前缀分支，在 `v0.44.0` 让标准 MCP 客户端**零改配默认切换至 `canonical` 零代号规范工具面**，同时通过最小主能力准入、`instructions` 历史规程旧名映射桥、全响应面（含错误与续查恢复回执）工具名同源派生、跨别名稳定幂等及 WebUI 角色工具页双轨保真，实现 **P1 问数用户 100% 无感升级且前置元数据往返净减少**。

## 开工前置

1. 独立终稿确权、明确运行开发与验证授权；计划版本标签不是开工口令。
2. 开线前先与 `main` 最新基线对账：核对同车 `REQ-0284 v0.6-draft`（排序别名与错误信封统一，含 `order_by_conflict` 唯一公开 `reason: "invalid_arguments"`）、`REQ-0212 v0.3-draft`（明细未就绪引导）、`REQ-0273`（行策略 SQL 条件）、`REQ-0200`（鉴权顺序）、`REQ-0205`（双 Profile 校验）以及 `0.43` 合入主干的 `REQ-0278`（行受限源只读元数据白名单投影）、`REQ-0282`（物理表名解析与 `nameKind`）、`REQ-0259`（失败解释）、`REQ-0257`（消费采集）和可能合入的 `REQ-0264`／`REQ-0175`，确保零回退继承。
3. 遵循三步串行集成编排：先就位 `REQ-0200`＋`REQ-0205` 双 Profile 护栏 → 再合入本条 **Step A（内部注册表同源派生＋角色工具页双轨保真，默认外部面暂不切）** → 最后合入 **Step B（默认切换 `canonical`＋全响应面同源派生＋错误信封层去代号＋内置 `skills/` 同步）**。
4. 最低充分夹具档为 `lean`（引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），优先复用本机已有 Docker named volume，不触发万表重灌；既有历史证据不冒充本增量证据。

## 实施步骤（已落地）

1. **Step A1 · 声明式 `ToolRegistry` 与消费者同源收口**：建立无循环依赖的注册表声明模块（冻结 Spec §2.2 基线 23 默认 + 1 条件 `data_session_begin` = 24 规范条目精确映射、6 前缀白名单校验、`AbsoluteDeny` 代码护栏、`min_legacy_grant` 与 `param_whitelist_map`）；将 `proxy/acl.ts`、`ops/control-plane.ts`、`metric-tools.ts`、`admin/mcp-tools.ts`（完全替换原 32 项静态数组，并与 `REQ-0264` 新工具共享单一清单）、`lib/rolePermissionDraft.ts`、`RoleToolGrants.tsx` 及问询追踪／消费统计分类器（`usage-classification.ts`、`inquiry-capture.ts`、`question-cost-*`）全部切换为注册表派生，清除 `startsWith("lucy_")` 分支，将 `data_template_run` 归正至 `DataPlane`。
2. **Step A2 · 合并工具准入、提速 Schema 与跨别名持久幂等**：
   - 实现存量 `access.yaml` 最小主能力准入与子视图按权裁剪（保障 `demo_readonly` 等只勾 `lucy_read_source`／`lucy_catalog` 角色无损直通），实现 `obs_status_get`／`obs_inventory_list` 空参按已授裁剪＋`obs_wiki_inventory_list` 独立隔离；
   - 为 `data_catalog_list` 增加 `scope`／`connection_id`／`query` 关键词过滤与分页，为 `data_schema_get` 增加 `sources[]`（1~4 表批量读）＋内联静态新鲜度，并完整保留 `REQ-0278` 与 `REQ-0282` `name_kind` 逻辑；
   - 仅对 `param_whitelist_map` 控制键执行 `camelCase`↔`snake_case` 合一与异值拒绝（保护业务字段名与正文不被改写）；在原持久写锁与事务内接通 `(instance_binding, original_actor_namespace, operation_namespace_id, idempotency_key)` 跨别名唯一认领、旧 `plan_id` decoder 及删后回执查回。
3. **Step A3 · WebUI 角色工具权限页双轨读写保真**：改造 `/api/admin/mcp-tools`、`rolePermissionDraft.ts` 与 `RoleToolGrants.tsx` 展示规范能力与兼容旧名来源标记，确保打开存量 v2 角色未触碰工具分节时 `rolePermissionDraftHash` 零变化，预设按钮与翻译防御合规。
4. **Step B · 默认 `canonical` 切换、全响应面同源派生与内置规程同步**：
   - 开启标准会话默认 `canonical` profile（保留 `X-MCP-Tool-Profile: legacy` 逃生、逐请求合法性校验与会话中途换头 `400 TOOL_PROFILE_MISMATCH` fail-closed，以及 `tools/call` 旧别名兼容）；将 `mcp-proxy.ts` 正常及 `localInitializePayload` 降级 `serverInfo.name`、上游握手 `clientInfo.name` 切换为 `"semantic-mcp-gateway"`（同步纳入 `request-client-meta.ts` `LUCY_SELF_NAMES`）；将 `mcp-proxy.ts` 全部 6 处 `"lucy_proxy"`（含 `drain_abort`）切换为 `originLayer: "mcp_gateway"`，超时分类切为 `kind: "gateway_*"`；
   - 将三条 `instructions` 路径（含 `canonical` 下的轻量历史规程旧名映射桥）以及 `inquiry-feedback.ts`、`source-ambiguity-gate.ts`、预算续查回执中的 `next_step`／`recovery`／`feedback.next_tools` 全部接入会话 profile 动态工具名派生；
   - 同步更新仓库内置 `skills/` 下规程文件中的旧工具名引用，并同步更新 `scripts/gates/lint-codename-freeze.mjs`（含 `lint-codename-freeze.test.mjs`）与 `webui/config/codename-freeze-baseline.json`：扫描入口切至 `ToolRegistry`，`listedTools` 单调清零（27 → 0），存量 `lucy_*` 仅允许向降级方向迁入 `callOnlyAliases` 且总并集严格单调非增。

## 验收

按 Spec SC-01–SC-12 逐项执行正反对照与局部故障注入：
- **Day-0 第一梯队（5～10 分钟）**：① 未改配存量 v2 Token 默认 `canonical` 首笔纯 MCP 目录→批量读结构→查询独立真值成交；② 读取含旧工具名文本的自定义私有 Skill 规程后模型直接映射调用规范工具成交（零宿主本地报错）；③ 预算续查／歧义恢复回执返回规范工具名并成功续接；④ 干净写窗下在 `/admin/roles/:roleId` 完成一笔工具授权变更保存且运行时存活。
- **完整矩阵**：跑通 `legacy` 逃生头、最小主能力准入与越权负控、白名单参数归一化（含 `customerId` 业务列名零篡改）、跨别名幂等并发／崩溃重放、`REQ-0278`／`REQ-0282` 元数据回归、`branding.yaml` 正交不变性及前台浏览器分列计时。2026-12-19 已完成隔离 Docker arm64 实机验证（见 [S5 跑次](../qa/uat/suites/mcp-tool-registry-and-compatibility/runs/2026-12-19-tier2-s5-docker-uat/report.md) 与 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)），判定 **PASS WITH FINDINGS**。

## 浏览器验证

- 路由：/admin/roles/new、/admin/roles/:roleId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：本机运行沙箱阻止 Chromium 创建 `ProcessSingleton` 套接字与访问 `Crashpad` 目录，未执行 Playwright 前台浏览器 DOM 渲染（作为 Finding 如实披露于 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)）；`/admin/roles`、`/admin/roles/uat_tier2_full`、`/admin/roles/lucy_admin` 路由 200 OK 及角色／Agent／Token CRUD 接口均实测通过。

## 完成定义

本条已于 2026-12-19 经隔离 Docker arm64 实机验证并获委托人明示确认推进至 **S5｜功能合同已收口**（测试台判定 **PASS WITH FINDINGS**，详见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)），保留沙箱无头浏览器 DOM 渲染受限与精简无业务库容器两项 Finding 留待后续发版候选验证补齐；本条收口不表示可上线，也不构成发布取证。

## 风险

- **存量私有 Skill／Wiki 硬编码旧名引发宿主本地拒绝**：通过 `canonical` `instructions` 内置旧名→规范名映射桥＋仓库内置 `skills/` 同步更新双重兜底，并由 SC-11 真实客户端验证。
- **多合一工具误杀存量部分授权角色或导致空参 403**：严格执行最小主能力准入＋子视图按权裁剪，以及 `obs_status_get`／`obs_inventory_list` 空参按已授返回＋`obs_wiki_inventory_list` 物理分离（SC-02）。
- **参数归一化误改用户业务列名或与 `0.43`／`0.44` 同车改动冲突**：限制为协议控制键显式白名单映射（SC-03），强制继承 `REQ-0278`／`REQ-0282`（SC-08），并按三步串行 PR 顺序与 `REQ-0273` 合流。
- **存量角色打开即脏状态或洗改未触碰 YAML**：草稿解析保留原底层字面量快照直到用户显式编辑工具分节（SC-12）。
