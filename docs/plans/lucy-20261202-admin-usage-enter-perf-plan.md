# 使用概况进入性能 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 使用概况进入性能 Plan |
| 文档类型 | Plan |
| 版本 | v1.0（定稿） |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261202-admin-usage-enter-perf-spec.md) v1.0；对审 v0.1–v0.3；委托人「确认定稿」 |
| 适用范围 | 终稿。配对 Spec 为 S4。委托人 2026-12-02 明示「确认定稿」；委托人 2026-12-04 明示「授权开发落地」；委托人 2026-12-05 明示「推进到 S4 即可」。不代表可上线 |
| 输出位置 | docs/plans/lucy-20261202-admin-usage-enter-perf-plan.md |
| 稳定 ID | REQ-0159 |
| 状态 | S4｜实现已落地／待验收（委托人 2026-12-05 明示「推进到 S4 即可」）。overview／tokens 冷路径收束已合入；定向 vitest 绿。测试台 **PASS**（[uep-r2](../qa/uat/suites/admin-usage-enter-perf/runs/2026-12-06-cursor-uep-r2/report.md)：冷 miss 网络 p50=1506／浏览器 p50=1427；digest D）。≠ S5；≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 开发授权已获得。实现已落地；验收／UAT 重跑另计。≠ 可上线 |
| 验收 | SC-01 至 SC-10。测试台 PASS（uep-r2／UEP-01…10）。≠ S5；≠ 功能合同收口 |

> **For agentic workers（开发授权之后）:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development（推荐）或 executing-plans。未获开发授权不得执行下列改代码步骤。

**Goal:** 规模档下 `/admin/usage` 双 Tab：SPA 暖切页数据访问亚秒且可 0 请求；冷 miss 实质快于基线；agents 排行投影瘦身并跳过无用 N+1；overview／agents／tokens 短 TTL + single-flight；无参 agents 全量守恒。

**Architecture:**（1）显式 `limit`／`projection=rank` → TopN lean 行，**跳过** `queryAgentP95LatencyMs`／`queryAgentTopDeniedReasons`；（2）无参 agents **保持全量**（Spec 189）；（3）三接口 short TTL≤60s + 进程内 single-flight，同窗避免重复 `readAccessConfig`；（4）前端四条 query `staleTime≥60s` + Tab `enabled`；（5）`statsReady` 前诚实 loading，primaryReady 绑 `governance-stats-time`≠未知。

**Tech Stack:** Fastify（`governance-observability.ts`）、React Query（`GovernanceOverview.tsx`）、Docker 规模档。对标 REQ-0154 缓存／单飞模式。

## Global Constraints

- 主路径可用性优先：合法治理用户仍能打开使用概况并切换两 Tab。
- 验收必须在 Docker **规模档**且配置 Agent ≥ 500；浏览器与 API 耗时分列；双 Tab 联合取证。
- 导航不改；两 Tab 不改名／不改默认。
- 术语遵守 `webui/docs/00-product-terminology-standard.md`。
- 开发授权已获得（2026-12-04）；改动仍限于本条 Plan 文件地图。
- **禁止**将无参 `/governance/agents` 默认改为 TopN。

---

## 目标

- SPA 暖回数据访问：0 governance 三请求，浏览器 primaryReady p50≤300ms（SC-02）。
- 缓存未命中冷进：网络墙钟 p50≤2500ms；浏览器 primaryReady p50≤3000ms（SC-05）。
- 排行投影 agents ≤10 行、体积相对全量 ↓≥80%，且服务端未跑 p95／topDenied。
- 界面使用冷进 Network p50≤200ms；Tab 隔离。
- SC-08 并发后 health 200；无参全量回归绿（SC-10）。

## 开工前置

- 终稿确权已获；开发授权已获得（委托人 2026-12-04 明示「授权开发落地」）。
- 验收使用本机 Docker 规模档（`uat:scale-baseline` 退出 0；Agent ≥ 500）。
- 不改导航 IA。

## 实施顺序（授权后）

