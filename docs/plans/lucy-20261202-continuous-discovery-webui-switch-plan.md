# 持续感知 WebUI 开关（连接卡）Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 持续感知 WebUI 开关（连接卡）Plan |
| 文档类型 | Plan |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261202-continuous-discovery-webui-switch-spec.md) v1.0、审阅 P0／P1、2026-12-02 云端走查、REQ-0166 读取边界 |
| 适用范围 | 配对 Spec v1.0 的实施记录与待执行验收 |
| 输出位置 | docs/plans/lucy-20261202-continuous-discovery-webui-switch-plan.md |
| 稳定 ID | REQ-0167 |
| 状态 | S5｜功能合同已收口（2026-12-07，[收口记录](../reviews/2026-12-07-req0167-s5-closure-record.md)）；测试台 **PASS**（[r4 补证](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-07-kscc-dws-r4.md)）。≠ 可上线 |
| 授权边界 | 委托人于 2026-12-02 授予开发授权；可改运行代码 |
| 验收 | SC-01 至 SC-12，结果见测试台 |

> **For agentic workers（开发授权之后）:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development（推荐）或 executing-plans。未获开发授权不得执行下列改代码步骤。

**Goal:** 在连接概览提供连接级持续感知配置，收拢 Schema 行的感知信息和清单入口，保证操作列可用。对应 Spec 190 §7.9 和 P6。

**Architecture:** 卡头下方独立 `discovery-config` 条带；资格对齐 `supportsTableList`；可写＝`me.role==="owner"` 且非 open；React Query 为唯一事实源（无乐观更新）；Schema 列只读。

**Tech Stack:** React／React Query、`ConnectionOverview.tsx`、`useAuthOptional`、既有 discovery API；可选抽出 `DiscoveryConfigControls.tsx`。

## Global Constraints

- 主路径可用性优先；写／读失败诚实。
- 验收：Docker lean＋**required 鉴权**；合格连接≥1 Schema。
- 不改 Spec 190 探测语义；不改导航；不改 `requireOwner`→`requireOwnerForOps`。
- 关闭态间隔 disabled；禁乐观更新。
- 文案「仅所有者可调整持续感知配置」；专业节点 `translate="no"`／`notranslate`。
- 未获开发授权不得改运行代码。

---

## 目标

owner 在合格连接上可启停并在开启时改间隔。Schema 行可独立查看感知结果、展开清单并维护启用表范围。现有写权限、失败处理、停扫证据和 MCP 主路径继续纳入验收。

## 开工前置

- 终稿确权 + 开发授权之后才可改运行代码。
- **Owner 判定**：`useAuthOptional()?.status?.me?.role === "owner"`（参考 `McpPlayground.tsx`）。**禁止**复用「编辑连接」禁用条件（`ops_evidence`／sqlite／athena／`!host`）。
- **鉴权模式**：读 auth status 中的 mode（或等价）；open → 整组 disabled＋提示。验收栈必须 required。
- **资格**：镜像 `resolveWireProtocol`＋`supportsTableList`；`OPS_EVIDENCE_CONNECTION_ID` 整组不渲染。
- 不改导航文件。

## 实施顺序（授权后）

1. **红灯页测／组件测**：mock GET／PUT；owner 开启发 PUT；关闭态改 select 0×PUT；非 owner／open 0×PUT；ops_evidence 无 testid；不支持协议 disabled；GET error 示错；无乐观：失败后 checked 仍为旧缓存。
2. **独立条带 DOM**：在 `card-header` 与 Schema 表之间插入 `pl-connection-discovery-config`；不碰 `.pl-connection-card-meta`。
3. **写路径**。用 `useMutation`、`setQueryData`／`invalidateQueries`，提交在途禁用控件，复用既有 Toast。验证配置写入与 worker 状态落盘的进程内一致性，利用同一文件的串行更新与轮次版本检查或等价机制，覆盖关闭时旧轮次收尾及多连接并发写入。仅在兑现既有合同所需处调整服务端内部写入，保留 API 契约。
4. **文案／a11y／翻译防御**：提示句与后端一致；`role="switch"`；`notranslate` 包裹连接相关专业节点。
5. **Schema 行展示**。移除行级间隔与重复开关状态。渲染上次感知、尚未感知、暂停原因及非零差异，约束内容在各列范围内换行。核对长文案与清单展开时的鼠标和键盘操作。
6. **库内表清单**。复用 `LiveTableListCell` 和 `purpose=manual` 按需读取，保留入口及展开区的现有 `data-testid`。用 `live-schemas` 计数作为按钮标签。核对计数缺失、空清单、失败重试、协议不支持和清单读出后计数仍来自库内目录。
7. **浏览器验证**。执行 SC-01～SC-12。SC-05 跨过实际 tick 和原计划探测时间，记录至少 35 秒及在途旧轮次收尾后的停扫证据。SC-06 附并发写入回归证据，SC-07 记录过渡窗，SC-10～SC-12 记录截图、操作、网络请求与分列计时。

