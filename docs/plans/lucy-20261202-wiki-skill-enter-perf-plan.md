# 业务 Wiki／业务 Skill 进入性能 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 业务 Wiki／业务 Skill 进入性能 Plan |
| 文档类型 | Plan |
| 版本 | v1.0（定稿） |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261202-wiki-skill-enter-perf-spec.md) v1.0 |
| 适用范围 | 终稿。配对 Spec 为 S2。委托人 2026-12-02 明示「授权定稿」；开发授权未获得。不代表可上线 |
| 输出位置 | docs/plans/lucy-20261202-wiki-skill-enter-perf-plan.md |
| 稳定 ID | REQ-0160 |
| 状态 | S5.func｜v1.0；功能合同已收口（2026-12-05）。UAT **PASS**（[wse-r1](../qa/uat/suites/wiki-skill-enter-perf/runs/2026-12-02-cursor-wse-r1.md)）；[收口](../reviews/2026-12-05-req0160-s5-closure-record.md)。≠ 可上线 |
| 授权边界 | 开发授权已发生（本轮范围：代码＋单测＋typecheck／lint） |
| 验收 | SC-01 至 SC-11。测试台未跑 |

> **For agentic workers（开发授权之后）:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development（推荐）或 executing-plans。未获开发授权不得执行下列改代码步骤。

**Goal:** 让规模档下 `/wiki` 与 `/skills` 暖进入亚秒级可读，消除 Wiki 同请求双扫，并把两边列表读缓存与前端 staleTime 对齐，避免每次进入全量扫盘。

**Architecture:** 前端两页 `staleTime: 60_000`（有限值）；Wiki `GET /api/wiki` 单次汇总盘面 summaries 后派生 directories，并加 TTL≤60_000 ms 进程缓存＋写／ACL 路径失效（`access` 仍实时算）；Skill `loadAllSkills` 的 `CACHE_TTL_MS=60_000`（写路径继续 invalidate）。不改 ACL／validation 列表字段语义。

**Tech Stack:** Fastify（`webui/server/index.ts` wiki 路由、`webui/server/wiki.ts`、`webui/server/skills/loader.ts`、`webui/server/admin/skills.ts`）、React Query（`WikiEditor.tsx`、`SkillList.tsx`）、Docker 规模档。

## Global Constraints

- 主路径可用性优先：合法治理用户仍能打开 Wiki／Skill 并进入详情。
- 验收必须在 Docker **规模档**且 Wiki≥300、Skill≥100；浏览器与 API 耗时分列；两页联合取证。
- 导航不改。
- 术语遵守 `webui/docs/00-product-terminology-standard.md`。
- 未获开发授权不得改运行代码。

---

## 目标

暖进入两页 primaryReady p50≤800ms；暖路径 0 条列表请求或每条 ≤300ms；Wiki 同请求单扫；冷启动不劣于登记预算；写后仍新鲜；health 存活；MCP 问数与可见 Wiki／Skill 读仍成功。

## 开工前置

- 终稿确权后，仍须获得开发授权，才可改运行代码。
- 验收使用本机 Docker 规模档（`uat:scale-baseline` 退出 0；Wiki≥300、Skill≥100）。
- 不改导航 IA。

## 实施顺序（授权后）

1. **红灯夹具（Wiki 单扫）**：为 `GET /api/wiki` 增加可测探针或单元包装，断言单次请求 `readWikiSummaries` 调用次数＝1；先红后绿。
2. **Wiki 消双扫**：改 `listWikiDirectories`（或 `GET /api/wiki` 编排）复用同次 summaries；禁止 `Promise.all` 里两次全扫。
3. **Wiki 列表缓存**：为盘面 summaries（`WikiSummaryBase[]`，按 `projectRoot` 隔离）加 TTL≤60s 进程缓存（`access` 仍按现行 `loadWikiAccessConfigSnapshot` 与 pending holds 计算）；在 `wiki.ts` 各写／上传／删除／移动／版本恢复／目录变更路径以及 `wiki-access-operation.ts`（`mutateWikiAccessUnlocked`）失效；单测覆盖 hit／miss／invalidate。
4. **Skill TTL**：将 `CACHE_TTL_MS` 从 `2000` 调整为 `60_000`（满足 ≤60s 上限纪律且与前端 `staleTime` 对齐），保留 `invalidateSkillsCache`／`loadAllSkillsFresh`；单测覆盖 TTL 与写失效。
5. **前端 staleTime**：`WikiEditor` 的 `queryKeys.wiki`、`SkillList` 的 `queryKeys.skills` 设 `staleTime: 60_000`（有限值，禁止 `Infinity`）；扩展既有 `wiki.test.tsx`／`skill-list.test.tsx`。
6. **浏览器验证**：规模档按 SC-01–SC-06／SC-09–SC-11 记 wall 与 API 分列；SC-02／04 留 Network 证据；SC-07 挂单测或探针证据；SC-10 压并发并查 health。

