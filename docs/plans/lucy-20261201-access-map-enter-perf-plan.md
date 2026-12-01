# 访问关系图进入性能 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 访问关系图进入性能 Plan |
| 文档类型 | Plan |
| 版本 | v1.0（定稿） |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261201-access-map-enter-perf-spec.md) |
| 适用范围 | 终稿。配对 Spec 为 S3（实现中）。开发授权已发生（2026-12-01）；不代表可上线 |
| 输出位置 | docs/plans/lucy-20261201-access-map-enter-perf-plan.md |
| 稳定 ID | REQ-0154 |
| 状态 | S3｜v1.0 实现中（2026-12-01 委托人明示「授权开发」）。本轮完成步骤 1–4（代码＋单测 9/9 绿）；未 Docker 重建、未跑 UAT，步骤 5 浏览器验证未做。≠ 可上线 |
| 授权边界 | 开发授权已发生（2026-12-01「授权开发」），仅限本轮验证范围（代码＋单测；无 Docker 重建／UAT）。UAT 取证与可上线仍未授权 |
| 验收 | SC-01 至 SC-08。测试台未跑 |

> **For agentic workers（开发授权之后）:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development（推荐）或 executing-plans。未获开发授权不得执行下列改代码步骤。

**Goal:** 让规模档下 `/admin/access-map` 同筛选暖进入亚秒级可读，并避免同键并发全量构图打挂健康检查。

**Architecture:** 在 `GET /api/admin/access-map` 外包同键 TTL≤60s 缓存与**进程内** single-flight；在 `routes/access-map.ts` 的 HTTP 序列化层删除 `pathRefs` 字段（不改 `buildAccessMap` 内部返回）；前端 `admin-access-map` 查询 `staleTime≥60s`。

**Tech Stack:** Fastify admin 路由（`webui/server/admin/routes/access-map.ts`／`access-map.ts`）、React Query（`AccessMap.tsx`）、Docker 规模档。

## Global Constraints

- 主路径可用性优先：合法治理用户仍能打开访问关系图并读授权／访问对照。
- 验收必须在 Docker **规模档**；浏览器与 API 耗时分列。
- 导航不改；桑基语义合同不改；`buildAccessMap` 内部 pathRefs 保留给治理快照／语义测。
- 术语遵守 `webui/docs/00-product-terminology-standard.md`。
- 未获开发授权不得改运行代码。

---

## 目标

暖进入 p50≤800ms；暖 API≤300ms 或本地缓存（取证形态见 Spec SC-02）；同键并发至多一次全量构建且 health 存活；默认 HTTP 响应无 `pathRefs` 键且 ＜1.10MB；冷启动不劣于登记基线。

## 开工前置

- 终稿确权已发生（2026-12-01）；仍须获得开发授权后，才可改运行代码。
- 验收使用本机 Docker 规模档（`uat:scale-baseline` 退出 0）。
- 不改导航。

## 实施顺序（授权后）

1. **红灯夹具**：为 access-map 路由增加可注入时钟／可断言「build 次数」的单测（同键二次 hit、并发 single-flight、默认 HTTP 体无 `pathRefs` 键）。
2. **进程内 single-flight＋TTL 缓存**：在 `registerAccessMapRoutes` 或紧邻处实现；键含规范化 query＋授权身份摘要＋窗界；TTL≤60s。
3. **HTTP 序列化**：在 `routes/access-map.ts` 的 `reply.send` 路径删除 `pathRefs` 字段；**禁止**改 `buildAccessMap` 返回；**禁止**响应 `pathRefs: []`。
4. **前端 staleTime**：`AccessMap.tsx` 的 `useQuery` 设 `staleTime: 60_000`（可保留 `placeholderData`）。
5. **浏览器验证**：规模档按 SC-01／02／05／07 记 wall 与 API 分列；SC-02 路径 (2) 须 Network 导出／录屏证 0 条 access-map；SC-03 压同键并发并查 health。

## 主要文件

- Modify: `webui/server/admin/routes/access-map.ts`（缓存／单飞／HTTP 删字段）
- Modify: `webui/server/admin/access-map.ts`（仅当键摘要辅助函数落此处；**不**剥内部 pathRefs）
- Modify: `webui/src/pages/admin/AccessMap.tsx`（`staleTime`）
- Test: `webui/server/__tests__/` 下新增或扩展 access-map 路由／缓存测
- 对照：既有 access-map 语义测与 `governance-snapshot` 不得因内部返回被改而红

## 验收

对应 Spec SC-01 至 SC-08；测试台 `UAT-SUITE-ACCESS-MAP-ENTER-PERF` 的 AME-01 至 AME-08。未跑完不得写成通过。

## 完成定义

- 暖进入浏览器 p50≤800ms；暖 API p50≤300ms，或 Network 证 0 条 access-map 且 resident-line 可见。
- 同键 5 并发全量构建 ≤1 次；health 连续 200。
- 默认 HTTP 响应无 `pathRefs` 键且 ＜1.10MB；counts 守恒。
- 冷启动 API p50≤6000ms、浏览器 p50≤7000ms。
- 改筛选换键；一次已授权问数成功。

## 风险

| 风险 | 缓解 |
|---|---|
| 缓存键漏字段导致串筛选 | 键与 `parseAccessMapQuery` 全字段对齐；SC-07 |
| 授权刚改仍显示至多 60s 旧图 | TTL 上限写入 Spec；依赖既有快照披露 |
| 误改 `buildAccessMap` 返回或置空 `[]` | Spec／本 Plan 硬冻结 HTTP 删字段；夹具断言无键；语义测／governance-snapshot 回归 |
| SC-06 裁完仍 ≥1.10MB | 禁止现场放宽；走 Spec 修订（推导：1.30×≈0.8） |
| 只做前端 staleTime、后端仍打挂 | SC-03 强制进程内单飞／存活；禁止只改前端收口 |

## 浏览器验证

- 路由：/admin/access-map
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-12-01 | S1 草稿 Plan |
| v1.0 | 2026-12-01 | 随 Spec v1.0 终稿：R1 取证、R2 HTTP 删字段、T1 进程内单飞、T2 体积修订门禁 |

## 关联

- Spec：[lucy-20261201-access-map-enter-perf-spec.md](../specs/lucy-20261201-access-map-enter-perf-spec.md)
- UAT：[UAT-SUITE-ACCESS-MAP-ENTER-PERF](../qa/uat/suites/access-map-enter-perf/suite.md)
- 需求：[REQ-0154](../backlog/entries/REQ-0154-access-map-enter-perf.md)
