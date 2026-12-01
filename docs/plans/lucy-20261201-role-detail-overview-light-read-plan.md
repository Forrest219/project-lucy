# 角色详情概览轻量读取 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 角色详情概览轻量读取 Plan |
| 文档类型 | Plan |
| 版本 | v1.3 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261201-role-detail-overview-light-read-spec.md) v1.2；2026-12-01「授权定稿」 |
| 适用范围 | 配对 Spec v1.2 定稿。**开发授权未获得**前不得改运行代码。不代表可上线 |
| 输出位置 | docs/plans/lucy-20261201-role-detail-overview-light-read-plan.md |
| 稳定 ID | REQ-0151 |
| 状态 | S3｜v1.3。开发授权已获得（2026-12-01「授权开发」）。步骤 1–6 已实现并过单测／typecheck（2026-12-01）。步骤 7（UAT）本轮未授权未执行（ROL-01–07 NOT RUN）。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 配对 Spec 为 S3｜v1.3。**开发授权已获得**（2026-12-01「授权开发」，本轮限步骤 1–6＋单测＋CR；未 Docker 重建、未浏览器取证）。UAT 取证与可上线仍未授权 |
| 验收 | SC-01 至 SC-07（定稿同 v1.1）。测试台未跑 |

## 目标

Role 概览进入时不为候选表编辑打满全连接 `/tables`；概览首屏在预算内就绪；详情**关键**读路径结构性移出全量 Skill／Wiki 扫描且延迟达标；「可访问的表」编辑在预算内可用（含 deep link）；规模档可复测。

## 开工前置

- Spec／Plan **v1.2 定稿**（正文＝v1.1）。**须另获委托人明示开发授权**后，才可改本条运行代码。
- 验收使用本机 Docker **规模档**，且连接数 ≥ 8；否则规模用例 **BLOCKED**（不是 FAIL）。
- 不改导航。不重叠实现 REQ-0150 或重开 REQ-0131 DOM／batch 合同。

## 实施顺序

开发授权发生后，按下面顺序改运行代码。

1. **字段归属与消费方盘点（先于改 GET 形状）**  
   盘点所有读取 `GET /api/admin/roles/:roleId` 及 `skillAccess`／`wikiAccess`／`RoleDetail` 类型字段的调用方，至少包括：  
   - `webui/src/pages/admin/RoleDetail.tsx`（侧栏「上下文可见范围」）  
   - `webui/src/components/ObjectDetailDrawer.tsx`（`RoleDetailBody` 同路径 GET）  
   - 相关单测／E2E（`role-detail.test.tsx` 等）  
   产出：字段迁出／可选化／第二 GET 的兼容表（默认值、加载态、旧客户端容忍）。**未完成盘点不得改响应形状。**

2. **推迟 `/tables` fan-out（前端）**  
   改 `webui/src/pages/admin/RoleDetail.tsx`：`useQueries(.../tables)` 仅在 `activeSection` 需要候选表时 `enabled: true`（至少「可访问的表」；若行权限编辑也依赖候选，一并列入）。`tab=overview` 时 `enabled: false`。  
   同时关闭概览路径上的意外 refetch：`refetchOnWindowFocus`／`refetchOnReconnect`／`refetchOnMount` 不得在 `enabled=false` 被绕过时打出 `/tables`（以 SC-02 focus 探针为准）。补组件测：概览零 `/tables`；blur→focus 仍为零；切 tables／初始 `tab=tables` 才请求。

3. **避免 SPA 再进概览风暴**  
   为 `connection-tables` 设置合理 `staleTime` **且**保持概览 `enabled=false`。禁止「只加 staleTime、enabled 仍为 true」的伪修复。

4. **角色详情关键路径拆分（后端＋前端）**  
   在 `webui/server/admin/roles.ts` 的关键 `GET /api/admin/roles/:roleId`：**移出** `await loadAllSkills()`／`await listContextInventory()`（及由其派生、阻塞返回的 `skillAccess`／`wikiAccess` 全量汇总）。改为显式 `include=contextAccess`、独立 GET，或异步区第二查询。  
   前端：身份＋生效权限摘要走关键 GET；上下文可见范围走第二查询。按步骤 1 兼容表更新 `ObjectDetailDrawer` 等消费方（缺失字段时加载／空态诚实，不得抛未捕获异常）。  
   验收：SC-04 **结构性证明**＋关键请求 p50 ≤ 300ms（二者都要）。

5. **编辑入口回归（含预算）**  
   SPA 切「可访问的表」与 deep link `?tab=tables` 冷进均达 `candidatesReady`，p50 ≤ 1200ms（SC-03）。无永久「候选表加载中…」。大目录虚拟滚动仍归 REQ-0131。

6. **单测**  
   服务端：关键 GET 路径断言不调用全量 Skill／Wiki 扫描；第二路径可测。客户端：概览零 `/tables`（含 focus）；切 tab／deep link 有请求；上下文失败不打倒摘要；抽屉在缺可选字段时仍可用。

7. **测试台**  
   执行 `UAT-SUITE-ROLE-OVERVIEW-LIGHT`（浏览器＋计时分列；规模档连接 ≥ 8；环境不达标 → BLOCKED）。

## 验收

对应 Spec v1.2（定稿正文＝v1.1）的 SC-01 至 SC-07，测试台为 `UAT-SUITE-ROLE-OVERVIEW-LIGHT` 的 ROL-01 至 ROL-07。未跑完不得把本条写成通过。

## 完成定义

- 概览 `primaryReady` p50 ≤ 500ms（规模档、连接 ≥ 8、≥10 次硬进）。
- 概览观察窗口内 0 次 `/api/connections/*/tables`（含 blur→focus 探针）。
- 「可访问的表」SPA 切入与 `?tab=tables` deep link 的 `candidatesReady` p50 ≤ 1200ms。
- 关键角色读：**已移出**全量 Skill／Wiki 扫描，**且** p50 ≤ 300ms。
- 授权摘要可用；SPA 再进无 `/tables` 风暴；后台落稳（末个 `/api` 完成＋300ms 静默）p50 ≤ 800ms。
- 一次已授权 MCP 问数成功（冒烟）。
- 步骤 1 消费方兼容表已落地，抽屉等调用方无静默退化。

## 风险

- 若只加 `staleTime` 却仍在概览 `enabled: true`，首进、冷缓存与 **window focus** 仍会打满连接。必须以「概览零请求＋focus 探针」为证。
- 若关键 GET 仍 `await loadAllSkills()`，仅靠「现网 p50≤300ms」**不得**主张 SC-04 PASS。
- 若把候选表推迟过当且无预算，行权限／表授权首次切入会长时间卡在加载态。SC-03 预算与 P2 补偿路径强制覆盖。
- 若改响应形状不盘点 `ObjectDetailDrawer` 等消费方，抽屉会静默缺字段或运行时异常。
- 不得把 REQ-0131 的虚拟滚动缺口算进本条 PASS。

## 浏览器验证

- 路由：/admin/roles/:roleId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10
- 证据：未执行