## 主要文件

- Modify: `webui/server/index.ts`（`GET /api/wiki` 编排）
- Modify: `webui/server/wiki.ts`（`listWiki`／`listWikiDirectories`／`readWikiSummaries` 缓存与复用、各写路径失效）
- Modify: `webui/server/wiki-access-operation.ts`（`mutateWikiAccessUnlocked` 触发 Wiki summaries 缓存失效）
- Modify: `webui/server/skills/loader.ts`（`CACHE_TTL_MS` 调整为 `60_000`）
- Modify: `webui/src/pages/WikiEditor.tsx`（`queryKeys.wiki` 增加 `staleTime: 60_000`）
- Modify: `webui/src/pages/skills/SkillList.tsx`（`queryKeys.skills` 增加 `staleTime: 60_000`）
- Test: `webui/server/__tests__/wiki.test.ts`、`webui/server/__tests__/wiki-access-routes.test.ts`、`webui/server/__tests__/skill-loader-validator.test.ts`、`webui/server/__tests__/skills-admin-api.test.ts`；`webui/src/__tests__/wiki.test.tsx`、`webui/src/__tests__/skill-list.test.tsx`
- 对照：Wiki／Skill 写路径、MCP Resource、Spec 193 access 字段不得无故变红

## 验收

对应 Spec SC-01 至 SC-11；测试台 `UAT-SUITE-WIKI-SKILL-ENTER-PERF` 的 WSE-01 至 WSE-11。未跑完不得写成通过。

## 完成定义

- 暖进入 `/skills`／`/wiki` 浏览器 primaryReady p50≤800ms；暖路径 0 条对应列表 API 或每条 ≤300ms（取证见 Spec）。
- Wiki 同请求单扫可机证；Skill／Wiki 列表 TTL 纪律成立。
- 冷启动预算达标；写后仍新鲜；health 存活；一次问数＋一次 Wiki／Skill 读成功。

## 风险

| 风险 | 缓解 |
|---|---|
| 只做前端 staleTime、Wiki 仍双扫 | SC-07 强制单扫探针；禁止只改前端收口 |
| Skill TTL 拉长导致 ACL 列表陈旧 | 写路径 invalidate；授权热路径继续 `loadAllSkillsFresh` |
| Wiki 缓存吞掉刚上传／ACL 变更 | 写／上传／目录／access 变更失效；SC-09 |
| 删 `access`／validation 装快 | Spec 明确禁止；体积优化另案 |
| 用 lean／删资产达标 | 规模档＋Wiki≥300／Skill≥100 硬前置 |

## 浏览器验证

- 路由：/wiki、/skills
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：未执行

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-12-02 | S1 草稿 Plan；配对 Spec v0.1 |
| v1.0 | 2026-12-02 | 委托人明示「授权定稿」；Architecture／TTL 与 Spec v1.0 对齐。开发授权未获得 |
| S3 | 2026-12-02 | 开发授权发生（代码＋单测＋typecheck／lint）。步骤 1–5 已实现并过验证；步骤 6 未执行；未 Docker 重建；UAT NOT RUN |
| UAT | 2026-12-02 | 步骤 6 完成：规模档 Docker 重建后 UAT PASS（wse-r1，WSE-01–11）。开发台仍 S3；≠ 功能合同收口；≠ 可上线 |
| S3-r2 | 2026-12-02 | 二轮 code review 修复：single-flight＋generation 防脏回填、rename preview 写前直扫、目录删除无条件失效、缓存容量上限；补失效／single-flight／过期重拉单测（server 96＋前端 131 全绿） |

## 关联

- Spec：[lucy-20261202-wiki-skill-enter-perf-spec.md](../specs/lucy-20261202-wiki-skill-enter-perf-spec.md)
- UAT：[UAT-SUITE-WIKI-SKILL-ENTER-PERF](../qa/uat/suites/wiki-skill-enter-perf/suite.md)
- 需求：[REQ-0160](../backlog/entries/REQ-0160-wiki-skill-enter-perf.md)
