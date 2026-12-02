# REQ-0160 Claude Code 开发／Code Review 提示词

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0160 业务 Wiki／业务 Skill 进入性能 — Claude Code 开发与 CR 提示词 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan／UAT v1.0（S2 定稿）；复核 nits（TTL=60_000、SC-09 ACL、交互合同 E1–E18）；同族 REQ-0154／0158 本轮验证范围 |
| 适用范围 | 交付 Claude Code 实现与独立 CR 的可粘贴提示词。**本文件本身 ≠ 开发授权**；委托人将「开发提示词」交给 Claude Code 并明示开工时，方构成开发授权 |
| 输出位置 | docs/reviews/2026-12-02-req0160-claude-code-dev-and-cr-prompts.md |

## 建议本轮验证范围（写入提示词）

与同族 REQ-0154／0158 首次开发轮对齐：

| 允许 | 禁止（本轮） |
|---|---|
| 改运行代码（Plan 步骤 1–5） | `demo:upgrade`／Docker 重建 |
| 新增／扩展单测；本机跑相关 vitest／typecheck／lint | 跑测试台 UAT／主张 UAT PASS（含 Plan 步骤 6 浏览器验证） |
| 回写 Spec／Plan／常青池阶段为 **S3**（实现中）及必要 Changelog | 改导航 IA；删列表 `access`／`validation` 装快；`staleTime: Infinity` |
| 输出实现证据摘要 | 宣称功能合同收口／可上线 |

---

## 提示词 A — 交给 Claude Code（开发）

```text
你是 project-lucy 仓库的实现代理。委托人授权你按下列合同实现 REQ-0160（业务 Wiki／业务 Skill 进入性能）。

## 授权与边界
- 终稿：docs/specs/lucy-20261202-wiki-skill-enter-perf-spec.md **v1.0**（阶段 S2 已定稿）。
- 配对 Plan：docs/plans/lucy-20261202-wiki-skill-enter-perf-plan.md **v1.0**。
- UAT 套件：docs/qa/uat/suites/wiki-skill-enter-perf/suite.md **v1.0**（本轮 **不跑**；INDEX 保持 NOT RUN）。
- **本轮允许**：改运行代码 + 单测 + typecheck／相关 lint；实现后把 Spec／Plan／常青池／e2e-ledger／docs README／plans README 阶段镜像升到 **S3｜实现中**。
- **本轮禁止**：Docker 重建／`demo:upgrade`；跑 UAT 或主张 UAT PASS；执行 Plan 步骤 6（浏览器／规模档取证）；改导航；删除 Wiki 列表 `access` 或 Skill `validation` 字段装快；`staleTime: Infinity`；宣称功能合同收口或可上线。
- 遵守 docs/governance/DEVELOPMENT.md 与 AGENTS.md；术语遵守 webui/docs/00-product-terminology-standard.md。
- 主路径可用性优先；两页联合合同，不得只做 Skill 或只做 Wiki。

## 必读（先读再改）
1. Spec v1.0（尤其「范围」完成形态 #1–#5、SC-01–SC-11、Wiki 只缓存盘面 summaries、SC-09 写／ACL 失效）
2. Plan v1.0 实施顺序 1–5 与「主要文件」
3. webui/server/index.ts 中 `GET /api/wiki`（`Promise.all([listWiki, listWikiDirectories])`）
4. webui/server/wiki.ts（`readWikiSummaries`／`listWiki`／`listWikiDirectories` 与各写路径）
5. webui/server/wiki-access-operation.ts（`mutateWikiAccessUnlocked`）
6. webui/server/skills/loader.ts（`CACHE_TTL_MS=2000`、`invalidateSkillsCache`、`loadAllSkillsFresh`）
7. webui/server/admin/skills.ts（`GET /api/skills`、`includeContent=false`）
8. webui/src/pages/WikiEditor.tsx（`queryKeys.wiki`）；webui/src/pages/skills/SkillList.tsx（`queryKeys.skills`）
9. 既有单测：webui/server/__tests__/wiki.test.ts、wiki-access-routes.test.ts、skill-loader-validator.test.ts、skills-admin-api.test.ts；webui/src/__tests__/wiki.test.tsx、skill-list.test.tsx

## 必须落地（对照 Spec 范围）
1. **Wiki 同请求单扫（SC-07）**
   - 单次 `GET /api/wiki` 内全量 `readWikiSummaries`（或等价 walk+read）调用次数＝1。
   - `listWikiDirectories` 复用同次 summaries／pages；禁止并行二次全扫。
   - 先加可测探针／包装单测（红→绿）。
2. **Wiki 盘面 summaries 缓存**
   - 仅缓存 `WikiSummaryBase[]`（或等价盘面摘要），按 `projectRoot` 隔离；TTL ≤ 60_000 ms。
   - `access` 仍用现行 `loadWikiAccessConfigSnapshot` + pending holds **实时**计算，不得把带 access 的最终 pages 当唯一缓存真源却在 ACL 变更后不失效。
   - 失效点必须覆盖：正文写／上传／删除／移动／版本恢复／目录变更，以及 `mutateWikiAccessUnlocked`（单条与批量 ACL）。
   - 单测：hit／miss／TTL／invalidate（含 ACL 路径）。
3. **Skill 列表 TTL**
   - `CACHE_TTL_MS` 从 `2000` 改为 **`60_000`**（精确值，不是「任意 ≥60s」）。
   - 保留写路径 `invalidateSkillsCache` 与授权热路径 `loadAllSkillsFresh`。
   - `includeContent=false` 仍不得回传 `content`／`raw`。
   - 单测：TTL 与写失效。
4. **前端 staleTime**
   - `WikiEditor` 的 wiki list query、`SkillList` 的 skills query：`staleTime: 60_000`（有限值；禁止 `Infinity`）。
   - 扩展 `wiki.test.tsx`／`skill-list.test.tsx`。
5. **授权语义守恒**
   - Wiki 列表行仍带 Spec 193 `access` 聚合；Skill 列表仍可带 `validation`。禁止删字段装快。

## 不做
- 不跑规模档浏览器 UAT（Plan 步骤 6）；不重建 Docker。
- 不改 Wiki／Skill 编辑、版本、上传、MCP Resource URI 产品语义（除列表读缓存／失效外）。
- 不把「只加前端 staleTime、Wiki 仍双扫或 Skill 仍 2s TTL」写成完成。

## 验证（本轮）
- 先写／改失败单测，再实现至绿。
- 跑最小相关 vitest + webui typecheck（或仓库惯用等价命令）；把命令与结果写入实现摘要。
- 回写状态镜像到 S3；注明「未 Docker 重建；UAT NOT RUN」。

## 完成后输出
1. 改动文件列表（对照 Plan「主要文件」）
2. 单测／typecheck／lint 命令与结果
3. 与 Spec 硬冻结逐条对照（Wiki 单扫／盘面缓存＋ACL 失效／Skill TTL=60_000／前端 staleTime=60_000／未删 access·validation）
4. 明确未做：Docker、UAT、步骤 6、收口
```

