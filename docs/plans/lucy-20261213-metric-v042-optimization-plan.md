# Lucy v0.42 指标模块优化 Plan

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-13 |
| 范围 | `REQ-0240`、`REQ-0241`、`REQ-0242`；仅 0.42 指标模块 |
| 不纳入 | `REQ-0243`（v0.50 飞轮）、0.43 Trace/问询体验、其他 0.42 功能 |
| 当前基线 | 指标代码与上次 UAT 冻结候选 22/22 文件 SHA256 一致；上次判定 FAIL |
| 当前结果 | 3 PASS / 8 FAIL / 12 NOT RUN / 3 BLOCKED；不可上线 |
| 执行约束 | 先落盘与任务拆解，再实现；完成 CR review 后进入隔离 Docker UAT；Docker 最多两轮，结束后终止并汇报 |
| 架构对齐 | MCP §2.2 · MCP §6.1 · AUTH-02 · AR-04 · ADJ-001 |
| 状态 | S4.2｜P0 合同修复与两轮定向 Docker UAT 已完成；完整 26 用例与浏览器补充验证进行中 |
| 授权边界 | 委托人授权在 0.42 指标模块内继续推进 S5；不做 MIP 压力测试；最多 3 轮 Docker；发现问题可优化或新建 Spec |
| 验收 | 26 个主用例 + 13/14/15 子矩阵 + 浏览器 E1–E9 + Ops 只读 + 500/2000 巡检三臂全部有真实回执；无未说明 NOT RUN/BLOCKED |

## 目标

在 0.42 指标模块（`REQ-0240`／`REQ-0241`／`REQ-0242`）内完成 P0 合同修复、独立 CR、Docker UAT 与浏览器验证，给出可核验的 S5 放行结论。MIP 本轮排除。

## 开工前置

- 冻结候选：commit、镜像 digest、`VERSION`、Compose 项目与身份。
- 真实 Docker、真实浏览器 1920×1080、真实 API/MCP；不用单测替代 UAT。
- 每轮保存脱敏回执、截图、时序与失败尝试；最多 3 轮。

## 验收

- P0：规范 YAML、nullable、字段保真、跨域事务、MCP 门控/规范名/断链、14g、健康性能。
- 浏览器：E1–E9、Ops 只读、无治理权限、原生 xlsx/CSV。
- 性能：500 指标/2000 语义源表冷/暖/失效 p95 ≤150ms。
- 发布门禁：`button-feedback` B4 通过；无未说明 NOT RUN/BLOCKED。

## 风险

- 跨进程 journal lease、legacy `unit` 投影、缓存容量等非阻断项仍可能在下期暴露。
- 原生 Excel 应用宿主、MIP、真实 Agent 行为若未验，必须明确豁免而非默认通过。
- 3 轮后仍无法收口时，落盘全过程、证据与差距分析，不虚构 S5。

## 1. 失败归因

| 编号 | 失败 | 根因 | 代码位置 | 修复方向 |
|---|---|---|---|---|
| MC-G01 | 规范 YAML 加载失败；nullable 治理输入 400 | `schema_version` 写死数值 `1`；条目未注入父域；治理可空字段未允许 `null` | `webui/shared/metric-schema.ts:3`、`:56-63`、`:254-259`；`webui/server/metric-store.ts:219-282` | 规范版本改为 `"1.0"` 并兼容旧 `1`；解析前注入父域；`null -> undefined` |
| MC-G02 | `metric_type/datatype/format` 创建后被剔除；MCP 不返回 `format` | `MetricItemSchema` 未声明字段，Zod strip；MCP read 投影缺失 | `webui/shared/metric-schema.ts:133-165`；`webui/server/proxy/metric-tools.ts:302-319` | 补齐字段与格式对象；API/MCP 全字段往返 |
| MC-G03 | 跨域移动第二次 rename `EPERM` 后源/目标双份半写 | 目标先写、源后写，无快照/回滚/journal | `webui/server/metric-store.ts:533-554` | 双文件事务：预检、快照、临时文件、提交、回滚、恢复 journal |
| MC-G07-FF | FF=1 无已认证目录时，工具隐藏但直调 200 空列表 | 门控只在 `tools/list`，执行入口未再校验 | `webui/server/proxy/mcp-proxy.ts:10357`、`:10423`；`webui/server/proxy/metric-tools.ts:226`、`:327` | 执行入口统一门控；不可用返回 `tool_not_available` |
| MC-G07-Agent | 断链指标被读取后仍发起失效 `lucy_query` | 断链仍返回完整 `binding`；指令未明确禁止 | `webui/server/proxy/metric-tools.ts:357-398`；`webui/server/proxy/mcp-proxy.ts:3504`；`webui/config/data-qa-instructions.md:25` | 断链只返回业务口径 + `bindingHealth` + `queryAllowed:false`；强化指令；必要时加查询侧护栏 |
| MC-G07-Perf | 冷读 p95 847.5ms、失效 308.5ms，超过 150ms | 每次 health 全量 stat/解析指标与语义层 | `webui/server/metric-checks.ts:118-194`、`:196-293`、`:437-498` | 启动预热、持久化索引、按 mtime 增量、有界并发、按 ID 计算 |
| 14g | 零动作时确认禁用，与用例字面冲突 | `actionable === 0` 直接禁用；Spec 未定义零动作提交 | `webui/src/components/metrics/MetricImportModal.tsx:351-365` | 先拍板：保留禁用并补 Spec/用例，或允许确认并返回 0 写入回执 |
| 24 | `button-feedback` 门禁失败于 `roles.ts:4990` | 既有 roles 写回未检查 `rolled_back/recovery_required` | `webui/server/admin/roles.ts:4990` | 单独立项修复或明确门禁豁免；指标套件不能记 PASS |
| 13/25 | 原生 Excel 应用、MIP 基线 BLOCKED | 环境无 Excel 宿主；MIP 缺档位/题库/基线 | 测试环境 | 补宿主与 MIP 证据；否则由委托人明确移出本批放行门槛 |

