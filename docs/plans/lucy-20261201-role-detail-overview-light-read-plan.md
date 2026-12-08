# 角色详情概览轻量读取 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 角色详情概览轻量读取 Plan |
| 文档类型 | Plan |
| 版本 | v1.6 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261201-role-detail-overview-light-read-spec.md) v1.6；2026-12-08 委托人批准 S5 |
| 适用范围 | 配对 Spec **v1.6**。不代表可上线 |
| 输出位置 | docs/plans/lucy-20261201-role-detail-overview-light-read-plan.md |
| 稳定 ID | REQ-0151 |
| 状态 | S5｜v1.6。功能合同已收口（2026-12-08）。步骤 12 以 r3 按 v1.6 重判 **PASS**（ROL-06 p50=836≤900；未新跑）。[收口](../reviews/2026-12-08-req0151-s5-closure-record.md) v1.1。≠ 可上线 |
| 授权边界 | 配对 Spec 为 S5｜v1.6。2026-12-08 委托人批准 S5。可上线仍未授权 |
| 验收 | SC-01 至 SC-09（v1.6）。测试台 r3 按 v1.6 重判 **PASS**（见 [rol-r3](../qa/uat/suites/role-overview-light/runs/2026-12-06-cursor-rol-r3/report.md)） |

## 目标

在 v1.3 之上完成体验优先：主栏先稳、侧栏自动 enrichment 不抢首帧、`context-access` 常态走可失效轻量索引（mtime 检活）；SC-09 两臂不与前端 `staleTime` 打架。

## 开工前置

- Spec／Plan／UAT **v1.5 经委托人定稿**后，另获明示**开发授权**，才可改运行代码。
- 验收：规模档，连接 ≥ 8；否则 **BLOCKED**。
- 不改导航；不重叠 REQ-0150；不重开 REQ-0131 DOM／batch。
- 不以「点击才加载」为默认交付；不为凑 SC-09 拆除合理前端 `staleTime`。

## 已完成（v1.3，保留）

1–6 同前（盘点、`/tables` 推迟、关键拆分、`context-access`、编辑入口、单测）。  
7. UAT r1 旧合同 FAIL（基线）。

## 本版实施顺序（须开发授权后）

8. **前端调度（主栏优先）** — `RoleDetail.tsx`  
   - **门闩（强制）**：`contextAccessQuery` 的 `enabled` **不得**仅绑 `Boolean(detail)`。须在「detail 就绪且首帧已提交」之后再启用——至少其一：`requestAnimationFrame`（建议双 rAF）／`requestIdleCallback`（带超时回退）／`authorization-summary` 查询已 settled（success／error／空态）。目标：避免 SC-08a 与 `primaryReady` 的 ≤50ms 竞态假 FAIL，并减少与 summary 抢事件循环。  
   - 默认仍自动拉取（SC-08b）；可保留合理 `staleTime`（如 30s）。  
   - 补测：有网络请求的轮次 start ≥ primaryReady；点击门闩不得成唯一路径。

8b. **`mcp-tools` 推迟（建议同批）** — 概览不拉 `GET /api/admin/mcp-tools`；改在 `activeSection === "tools"`（或等价）时 `enabled`。若暂留概览，跑次旁路分列且不进 SC-06。

9. **侧栏骨架（可机判）** — `RoleBoundarySummary`  
   - 挂载至 `enrichmentReady`：可见 `data-testid="role-context-access-skeleton"`（或等价），**固定占位高度**。  
   - 就绪：骨架消失；`role-context-access`／空态／`role-context-access-error` 之一可见。判定去文案耦合。  
   - FE cache 瞬时命中允许骨架跳过，跑次须注明。

