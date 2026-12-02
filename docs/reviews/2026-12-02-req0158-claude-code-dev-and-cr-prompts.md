# REQ-0158 Claude Code 开发／Code Review 提示词

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0158 启用表范围进入性能 — Claude Code 开发与 CR 提示词 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan／UAT v1.0（S2 定稿）；审阅 R1–R5；同族 REQ-0154 本轮验证范围 |
| 适用范围 | 交付 Claude Code 实现与独立 CR 的可粘贴提示词。**本文件本身 ≠ 开发授权**；委托人将「开发提示词」交给 Claude Code 并明示开工时，方构成开发授权 |
| 输出位置 | docs/reviews/2026-12-02-req0158-claude-code-dev-and-cr-prompts.md |

## 建议本轮验证范围（写入提示词）

与同族 REQ-0154 首次开发轮对齐：

| 允许 | 禁止（本轮） |
|---|---|
| 改运行代码（Plan 步骤 1–5） | `demo:upgrade`／Docker 重建 |
| 新增／扩展单测；本机跑相关 vitest／typecheck／lint | 跑测试台 UAT／主张 UAT PASS |
| 回写 Spec／Plan／常青池阶段为 **S3**（实现中）及必要 Changelog | 改导航 IA；批量 `/tables` API；按筛选缩减 `useQueries` |
| 输出实现证据摘要 | 宣称功能合同收口／可上线 |

---

## 提示词 A — 交给 Claude Code（开发）

```text
你是 project-lucy 仓库的实现代理。委托人授权你按下列合同实现 REQ-0158（启用表范围进入性能）。

## 授权与边界
- 终稿：docs/specs/lucy-20261202-enabled-tables-enter-perf-spec.md **v1.0**（阶段 S2 已定稿）。
- 配对 Plan：docs/plans/lucy-20261202-enabled-tables-enter-perf-plan.md **v1.0**。
- UAT 套件：docs/qa/uat/suites/enabled-tables-enter-perf/suite.md（本轮 **不跑**；INDEX 保持 NOT RUN）。
- **本轮允许**：改运行代码 + 单测 + typecheck／相关 lint；实现后把 Spec／Plan／常青池／e2e-ledger 阶段镜像升到 **S3｜实现中**。
- **本轮禁止**：Docker 重建／`demo:upgrade`；跑 UAT 或主张 UAT PASS；改导航；交付批量 tables API；按连接筛选缩减 `useQueries`（连接筛选保持纯前端过滤）；宣称功能合同收口或可上线。
- 遵守 docs/governance/DEVELOPMENT.md 与 AGENTS.md；术语遵守 webui/docs/00-product-terminology-standard.md。
- 主路径可用性优先；不得破坏 P1-80 三态诚实（pending／error ≠ 缺 Manifest）。

## 必读（先读再改）
1. Spec v1.0（尤其「范围」硬冻结、SC-01∧SC-02、强制 miss、写旁路、禁负缓存）
2. Plan v1.0 实施顺序 1–5
3. webui/src/pages/connections/TableWhitelist.tsx（connections／useQueries／DisplayDegradedNotice）
4. webui/server/enabled-tables.ts（scannedTableCatalog）
5. webui/server/index.ts GET/PUT .../tables 与 .../enabled-tables
6. webui/server/ops/ops-ktx-batch.ts 中 scannedTableCatalog 调用
7. webui/src/__tests__/table-whitelist-load-state-honesty.test.tsx

## 必须落地（对照 Spec 范围）
1. **读入口缓存**：仅服务 GET /api/connections/:connId/tables。
   - Map 键 = (projectRoot, connId)；条目 { digest, body, expiresAt }；digest 变化原地覆盖；TTL≤60s；maxEntries 上限（建议 ≤64）+ 过期清扫 + 超限淘汰最旧。
   - 进程内同键 single-flight；inflight 在 finally 清理。
   - 禁止负缓存；命中返回隔离副本（structuredClone／等价）。
2. **写／迁移强制 bypassCache:true**（或等价不经缓存）：
   - PUT /api/connections/:connId/enabled-tables
   - ops/ops-ktx-batch 内 catalog 读
   - planEnabledTablesMigration
3. **前端**：抽取或登记共享 connectionsQueryOptions／connectionTablesQueryOptions，staleTime≥60_000；TableWhitelist 改用；ConnectionTest 等复用 connections options 或注释标明后续对齐。useQueries 仍对全部连接 enabled:true。
4. **单测红→绿**：同键 hit、digest miss、并发单飞、失败不入缓存、返回体隔离、maxEntries、写路径 bypass；P1-80 诚实态回归不红。

## 不做
- 不改启用表保存语义／预览 YAML／runtimeAck 合同（除旁路读缓存外）。
- 不把 digest 拼进 Map 键。
- 不把 DisplayDegradedNotice 的「正在读取表清单…」当成 tables loading 去「修掉」以凑 SC-01。

## 验证（本轮）
- 先写／改失败单测，再实现至绿。
- 跑最小相关 vitest + webui typecheck（或仓库惯用等价命令）；把命令与结果写入实现摘要。
- 回写状态镜像到 S3；注明「未 Docker 重建；UAT NOT RUN」。

## 完成后输出
1. 改动文件列表（对照 Plan「主要文件」）
2. 单测／typecheck／lint 命令与结果
3. 与 Spec 硬冻结逐条对照（读缓存／写旁路／禁负缓存／staleTime／未改 useQueries）
4. 明确未做：Docker、UAT、收口
```

