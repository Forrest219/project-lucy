# REQ-0151 角色详情概览轻量读取 — 步骤 8–10 实现验证记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0151 步骤 8–10 实现验证记录 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Kscc (glm) |

## 范围

委托人 2026-12-02 明示授权开发（不重建 docker、UAT 复跑未授权）。本记录覆盖 Plan v1.5 步骤 8／8b／9／10 的实现与可跑验证；**浏览器 UAT（SC-01–09）未执行**，套件 v0.4 仍 NOT RUN。

## 实现

- 服务端（方案 a）：`webui/server/proxy/context-inventory.ts` 新增 `loadEnrichmentSnapshot`／`invalidateEnrichmentSnapshot`——mtime 检活快照缓存（签名＝skills＋wiki 两树相对路径＋mtime，仅 stat 不读内容），未命中才全量重扫，并发重建合并；写失效采用代际（generation）校验，重建期间发生的失效不发布 stale 快照；`webui/server/admin/roles.ts` 的 `context-access` handler 改走快照。
- 写路径显式失效：`webui/server/skills/writer.ts`（3 处）、`webui/server/wiki.ts`（writeWiki ACL 突变分支与文本写分支）调用 `invalidateEnrichmentSnapshot`。
- 前端：`RoleDetail.tsx` enrichment 门闩改为 detail 就绪＋双 rAF 首帧提交后启用（SC-08a）；`GET /api/admin/mcp-tools` 推迟到 tools tab；侧栏加载态改为固定占位骨架 `role-context-access-skeleton`（E11，去文案耦合）。
- Code Review（REQUEST CHANGES）修复：MAJOR-1 代际竞态（含单测）；MAJOR-2 `RoleToolGrants` 候选在途时计数行改「正在加载」，不再显示误导性的「已选 0 个」。审查报告：`inbox/req0151-cr-report.md`（tmp）。
- 交叉评审（有条件反对）修复 4 项：P1-1 骨架门闩空窗——骨架条件改 `expectingContextAccess && isPending`，双 rAF 两帧空窗期骨架在位不跳变；P1-2 补 3 条聚焦单测（mcp-tools 推迟＋在途文案／骨架在位至就绪／context-access 不抢发）；P2 Wiki 其余写路径（delete／restore／move／upload／批量 ACL commit）补显式失效；P2 签名补 `size`。

## 验证结果

| 验证 | 结果 |
|---|---|
| `vitest` enrichment-snapshot.test.ts（命中／外部改盘／写失效重建／代际竞态） | 4 passed |
| `vitest` role-detail.test.tsx（含 3 条 v1.5 调度门闩／mcp-tools 推迟／骨架单测） | 42 passed |
| `vitest` role-detail.test.tsx + role-detail-key-path.test.ts | 41 passed |
| `vitest` context-policy-invalidation.test.ts | 8 passed |
| `npm run typecheck` | 通过 |
| `npm run lint:design-system` | 通过（DS-R1–R5=0） |
| `npm run lint:terminology` | 通过 |
| `npm run lint:spec-docs` | 通过（本 Spec/Plan 门禁合规） |
| `node scripts/uat/check-e2e-ledger.mjs` | PASSED |

## 未验证（诚实声明）

- SC-01–SC-09 全部未跑：需本机 Docker 规模档（连接 ≥8）＋真实前台 Chrome 1920×1080（路由 `/admin/roles/:roleId`），本次未授权重建 docker。
- E2E `contextPolicyVersion`（`run-security.mjs`／`collect-server-evidence.mjs`）未在真实栈复验——mtime 检活机制保证外部改盘可见性已有单测覆盖，但 E2E 复验留给 UAT 跑次。