## 2. 多 Agent 任务清单

| Agent | 责任 | 主要文件 | 交付物 |
|---|---|---|---|
| Schema Agent | P0-1 契约、版本兼容、nullable、字段保真 | `webui/shared/metric-schema.ts`、`webui/server/metric-store.ts` | 失败测试、修复、golden fixture |
| Store Agent | P0-2 双文件事务、回滚、journal、恢复 | `webui/server/metric-store.ts` | 故障注入测试、恢复证据 |
| MCP Agent | P0-3 门控、规范名、别名、断链投影、ACL | `webui/server/proxy/metric-tools.ts`、`mcp-proxy.ts`、`acl.ts`、`question-experience.ts`、`usage-classification.ts` | 门禁/ACL/规范名测试 |
| Perf Agent | P1-1 健康索引预热、持久化、增量、按 ID 计算 | `webui/server/metric-checks.ts` | 冷/暖/失效 20 样本 p95 |
| UI Agent | P1-2 14g 零动作、部分写入回执、前台交互 | `webui/src/components/metrics/MetricImportModal.tsx`、`webui/src/pages/Metrics.tsx` | 前台证据与文案 |
| External Agent | roles B4、Excel 宿主、MIP 依赖 | `webui/server/admin/roles.ts`、UAT 环境 | 修复或豁免记录 |
| CR Reviewer | 独立代码审阅，确认不放宽合同 | 全部差分 | CR 结论与阻断项 |
| UAT Agent | 冻结候选、隔离 Docker、26 用例与子矩阵 | `docs/qa/uat/suites/metric-catalog/` | 两轮内真实回执与最终报告 |

## 3. 执行顺序

1. **Phase 0**：冻结基线（commit、镜像、`VERSION`、候选 manifest），为每个 FAIL 先补失败测试。
2. **Phase 1**：P0-1 Schema 与字段保真；跑 `02/04`。
3. **Phase 2**：P0-2 跨域事务；跑 `05/06/15g`。
4. **Phase 3**：P0-3 MCP 门控、规范名、断链行为；跑 `19/20/21/22/23`。
5. **Phase 4**：P1-1 健康性能；跑 `18`。
6. **Phase 5**：P1-2 14g 与部分写入回执；跑 `14/15`。
7. **Phase 6**：外部门禁 `24/13/25`。
8. **Phase 7**：CR review 通过后重建冻结候选。
9. **Phase 8**：隔离 Docker 全量 UAT，最多两轮；每轮保存候选 SHA、镜像 digest、身份、夹具、原始回执。
10. **Phase 9**：两轮结束或达到退出条件即停止，输出真实差距、未闭合项、可上线/不可上线/条件上线结论。

## 4. Docker 轮次与终止条件

- **最多两轮 Docker 测试**。
- 每轮必须使用同一候选冻结、同一 Compose 项目、同一身份与夹具；不得混用旧证据。
- 第一轮用于复现已确认 FAIL 并验证 P0 修复；第二轮用于全量 26 用例与子矩阵复验。
- 出现以下任一情况即终止并汇报，不再开第三轮：
  - 两轮完成；
  - 候选不一致或无法冻结；
  - 关键前置缺失（无 Docker、无可用身份、无夹具、无 MIP 档位）；
  - 修复引入新的 P0 合同失败。
- 不用局部 PASS 覆盖整套 FAIL；未执行记 `NOT RUN`，缺前置记 `BLOCKED`。

## 5. Definition of Done

- 26 个主用例全部 PASS，13/14/15 子矩阵有证据；没有未说明的 `NOT RUN` / `BLOCKED`。
- 规范 YAML、nullable、`metric_type/datatype/format` 全字段往返。
- 跨域移动无半写；失败不返回成功；恢复路径可重试。
- FF 关闭/无认证目录时工具不可见且不可直调；断链不触发查询。
- 500/2000 巡检冷/暖/失效 p95 ≤150ms。
- CR review 通过；未通过则不得进入 Docker 放行结论。
- 不修改测试期待凑绿；不混用旧候选证据。

## 6. 待拍板

1. 跨域事务边界：接受“失败 + 可恢复 journal”，还是要求失败立即原状态？
2. 14g 零动作：保留禁用确认并补 Spec/用例，还是允许确认并返回 0 写入回执？
3. MIP：本批执行，还是明确将 `UAT-MCAT-25` 移出指标放行门槛？
4. `roles.ts` B4：本批修复，还是单独立项/申请豁免？