1. **红灯夹具**：`agents?limit=10&projection=rank` → length≤10、无 p95 重查询副作用（可用 spy／计时／字段断言）；无参 `?hours=168` 仍全量且跨页对账测不红。
2. **服务端排行投影**：`governance-observability.ts` 实现 limit／projection；**rank 路径跳过** `queryAgentP95LatencyMs` 与 `queryAgentTopDeniedReasons`。
3. **TTL + single-flight**：overview／agents／tokens（按 hours＋投影键）进程内缓存 TTL≤60s + single-flight；同窗共享 access 只读快照，避免三路重复解析 yaml。对标 REQ-0154 实现风格。
4. **冷 miss 分列测量（必做，禁止现场放宽 SC-05）**：完成投影跳过 N+1 与去重复 `readAccessConfig` 后，在缓存未命中下**分列**记 overview／agents／tokens 各自墙钟。若 **overview**（多路同步 SQLite／`json_each`／daily-question-kpi）或 **tokens**（`queryTokenLastUsedMap` 无时间窗全表扫）仍使三接口合计或单路拖过 SC-05（网络 p50≤2500ms），须在本条内继续针对性优化（例如 tokens 按窗扫描／overview 聚合收束），**禁止**放宽 SC-05。参考 REQ-0154 首轮 UAT 冷启动超预算 FAIL。
5. **前端 query + 诚实加载**：`GovernanceOverview.tsx`：`staleTime: 60_000`；agents 带投影参数；`statsReady` 前主区 loading（E3／SC-09），勿首帧「暂无调用」／三卡 unavailable 冒充 ready。primaryReady 判定须认 MetricCard：`ok`＝无 `data-metric-state` 属性。
6. **Tab 隔离回归**：interface 不拉 governance 三接口；access 不拉 ui-usage overview（beacon 除外）。
7. **浏览器验证**：按 SC-01…10／UEP-01…10；SC-02／06／07 留 Network；SC-07 **先** 7d→24h（必有新请求），**再** 60s 内 24h→7d（允许 0 请求）；UEP-05 miss 可用等待 TTL>60s（不必重启容器 5 次）；SC-08 压并发并查 health。

## 主要文件

- Modify: `webui/server/admin/governance-observability.ts`（投影跳过 N+1；TTL+single-flight；access 快照）
- Modify: `webui/src/pages/admin/GovernanceOverview.tsx`（`staleTime`、agents 投影参数、加载态）
- Test: `webui/server/__tests__/` governance agents 投影／无参全量／缓存单飞
- Test: `webui/src/__tests__/admin-governance-observability.test.tsx`（Tab 隔离／query／loading）
- 对照：既有 `usage-governance`／`usage-metrics-cross-page`（无参 agents）不得无故变红

## 验收

对应 Spec SC-01 至 SC-10；测试台 `UAT-SUITE-ADMIN-USAGE-ENTER-PERF` 的 UEP-01 至 UEP-10。未跑完不得写成通过。

## 完成定义

- SC-02／SC-05／SC-03／SC-08／SC-09／SC-10 全部有证据；双 Tab 联合取证。
- 不得「仅前端 staleTime、后端仍全量＋N+1＋无缓存」收口。

## 风险

| 风险 | 缓解 |
|---|---|
| primaryReady 假阳性（v0.1） | 冻结 stats-time≠未知 + 资产卡非 unavailable；SC-09 |
| primaryReady 要求字面 `data-metric-state=ok` | 与 MetricCard 对齐：缺省＝ok（v0.3） |
| 只 slice 末尾、仍跑 p95 N+1 | SC-03 强制跳过两查询；单测探针 |
| 无参改成 TopN 打断 Spec 189 | 硬冻结无参全量；SC-10 |
| 只做前端 stale、冷路径仍 3s+ | SC-05 收紧 + 要求 TTL／投影；禁止只靠 SC-02 收口 |
| overview／tokens 仍慢即使 agents 变小 | 步骤 4 分列测量；本条内优化全表扫／聚合；**禁止**放宽 SC-05 |
| overview 聚合仍拖慢（uep-r1：≈2.42s） | 合并 access_log 主 KPI／p95 单趟／tokens 单趟；Docker 规模档重验 UEP-05 |
| 三接口并发打挂 health | single-flight + SC-08 |
| 误改 `/api/admin/agents` 名册 | 只动 governance/agents；名册页回归 |
| 用 lean／删 Agent 达标 | 规模档＋Agent≥500 硬前置 |

## 浏览器验证

- 路由：/admin/usage
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 场景跑次

[uep-r1](../qa/uat/suites/admin-usage-enter-perf/runs/20261202-uep-r1/report.md) 记录 UEP-05 冷缓存失败和其余已取证场景。上述交互清单的逐项 E 编号未单独记录。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-12-02 | S1 草稿 Plan；配对 Spec v0.1 |
| v0.2 | 2026-12-02 | 吸收对审：跳过 N+1、TTL+single-flight、primaryReady／E3、无参全量、冷预算与 SC-07 顺序 |
| v0.3 | 2026-12-02 | MetricCard DOM 对齐；Spec 189 路径；冷 miss 分列测量；UEP-05 允许 TTL 过期复现 |
| v1.0 | 2026-12-02 | 委托人明示「确认定稿」；配对 Spec S2／v1.0。开发授权未获得 |
| v1.0+auth | 2026-12-04 | 委托人明示「授权开发落地」→ S3；续作 overview／tokens 冷路径。测试台仍 FAIL |
| v1.0+S4 | 2026-12-05 | 委托人明示「推进到 S4 即可」→ S4｜实现已落地／待验收。测试台仍 FAIL |

## 关联

- Spec：[lucy-20261202-admin-usage-enter-perf-spec.md](../specs/lucy-20261202-admin-usage-enter-perf-spec.md)
- UAT：[UAT-SUITE-ADMIN-USAGE-ENTER-PERF](../qa/uat/suites/admin-usage-enter-perf/suite.md)
- 需求：[REQ-0159](../backlog/entries/REQ-0159-admin-usage-enter-perf.md)
