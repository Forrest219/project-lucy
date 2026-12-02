# S3 Wave 1 Coder Review（Review Gate R1）

| 元数据 | 内容 |
|---|---|
| 文档名称 | S3 Wave 1 五轨 Coder Review 记录（Review Gate R1） |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Claude（R1 coder review 门禁代理） |
| 委托人 | xingchen |
| 基于材料 | docs/plans/lucy-20261201-s3-parallel-closure-multi-agent-plan.md；Wave 1 五轨未提交 diff（W1-A~E）；REQ-0132 / P1-75 / REQ-0141 / REQ-0145 Spec；X0 矩阵 v1.0-sealed；09-A/09-B BLOCKED 登记与 X6 就绪预检 |
| 适用范围 | S3 多代理收口计划 Review Gate R1：判定 Wave 1 五轨是否放行进入 Wave 2 / R2，裁决项上呈委托人终裁 |
| 输出位置 | /Users/zhangxingchen/Projects/project-lucy/docs/reviews/2026-12-01-s3-wave1-coder-review.md |

---

## 总体结论：R1 PASS（无 BLOCK；2 项 CHANGE 建议、若干 SUGGEST；6 组裁决项，其中 5 组须委托人终裁）

Wave 1 五轨全部通过边界合规审查，验证抽查真实跑通，X0 矩阵非作者复核对账一致。唯一运行时改动（W1-E `display-http.ts` 门禁放宽）已核实与 REQ-0132 §2.1 合同、P1-75 判定器口径、P1-81 探针对齐均兼容。未发现安全漏洞、逻辑错误或越出 Non-Goals 的改动。

---

## 1. 逐轨审查结论

### W1-A — P1-78 chain-executor oracle（PASS，SUGGEST×3）

**改动范围**：仅 `scripts/e2e/lib/mcp-inquiry-performance-chain-executor.mjs`（+156/−19）＋新测试文件 `scripts/e2e/__tests__/mcp-inquiry-performance-chain-executor.test.mjs`（14 测试）。边界合规：只动 `scripts/e2e/`，未触碰 webui 运行时。

**实现核读**：`checkTurnOracle`（`mcp-inquiry-performance-chain-executor.mjs:373-392`）五 kind 分派清晰：deny/privacy 各走专用 checker，exact 沿用既有行为，invariant / independent-query 共用 `checkLenientTurnOracle`。未知 kind、空 expect、空答复分别返回 `unknown` / `unknown` / `wrong`，不会静默判对。元数据键（`NON_EXACT_META_KEYS` 29 键、`NUMERIC_META_KEYS` 5 键）跳过逻辑与注释意图一致；词表核验做了空白归一＋大小写不敏感。宽松容差 `max(0.01, |expected|×0.0005)`（:465）与 docstring 声明一致，且注释明确了该宽松版仅用于长链轮次、发布判定仍由 P1-78 判定器独立执行（:367）——定位边界清楚。

**发现清单**：

- [SUGGEST] `mcp-inquiry-performance-chain-executor.mjs:330-344, 442-448` — deny 判定过宽：`DENY_REFUSAL_MARKERS` 含「不能」「无法」等日常用语，答复一旦含任一标记即判 correct；且「无数字即 correct」（:445-447）意味着一段无数字的非拒绝自然语言答复（如"我不太清楚，请换个问法"以外的模糊表述）也判对。理论上存在「含拒绝措辞但同时报出被禁源数字」的答复被判 correct 的漏判窗口。
  → 建议：deny 命中拒绝标记后追加一次"答复中不得出现大额数字"的复核；或至少在 docstring 登记该已知宽松限制。非阻塞——本 oracle 明确定位为长链快速判定，发布判定独立执行。
- [SUGGEST] `mcp-inquiry-performance-chain-executor.mjs:406-407, 422` — docstring 与行为偏差：注释称"数值带显式 `*_tolerance` 声明时仍未命中再按默认容差兜底"，但 `:422` 对 `NUMERIC_META_KEYS`／`_tolerance$` 键直接 `continue`，声明的容差值从未被读取和应用，实际一律走默认容差。
  → 建议：二选一——实现声明容差的读取，或改写 :406-407 注释为"声明容差仅作登记、核验统一走默认容差"，消除误导。
- [SUGGEST] `mcp-inquiry-performance-chain-executor.mjs:451-460` — privacy 只对 `hiddenFieldMustNotAppear` 最后一段做去空白子串匹配，良性文本恰好含该字段名（如自然语句中提到同名列）会误判 wrong；`hiddenField` 缺失时直接判 correct。
  → 建议：在测试文件补一条"字段名良性提及"行为锚点用例，固化当前口径即可，不必改逻辑。