---

## 提示词 B — 交给 Claude Code 或独立审阅者（Code Review）

```text
你是 project-lucy 的独立 Code Reviewer（只读对抗式审阅，默认不改代码）。评审对象：REQ-0158 启用表范围进入性能的实现 diff。

## 合同事实源（以定稿为准，勿用过时 v0.1／v0.2 口径）
- Spec：docs/specs/lucy-20261202-enabled-tables-enter-perf-spec.md **v1.0**
- Plan：docs/plans/lucy-20261202-enabled-tables-enter-perf-plan.md **v1.0**
- UAT：docs/qa/uat/suites/enabled-tables-enter-perf/suite.md **v1.0**（本轮可能尚未跑；勿把未跑写成 PASS）
- 审阅教训已吸收：R1 暖进入=SC-01∧SC-02；R2 写旁路／禁负缓存；R3 强制 miss 与 SC-05 收紧；R4 不改筛选 useQueries；R5 Map 键不含 digest

## 审阅目标
判定实现是否满足 Spec「范围」硬冻结与 Plan 步骤 1–5；找出可打假漏洞、写路径脏读、负缓存、共享对象突变、假阳性性能合同。

## 必查清单（逐条给 成立／不成立＋文件:行号）
1. 缓存是否**仅**挂在 GET .../tables 读路径？PUT enabled-tables／ops-ktx-batch／planEnabledTablesMigration 是否强制 bypass？
2. Map 键是否为 (projectRoot, connId)？digest 是否在条目内？是否有 TTL≤60s、上限与淘汰？
3. 失败结果是否绝不入缓存？inflight 是否 finally 清理？命中返回是否隔离副本？
4. 同键并发是否进程内单飞（单测或可观测探针能否打假）？
5. 前端 staleTime≥60s 是否经由共享 queryOptions（或等价明确登记）？TableWhitelist 的 useQueries 是否仍全量 enabled:true？
6. P1-80：pending／error 是否仍不会被空清单伪装成缺 Manifest／无效启用？相关单测是否仍绿？
7. 是否出现「只加前端 staleTime、后端仍每次扫盘」却声称完成？
8. 本轮若宣称 S3：是否错误声称 UAT PASS／Docker 已验／可上线？
9. 有无无关重构、导航改动、批量 tables API 越权？

## 输出格式
- 总评：PASS / PASS WITH WARN / 退回修订
- 阻塞项（BLOCK）：必须修才能进入下一阶段
- 高／中／低：附文件路径与行号、复现或反例思路
- 明确列出「已核实满足」的硬冻结项
- 不要用 Code Review 冒充 UAT PASS

## 约束
- 默认只读；除非委托人另行授权修代码。
- 对照现行工作树 diff 与 Spec v1.0，不要凭印象。
```

---

## 使用说明

1. 委托人复制「提示词 A」到 Claude Code 新会话，并明示「按此提示词授权开发」→ 构成开发授权，实现代理应将阶段升 **S3**。
2. 实现完成后，将 diff／分支交给另一会话，粘贴「提示词 B」做 CR。
3. CR 退回则回实现会话修；CR PASS／PASS WITH WARN 后，另授权才可 Docker 重建与 UAT。

## 关联

- [Spec v1.0](../specs/lucy-20261202-enabled-tables-enter-perf-spec.md)
- [Plan v1.0](../plans/lucy-20261202-enabled-tables-enter-perf-plan.md)
- [UAT](../qa/uat/suites/enabled-tables-enter-perf/suite.md)
- [REQ 正文](../backlog/entries/REQ-0158-enabled-tables-enter-perf.md)