---

## 提示词 B — 交给 Claude Code 或独立审阅者（Code Review）

```text
你是 project-lucy 的独立 Code Reviewer（只读对抗式审阅，默认不改代码）。评审对象：REQ-0160 业务 Wiki／业务 Skill 进入性能的实现 diff。

## 合同事实源（以定稿为准，勿用过时 v0.1 口径）
- Spec：docs/specs/lucy-20261202-wiki-skill-enter-perf-spec.md **v1.0**
- Plan：docs/plans/lucy-20261202-wiki-skill-enter-perf-plan.md **v1.0**
- UAT：docs/qa/uat/suites/wiki-skill-enter-perf/suite.md **v1.0**（本轮可能尚未跑；勿把未跑写成 PASS）
- 定稿吸收：Wiki 只缓存盘面 summaries；access 实时算；`mutateWikiAccessUnlocked` 须失效；Skill `CACHE_TTL_MS=60_000`；前端 staleTime 有限值禁 Infinity；SC-09 含 ACL／上传

## 审阅目标
判定实现是否满足 Spec「范围」完成形态与 Plan 步骤 1–5；找出双扫残留、ACL 脏缓存、负缓存／共享突变、只改前端装快、假阳性性能合同。

## 必查清单（逐条给 成立／不成立＋文件:行号）
1. 单次 `GET /api/wiki` 是否仍存在两次全量 `readWikiSummaries`（或等价双扫）？SC-07 单测／探针能否打假？
2. Wiki 缓存是否**仅**盘面 summaries（按 projectRoot）？TTL 是否 ≤60_000？`access` 是否仍每次基于 snapshot＋pending 计算？
3. 写／上传／删除／移动／版本恢复／目录变更与 `mutateWikiAccessUnlocked`（含批量）是否都失效 summaries 缓存？有无遗漏入口？
4. Skill `CACHE_TTL_MS` 是否精确为 `60_000`？写路径是否仍 `invalidateSkillsCache`？`loadAllSkillsFresh` 是否保留？
5. `includeContent=false` 是否仍不回传 content／raw？
6. 前端 `/wiki` 与 `/skills` 的 list query 是否均为有限 `staleTime: 60_000`（非 Infinity）？是否只做了一页？
7. 是否出现「只加前端 staleTime、Wiki 仍双扫或 Skill 仍 2s TTL」却声称完成？
8. 是否删除或掏空列表 `access`／`validation` 装快？
9. 本轮若宣称 S3：是否错误声称 UAT PASS／Docker 已验／可上线／步骤 6 已做？
10. 有无无关重构、导航改动、越权改 MCP／编辑语义？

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
3. CR 退回则回实现会话修；CR PASS／PASS WITH WARN 后，另授权才可 Docker 重建与 UAT（Plan 步骤 6／WSE-01–11）。

## 关联

- [Spec v1.0](../specs/lucy-20261202-wiki-skill-enter-perf-spec.md)
- [Plan v1.0](../plans/lucy-20261202-wiki-skill-enter-perf-plan.md)
- [UAT](../qa/uat/suites/wiki-skill-enter-perf/suite.md)
- [REQ 正文](../backlog/entries/REQ-0160-wiki-skill-enter-perf.md)