## 主要文件

- Modify: `webui/src/pages/connections/ConnectionOverview.tsx`
- Modify: `webui/src/components/connections/SchemaDiscoveryCells.tsx`
- Optional Create: `webui/src/components/connections/DiscoveryConfigControls.tsx`
- Optional: 共享 `supportsLiveTableList(conn)` 与 server 口径对齐（若抽前端工具）
- Test: `webui/src/__tests__/connection-overview.test.tsx`
- Review: `webui/server/admin/live-discovery.ts` 与 `webui/server/live-table-discovery.ts` 的配置写入／worker 落盘一致性及对应回归
- Style: 既有 connections CSS／design tokens（独立条带间距，避免挤 meta）

## 验收

2026-12-02 工作树核对：连接卡有独立配置条，沿用 owner／open 权限。库内表数作为清单入口，不支持的协议不能展开。配置写入串行化并按 `revision` 校验在途轮次，关闭后禁止新探测。成功快照写入后才推进 `lastCompletedAt`，失败或暂停时可显示上次成功时间。委托人反馈分轨评审问题已修正，合审通过。 [配置条](../../webui/src/components/connections/DiscoveryConfigControls.tsx) · [Schema 行](../../webui/src/components/connections/SchemaDiscoveryCells.tsx) · [后台感知](../../webui/server/live-table-discovery.ts)

Spec SC-01～SC-12 对应 DWS-01～DWS-12。以现有手动接口和自动轮询行为独立验收。DWS-12 使用共同 `listReady` 记录有表、空清单和失败的到达时间，性能门槛与 MySQL 通道隔离由 REQ-0166 单独取证。

## 完成定义

- 独立条带＋资格＋owner／open 纪律＋关闭态间隔锁定＋无乐观更新＋GET 错误态＋停扫可证＋过渡态文档化。
- Schema 操作独立可用，感知结果和非零差异可读。库内表数同时是唯一的清单入口，三类计数保留各自来源。

## 风险

| 风险 | 缓解 |
|---|---|
| 误用「编辑连接」权限集 | Plan／单测钉死 `me.role==="owner"` |
| open 联调 401 | 产品 disabled；UAT 钉 required |
| meta 区拥挤 | 独立条带，禁止塞入 meta |
| 感知长文案遮挡行内动作 | 列内换行，展开与收起分别核对鼠标和键盘操作 |
| 合并入口后误用清单长度，或丢失无计数时的读取路径 | 保留库内目录计数，未知时提供「查看表清单」，使用不同口径的夹具验证 |
| 关闭改间隔触发 paused 重置／审计 | 关闭态 select disabled |
| PUT 后列变「感知失败」被误判 | SC-07／DWS-07 写明过渡窗 |
| 乐观更新竞态 | 禁止；RQ 单一事实源 |
| 旧轮次落盘覆盖已确认设置 | 用配置版本隔离状态落盘，覆盖关闭时在途、改间隔和多连接并发 |

## 浏览器验证

- 路由：/connections
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13
- 证据：未执行

## 场景取证

在本机 Docker demo lean＋required 鉴权的真实前台 Chrome 中，记录导航至 Schema 表可操作、展开至共同 `listReady` 与实际 API 耗时，分列登记于 UAT 跑次。

交互合同的全状态矩阵待补齐。跨到期停扫见 [DWS r2](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-02-codex-dws-r2.md)。双卡并发、暂停恢复、布局、快照失败和清单重试见 [DWS r3](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-02-codex-dws-r3.md)。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-02 | 初稿 |
| v0.2-draft | 2026-12-02 | 吸收审阅 P0／P1：owner／open／资格／落位／关闭间隔／无乐观／GET 失败／文案 |
| v0.3-draft | 2026-12-02 | 补充操作列、连接卡配置和清单入口的实施步骤及浏览器验收 |
| v0.4-draft | 2026-12-02 | 与 REQ-0166 共用清单定位和 `listReady`，独立判定页面功能 |
| v1.0 | 2026-12-02 | 委托人确认终稿，同步 Spec S2 |
| — | 2026-12-02 | 委托人授予开发授权，同步 Spec S3 |
| — | 2026-12-02 | 实现落地并通过合审，同步 Spec S4｜待验收。UAT NOT RUN |

## 关联

- Spec：[lucy-20261202-continuous-discovery-webui-switch-spec.md](../specs/lucy-20261202-continuous-discovery-webui-switch-spec.md)
- UAT：[UAT-SUITE-DISCOVERY-WEBUI-SWITCH](../qa/uat/suites/continuous-discovery-webui-switch/suite.md)
- 需求：[REQ-0167](../backlog/entries/REQ-0167-continuous-discovery-webui-switch.md)
