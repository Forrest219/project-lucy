# 面向 AI 的数据修剪闭环与字段／行级快速数据探查（WebUI + Ops MCP 同构）实施计划（Plan）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 面向 AI 的数据修剪闭环与字段／行级快速数据探查实施计划 |
| 文档类型 / 版本 | Plan / v1.0 |
| 稳定 ID | `REQ-0199`（[需求正文](../backlog/entries/REQ-0199-ai-data-pruning-and-profiling.md)） |
| 阶段 | S4.2 |
| 撰写日期 | 2026-12-25 |
| 目标版本 | `v0.46.0`（原 `0.45-AI-W1` 第一顺位 `P1-0`；2026-12-28 委托人批准自 `v0.45.0` 推迟） |
| 架构对齐 | 治理面 §2 · 治理面 §3 · MCP §1.6 · MCP §6.1 · AUTH-02 |
| 状态 | S4.2｜v1.0 联验失败返工中。[P1-26](https://github.com/Forrest219/project-lucy/pull/266) 已独立合入，02-R、03、04 复测通过。 功能场景通过，[最新执行语义复测](../qa/uat/suites/req0199-ai-data-pruning-profiling/runs/2026-12-27-s5-retest.md)在首次发布后真实 Agent 会话仍为 9 个正确、6 个失败，未达 S5。 |
| 授权边界 | 2026-12-27 委托人指示 #266 合并复测通过后推进 REQ-0199 与 REQ-0116 至 S5 并本地提交，保持原有导航。 |
| S2 终审 | [2026-12-25 S2 独立终审记录](../reviews/2026-12-25-req0199-s2-independent-review.md)（READY） |
| 验收 | 对齐配对 Spec §3 `SC-01`–`SC-10` 与交互合同 `E1`–`E18`，见 [`UAT-SUITE-REQ0199-AI-DATA-PRUNING-PROFILING`](../qa/uat/suites/req0199-ai-data-pruning-profiling/suite.md)；隔离 Docker `lean`（含 MySQL／PostgreSQL／SQLite 宽表样本）＋Admin API＋控制面 MCP＋真实前台 Chrome `1920×1080` |
| 配对 Spec | [REQ-0199 Spec](../specs/lucy-20261225-req0199-ai-data-pruning-and-profiling-spec.md)（`S4.2｜v1.0`） |

> **[2026-12-28 投入决定](../backlog/entries/REQ-0199-ai-data-pruning-and-profiling.md#来源与背景)**　停止按共享失败总数扩改。先核对发布和索引就绪，环比、退货和参数错误分别按复现原因处理。保留 ADPP-09 及 MIP。 [验证步骤](../qa/uat/suites/req0199-ai-data-pruning-profiling/cases.md#验证边界)

## 目标

1. **解除字段暴露端到端断点**：以硬前置 `P1-26`（`REQ-030-047`）将台账迁出 `semantic-layer/<conn>/_exposure/` 至 `<contentRoot>/exposure/<conn>/<source>.yaml`，消除 KTX `reindex_failed`。
2. **建成共享探查与修剪后端**：沉淀 `field-exposure-service.ts` 与 `table-profiling-service.ts`，实现受控只读样本预览（硬 `LIMIT <= 100`、元数据估算行数、预算舱壁）、轻量字段画像与结构化裁剪建议。
3. **双端同构交付**：在控制面注册 4 个冻名令合规的 `gov_*` MCP 工具，并在 WebUI `/catalog/:conn/:schema/:table` 与 `/connections/enabled-tables` 接入真实字段暴露开关、样本预览与画像，向 `REQ-0116` 输出稳定的净表画像契约。

## 开工前置

1. **S2 设计与治理门禁（已闭环）**：`OQ-1`–`OQ-3`（全选方案 A）、4 条新术语登记（§4.2）、交互评审 `Q1–Q6`、测试台 `UAT-SUITE-REQ0199-AI-DATA-PRUNING-PROFILING` 与独立终审均已于 2026-12-25 闭环，同批完成 [`P1-26`（`REQ-030-047`）](../specs/lucy-20261114-field-exposure-ledger-landing-fix-spec.md) S2 终稿确权。
2. **Wave 0 硬前置实施（已完成）**。[P1-26](https://github.com/Forrest219/project-lucy/pull/266) 已独立合入，02-R、03、04 复测通过。
3. **`REQ-0199` 开发放行（已授权）**。2026-12-27 委托人指示 #266 合并复测通过后推进 REQ-0199 与 REQ-0116 至 S5 并本地提交，保持原有导航。

## 分波任务拆分（预估合计 3.5–4.5 人周）

| 波次 / 任务 | 核心改动范围 | 对应验收 | 预估 |
|---|---|---|---|
| **Wave 0（硬前置）：`P1-26` 台账落点迁移** | `webui/server/proxy/field-exposure.ts`、`field-exposure-publish.ts`、内容根 `CONTENT_DIR_NAMES`；将台账迁至 `<contentRoot>/exposure/<conn>/<source>.yaml` 并隔离 KTX 上传 | `SC-01` | 0.5 人周 |
| **T1：共享字段暴露草稿服务与 B1 引用预检** | 新增 `webui/server/governance/field-exposure-service.ts` 及管理 REST 路由；支持单表／批量草稿读写、`dryRun`、幂等键与 B1 引用冲突明细；确保草稿与线上激活态严格隔离 | `SC-04`、`SC-09` | 0.7 人周 |
| **T2：受控只读探查与轻量画像引擎** | 新增 `webui/server/governance/table-profiling-service.ts`，复用 `schema-structure.ts` 只读通道；实现元数据行数估算（禁默认 `COUNT(*)`）、硬 `LIMIT`/超时/字节截断、并发舱壁（全局 2／单连接 1）、单趟轻量统计画像、裁剪建议规则与 300s 内存缓存，并导出 `REQ-0116` 净表契约 | `SC-02`、`SC-03`、`SC-05`、`SC-10` | 1.0 人周 |
| **T3：4 个控制面无头 MCP 工具（冻名令合规）** | 在 `webui/server/mcp/tool-registry.ts`（`CANONICAL_CONTROL_PLANE_TOOLS`）与 `webui/server/ops/control-plane.ts`（`CONTROL_PLANE_TOOLS`）注册 `gov_field_exposure_get`、`gov_field_exposure_set`、`gov_table_preview`、`gov_table_profile`；接入 `REQ-0251` 数据治理职责包与 `OpsGrant` 连接级鉴权及脱敏审计 | `SC-06`、`SC-07` | 0.6 人周 |
| **T4：WebUI 字段暴露与探查交互接入** | `webui/src/pages/TableEditor.tsx`（「字段」页签接入真实开关、筛选、画像列、建议应用、样本预览抽屉与固定口径提示）；`webui/src/pages/connections/TableWhitelist.tsx`（接入「快速探查」抽屉与快速修剪保存） | `SC-08`、`E1`–`E18` | 0.9 人周 |
| **T5：自动化测试、门禁与隔离 Docker 验收** | 补齐 Vitest 单元/越权/契约单测，跑 `lint:codename-freeze`、`lint:design-system`，在隔离 Docker `lean`（含宽表夹具）执行全链路 API + MCP + 真实前台 Chrome 验收 | `SC-01`–`SC-10` | 0.5 人周 |

## 风险与回退边界

- **大表探查拖慢源库或控制面**：严格执行元数据行数估算（零默认 `COUNT(*)`）、硬 `LIMIT <= 100`（预览）／`<= 5000`（画像）、硬超时中止与并发舱壁（`429 PROFILING_BUSY`）；源库异常仅影响探查面板，不阻断表结构编辑。
- **权限越界风险**：探查工具仅限控制面治理通道且按连接级 `OpsGrant` 校验；Explorer 角色与普通 MCP 通道不可见、不可调用，样本内容绝不落盘审计表。
- **回退策略**：`P1-26` 台账迁移独立前置；若探查功能触发线上源库压力，可通过控制面配置开关将探查并发设为 `0` 瞬时熔断，不影响字段暴露基础开关与已有语义发布。

## 验收

- 全量通过配对 Spec §3 `SC-01`–`SC-10`：覆盖 `P1-26` Wave 0 隔离复测、跨引擎受控样本预览（零默认 `COUNT(*)`）、字段轻量画像与裁剪建议、草稿与 B1 引用门禁闭环、探查并发舱壁与超载限流（`429 PROFILING_BUSY`）、4 个 `gov_*` 控制面工具与越权隔离矩阵、WebUI `E1`–`E18` 前台交互及面向 `REQ-0116` 的净表画像契约。
- 最低充分夹具档：隔离 Docker `lean`（含 MySQL／PostgreSQL／SQLite 已认证宽表样本源与治理测试 Token），并过 `npm run lint:codename-freeze` 与 `npm run lint:design-system`。

## 完成定义

- `P1-26`（`REQ-030-047`）台账迁移与 KTX 隔离复测绿灯；`REQ-0199` 全部任务 `T1`–`T5` 与对应 Vitest 单测合并并通过。
- 隔离 Docker `lean` 中 API + 控制面 MCP + 真实前台 Chrome `1920×1080`（`E1`–`E18`）全量留证并通过独立 UAT 终审，同步回写 `docs/governance/e2e-ledger.md`、`docs/qa/uat/INDEX.md`、`docs/backlog/README.md` 与 `docs/README.md`。

## 浏览器验证

- 路由：/catalog/:conn/:schema/:table、/connections/enabled-tables
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：未执行