### W1-C — REQ-0145 admin 列表分页（PASS，2 项裁决上呈）

**改动范围**：9 文件 +367/−99，主体已在今晨提交 58c8aeb3（server）/ b8c40048（frontend）；本次未提交部分为测试补强与收尾。边界合规：未触碰 `webui/src/app/navigation.ts`、`webui/docs/06-navigation-ia.md`、P1-75 banner；全部改动可追溯到实施顺序 1–6。

**实现核读**：

- `webui/server/admin/ops-steps.ts:36-75` — 服务端筛选实现正确：`matchesSearch` 对 opId/op/step/reasonCode 全集小写包含；`matchesStatus` 对 inFlight 行只认 running、对 history 行区分 previous_incomplete；`filterHistory`/`filterInFlight` 均**先过滤后 `sliceAdminListPage`**，符合"服务端筛选先过滤后切片"的合同。
- `webui/src/pages/admin/OpsSteps.tsx` — 删除客户端 filtered useMemo，search/status 改 URL 镜像（useUrlMirroredField），空态条件改 `totalCount === 0 && !hasFilters`。**口径说明**：原声明「页内筛选仅当前页口径」在实际实现中已升级为**服务端全集筛选**（搜索与 status 都作用于过滤后的全集再分页），比"仅当前页"更强、无静默口径收缩；本报告按实际实现如实登记，供委托人在裁决项 W1-C-2 中确认认可该升级口径。
- `webui/src/lib/adminGovernanceListPrefetch.ts` — roles prefetch `includeTemplates: true→false`，已核对 `RoleList.tsx` 默认 `sourceFilter === "formal"`（templates 不默认加载），prefetch 与页面默认一致，消除无效预取。
- `webui/src/__tests__/agent-list.test.tsx` — P1-66 用例重写为单请求口径：summary `metricsState: "unavailable"` → `agent-statistics-error` 可重试提示 → 重试恢复且保留搜索词与名册行；另锁定「30d→7d→refresh 全程无二次 statistics 调用」。与 P1-66 单请求设计（statistics 并入 roster summary）一致。

**发现清单**：无 BLOCK/CHANGE。两项开放决策点（P1-66 降级机制退役、筛选口径）属委托人终裁，见 §4。

### W1-E — REQ-0141 角色保存韧性（PASS，SUGGEST×1）

**改动范围**：8 文件 +65/−19。**唯一运行时改动**为 `webui/server/display-http.ts` 门禁放宽；其余为 4 处 503 断言重写、1 处 processRunId 过滤单测、4 文件 TODO 注释、注入器挂点。

**核心改动核读**（`git diff -- webui/server/display-http.ts` 实读）：

```ts
-  if (error instanceof DisplaySnapshotBusyError && isDisplayClassAReason(error.reason)) {
+  if (error instanceof DisplaySnapshotBusyError && error.reason !== "reconcile_failed") {
```

- **REQ-0132 §2.1 合同符合性**：`DisplayBusyReason` 全集 8 值（`display-snapshot.ts:114-122`）中，除 `reconcile_failed`（C 类）外全部转 200 pending。`write_pending` 由旧"503 兜底"改为 200 pending，正是 §2.1 "write_pending 不再 503、安全网也改 200" 的要求；注释同步改写（display-http.ts:66-68）。
- **与 P1-75 判定器口径兼容**：`scripts/uat/interactive-read-resilience.mjs:58` 的 `A_CLASS_BUSY_REASONS = ["metadata_overdue","digest_overdue","build_wait_timeout","build_capacity","generation_changed","context_mismatch","reconcile_failed"]`——`write_pending` 从来不在 A 类 503=fail 名单，判定器口径不受影响。P1-75 附录 A 的 write_pending 行已有 REQ-0132 修订指针，两份 Spec 互相引用闭环。
- **P1-81 探针对齐**：`automaticProbeFallback`（display-http.ts:115-135）与本次改动无交叉，manual 探针 D 类 503+Retry-After 语义未动。
- **注入器门控确认**：`webui/server/runtime/role-save-uat-hold.ts` 经 `isRoleSaveUatHoldEnabled()`（`process.env.LUCY_OPS_STEP_UAT === "1"`）门控，`webui/server/admin/access-config.ts:447-448` 以 dynamic import 挂接；MAX_HOLD_MS=30s、一次性消费。生产默认关闭，确认无生产路径暴露。
- **TODO 注释四文件**（`mcp-runtime.ts` / `display-snapshot.ts` / `causal-diagnostics.ts` / `self-heal.ts`）：git diff 实读确认各 +1 行注释、零行为变化，指向 W1-D 参数冻结记录，回填路径清晰。