10. **服务端 enrichment 轻量态** — `context-access`＋inventory／loader  
    - **禁止**常态每次 `loadAllSkillsFresh`（先 invalidate 再全盘）＋逐页 `resolveWikiPage` 为唯一实现。  
    - **二选一（须写清并测）**：  
      （a）**推荐**：缓存 `contextEntries`／skills 元数据＋**轻量 mtime／目录检活**＋WebUI 写路径显式 `invalidate`；外部改盘须立即反映到随后的 `/context-access`（覆盖 `context-policy-invalidation` 与 E2E 改 ACL 后读 `contextPolicyVersion`）。  
      （b）纯短 TTL：须写明上限；为 `collect-server-evidence`／`run-security`／`verify-evidence` 等预留 **`?fresh=1`（或等价）旁路**，避免 `ask_context_policy_mismatch`。  
    - 代理鉴权 fresh 与管理摘要缓存路径分离。  
    - 单测：命中、写失效、外部改盘可见性或 `?fresh=1`、关键 GET 仍无全量扫描。

11. **可选：列表预热** — hover／聚焦预取关键 `GET /roles/:id`；**禁止**预取 `context-access`。

12. **测试台** — `UAT-SUITE-ROLE-OVERVIEW-LIGHT` v0.4：ROL-06 含 p95／max；ROL-08 仅对有网络请求轮次做 SC-08a；ROL-09 分 A／B 两臂。

## 已实现记录（2026-12-02，本轮授权范围内）

- 步骤 8：`RoleDetail.tsx` `firstPaintCommitted` 状态——`detailQuery.isSuccess` 后双 `requestAnimationFrame` 置位（卸载／重挂载复位），`contextAccessQuery.enabled = needsDetail && roleId.length > 0 && firstPaintCommitted`。
- 步骤 8b：`toolsQuery` 改 `enabled: activeSection === "tools"`，带 `staleTime: 30s`＋focus／reconnect 关闭。
- 步骤 9：加载态改为固定占位骨架（`role-context-access-skeleton`，两条 `h-4 animate-pulse` 占位行），保留 `role-context-access`／`-error`／`-loading` 既有 testid 语义。
- 步骤 10（方案 a）：`webui/server/proxy/context-inventory.ts` 新增 `loadEnrichmentSnapshot`／`invalidateEnrichmentSnapshot`——签名＝skills＋wiki 两树相对路径＋mtime（仅 stat，不读内容），命中复用，未命中全量重扫并缓存（在途重建合并）；`roles.ts` `context-access` handler 改走快照；写路径显式失效落点：`skills/writer.ts` 3 处、`wiki.ts` `writeWiki` ACL 突变分支与文本写分支。
- 单测：`server/__tests__/enrichment-snapshot.test.ts`（命中／外部改盘／写失效重建）；`role-detail-key-path.test.ts` 更新为断言 handler 只走 `loadEnrichmentSnapshot`。

## 验收

Spec v1.6 的 SC-01–SC-09；套件 ROL-01–ROL-09。2026-12-08 委托人批准 S5，r3 按 v1.6 重判 **PASS**（未新跑）。「未跑完不得写成通过」只约束当时未跑完的状态，已作废，不得当作现值。

## 完成定义

- v1.3 完成定义仍成立。  
- 主路径落稳 p50 ≤ 900ms（v1.6）；跑次含 p95／max 与尖峰归因。  
- enrichment：调度门闩正确、自动、可机判骨架、SC-08d 预算；SC-09A／B 均过。  
- 服务端（a）或（b）落地且 E2E `contextPolicyVersion` 不回归。

## 风险

- 只延后请求仍全盘扫描 → SC-08／09B FAIL。  
- 仅 `enabled: Boolean(detail)` → SC-08a 假 FAIL／抢 summary。  
- 只写路径失效无 mtime、又无 `?fresh=1` → 外部改盘／E2E mismatch。  
- 为 SC-09 拆掉 FE `staleTime` → 违反 Spec，体验回退。  
- `mcp-tools` 留在概览却混入主路径落稳 → 口径错误。  
- 不得把 REQ-0131 缺口算进本条 PASS。

## 浏览器验证

- 路由：/admin/roles/:roleId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12
- 证据：docs/reviews/2026-12-08-req0151-s5-closure-record.md