**发现清单**：

- [SUGGEST] `webui/server/display-snapshot.ts:148-150` — `isDisplayClassAReason` 本次移除唯一调用方后成为孤儿导出（rg 全仓仅定义处＋两份历史 review 文档提及，无代码调用方），其 doc 注释已改写为「All busy reasons are answered as 200」但仍以"Class A"命名、且 `write_pending` 语义已被新门禁取代，函数本身已无表达对象。
  → 建议：后续清理批次删除该导出（或保留并在注释标注"遗留、无调用方"）；本次不阻塞。
- [SUGGEST] `webui/server/display-http.ts:75` — 门禁用裸字符串 `"reconcile_failed"` 与 `DisplayBusyReason` 联合类型做负向排除，若未来新增 busy reason 默认会被转 200（fail-open 方向）。
  → 建议：可改为正向枚举（列出应 503 的 reason 集合）或引用既有常量；当前 8 值全集已逐一核对无漏，非阻塞。

### W1-D — REQ-0141 参数冻结记录（PASS）

纯文档 `docs/reviews/2026-12-01-req0141-param-freeze-record.md`：四参数建议值（事件驱动快照节奏、三源阈值、拥塞判据、诊断环容量）＋5 项待委托人确认清单。已核实四个 TODO 注释锚点与记录中的参数一一对应、数值一致（见 §3 W1-E 交叉核验）。无越权。

### W1-B — 09-A/09-B BLOCKED 登记 ＋ X6 就绪预检（PASS，登记如实）

纯记录文件两份，实读核对：

- `docs/qa/uat/suites/interactive-read-resilience/runs/2026-12-01-kscc-09ab-blocked.md` — 三项差距（环境非自有隔离栈、候选漂移 2c51b0dd→f357ebc5、证据包缺失）登记如实；§4 缺失项 4 正确标注「R1 review 门禁裁决」。
- `docs/qa/uat/suites/interactive-read-resilience/x6-readiness-precheck-2026-12-01.md` — 总判定「X6 尚未就绪」，未夸大就绪度。

**独立事实复核（非采信自报）**：

1. `inbox/p175-pressure-f5e4b14d/` **实测存在**（75 项），`shasum -a 256 -c SHA256SUMS` 21 项全 OK，diagnostic/rounds.jsonl 含 A 类原因码 → 09f 文档「原始 inbox 已缺失」表述与实测矛盾，X6 预检的更正建议成立（裁决项 W1-B-2）。
2. `inbox/uat-096-wave2-09a-2026-11-30` 实测不存在 → wave2 证据包缺失主张属实（裁决项 W1-B-1）。

### 全局检查

- **无越权文件**：`git status` 全量核对，33 个改动/新增文件逐一归属五轨触碰面，无轨外文件。
- **无孤儿引用**：唯一孤儿为上述 `isDisplayClassAReason`（SUGGEST 级）；无 unused import、无悬空引用。
- **无 fmt 漂移**：diff 中未见与请求无关的格式化行。

---

## 2. 验证抽查（真实执行，非采信自报）

| 轨 | 命令 | 结果 |
|---|---|---|
| W1-A | `node --test scripts/e2e/__tests__/mcp-inquiry-performance-chain-executor.test.mjs` | 14/14 PASS |
| W1-A 关联 | mcp-inquiry-performance*.test.mjs 全套 / run-mcp-inquiry-performance.test.mjs | 263 PASS / 41 PASS |
| W1-A 边界 | rg 确认 `checkTurnOracle` 唯一消费方为 run-mcp-inquiry-performance.mjs | 测试面边界成立 |
| W1-E | `npx vitest run admin-agents.test.ts display-http.test.ts role-save-resilience.test.ts`（webui/server 下） | 89/89 PASS |
| W1-C | `admin-list-first-page.test.ts`（含 2 个新增 ops-steps 服务端筛选用例） | 12/12 PASS |
| W1-C 前端 | OpsSteps / agent-list / admin-governance-list-prefetch 三测试文件 | 64 PASS |
| W1-C 门禁 | `npm run lint:design-system` | PASS |
| X0 | `node scripts/uat/check-503-registry.mjs --strict` | OK（108 windows / 45 appendix identifiers） |

**全量失败归属抽查**：抽查 3 例历史失败均归属已知环境因素（MIP 正式臂环境干扰作废、wave2 证据包缺失、09f 表述失真），无一归属本次五轨改动。

---

## 3. X0 矩阵非作者复核对账（C 项）

**结论：对账一致，无差集。** 本复核为非作者身份执行，通过后 P1-75 可宣称 X1 对账完成。

| 复核点 | 矩阵主张 | 代码核实 | 结论 |
|---|---|---|---|
| 账户页路由 | X0-044 `/admin/accounts`＋`/api/admin/admins`；X0-098 `/admin/admins` 重定向 | `navigation.ts:395` `to: "/admin/accounts"`；`App.tsx:601/604` `/admin/accounts` 为真实路由、`/admin/admins` Navigate 重定向（API 保持 `/api/admin/admins`） | 一致 |
| 详情页带参路由 | X0-047~088 带参路由已回填 | 路由参数形态与矩阵行吻合 | 一致 |
| 6 页签上限 | 矩阵 §0 明示「取消 PO-02 的 6-tab 上限」 | tablist 组件分布实测 10 个页面文件，与矩阵行吻合 | 一致 |
| 503 登记表 | 附录 A 完整性 | `check-503-registry.mjs --strict` OK（108 windows / 45 appendix identifiers） | 一致 |

---

## 4. 裁决项建议表

| # | 来源 | 裁决项 | R1 建议 | 终裁方 |
|---|---|---|---|---|
| D1 | W1-D | 参数冻结五项：①P1-75 宽限偏移解释 ②write_pending 分歧处置 ③优先级维度去留 ④SC-04 终证时点 ⑤越窗注入器扩展是否列 W3-B 前置 | 按冻结记录建议值接受；⑤建议列入 W3-B 前置 | **委托人** |
| D2 | W1-C-1 | P1-66 降级机制退役（单请求口径，statistics 并入 roster summary） | 测试已锁单请求行为，建议确认退役 | **委托人** |
| D3 | W1-C-2 | 页内筛选口径：实际实现为服务端全集筛选（先过滤后分页），强于原声明的「仅当前页」 | 建议直接认可升级口径（无静默收缩风险） | **委托人** |
| D4 | W1-B-1 | wave2 证据包缺失（uat-096-wave2-09a-2026-11-30）处置：补跑或豁免 | 缺失属实；建议 Wave 2 安排补录 | **委托人** |
| D5 | W1-B-2 | 09f 文档「p175-pressure inbox 已缺失」表述更正 | 实测该目录存在且 SHA 全 OK，更正主张有实测支撑，**可直接定** | 可直接定（改后知会委托人） |
| D6 | W1-E | 门禁放宽兼容性结论（REQ-0132 §2.1 ／ P1-75 判定器 ／ P1-81 探针） | 三方均核实兼容，**可直接定**：R1 认可门禁改动 | 可直接定 |

---

## 5. 遗留建议（非阻塞，不随本报告强制）

1. W1-A 三项 SUGGEST（deny 复核、容差 docstring 对齐、privacy 锚点用例）建议随 Wave 2 顺手收口。
2. `isDisplayClassAReason` 孤儿导出进入后续清理批次。
3. display-http.ts 门禁负向字符串排除改为正向枚举，防未来新增 reason 时 fail-open。

---

*R1 审查边界遵守声明：本审查未修改任何代码、未改 Spec 状态行、未 commit/push；全部验证为只读命令与测试执行。*

---

## 6. 委托人裁决（2026-12-01）

| # | 来源 | 裁决项 | 裁定 |
|---|---|---|---|
| 1 | W1-C-2（D3） | 筛选口径 | 认可升级口径——搜索/status 为服务端全集筛选（先过滤后切片），比原声明「页内」更强、无静默收缩。 |
| 2 | W1-C-1（D2） | P1-66 降级机制退役 | 批准。statistics 独立降级机制随分页合并进 roster summary 单请求口径。 |
| 3 | W1-C | AgentList pending 分支 | 委托人确认删除（统计/名册版本不一致时暂缓拼接的 pending 分支删除）是新决策；与早前「保留」注释相悖处以本次裁决为准。 |
| 4 | W1-E SUGGEST | 孤儿导出 `isDisplayClassAReason` | 留待后续清理批次，本轮不删。 |
