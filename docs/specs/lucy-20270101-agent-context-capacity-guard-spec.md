# REQ-0374 Agent 上下文容量基线与导入门禁（第一期）Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v1.0 |
| 阶段 | S5 |
| 稳定 ID | `REQ-0374` |
| 台账号 | 无 |
| 需求台 | [REQ-0374](../backlog/entries/REQ-0374-agent-context-capacity-guard.md) · 需求 P0（不入既有核心分母）· 目标版本 `v0.46.0` 第一期（[范围勘误](../backlog/README.md#req0374-errata)） |
| 目标版本 | v0.46.0（第一期） |
| 独立终审 | [REQ-0374 S2 终审与定稿记录（3 轮 Codex CLI 外审 + 委托人授权自审闭合定稿）](../reviews/2027-01-01-req0374-s2-independent-review.md) · 2027-01-01 |
| 验收夹具 | [lean](../qa/uat/suites/req0374-agent-context-capacity-guard/fixtures.md)（见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，最低配置 `2C/4Gi`，小批量自建） |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [需求正文](../backlog/entries/REQ-0374-agent-context-capacity-guard.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–4 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 |
| 设计章节 | [状态呈现](../../webui/docs/design-system/16-patterns-states.md) · [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) |
| 架构对齐 | MCP §6.3 · AR-02 · AR-05 · AR-06 |
| 状态 | S5｜功能合同已收口（SC-01～SC-11 全部 PASS，本机 3 组主流 Agent 1,215 次会话实测得出建议值 `4000` estTokens，隔离 Docker `lean` + 真实前台 Chrome 验证通过；[收口记录](../reviews/2027-01-01-req0374-s5-closure-record.md)）。≠ 可上线 |
| 授权边界 | 2026-12-31 委托人裁定 P0、并入 0.46 第一期；2027-01-01 委托人授权 S2 自审定稿、S3 全量开发、切换第三组合为 Kimi Code CLI 及方案 A 正式采集。功能合同已收口，未授权发布或交付 |
| 配对 Plan | [lucy-20270101-agent-context-capacity-guard-plan.md](../plans/lucy-20270101-agent-context-capacity-guard-plan.md) |
| 测试台 | [UAT-SUITE-REQ0374-AGENT-CONTEXT-CAPACITY-GUARD](../qa/uat/suites/req0374-agent-context-capacity-guard/suite.md) · **PASS**（[2027-01-01 跑次](../qa/uat/suites/req0374-agent-context-capacity-guard/runs/2027-01-01-antigravity-req0374/report.md)） |
| 输出位置 | `docs/specs/lucy-20270101-agent-context-capacity-guard-spec.md` |

## 闭口层级

- 层级：功能合同
- 本条承诺：用户在 wiki、skill 与单表（含追加）及整包语义 YAML 的预览和保存入口（见 §5 入口矩阵；整源 manifest 写入入口明确不在第一期），能在入库前看到「该资产是否超出主流 Agent 与模型可可靠消费的容量」及一句拆分建议；针对同一最终内容与同一配置版本，预览与保存的判定完全一致；建议值来自可复现的实测并取冻结组合中的最保守值；内置 `lucy-ops` 官方副本不超过该建议值。第一期只提示，不阻断，不改变任何已有硬上限与并发拒绝合同。
- 本条出口：SC-01～SC-11 的单测、组件测试、隔离 Docker `lean` 档下的纯 MCP 与前台浏览器证据，成对覆盖「建议生效」与「合法用户仍可保存、读取」。容量探针报告（本机冻结组合的一次真实采集）是 SC-04 的输入证据，随报告编号登记。
- 范围映射（需求正文 → 本条）：一期＝skill、wiki、单表（编辑/导入/追加）与整包 YAML 的软提示，探针、配置、CI、本地命令与 `asset-authoring` 指引；后续＝硬拒绝、存量迁移与豁免、行数与 YAML 条目数维度、整源 manifest 写入软提示；暂不适用＝整源 manifest 读取探测（无对应 MCP 读取工具）。
- 不在本条出口：硬拒绝门禁、存量超限资产迁移与豁免（后续版本）；整源 manifest 写入与读取探测；探针覆盖全部外部模型厂商；性能专项与整库 Agent 旅程；KTX 源码改动；导航与 IA 变更；周期复测的长期运营；版本发布取证。
- 上线关系：本条收口不表示可上线。

## 产品取舍

任务：治理方（P2）上传、编辑、导入或追加 wiki、skill、语义 YAML 时，当场知道这份资产是否过大、过大时该怎么拆；作者（含运维作者）借助 `asset-authoring` 指引与本地命令／预览入口在写入前自查；问数方（P1）读到的资产因此更可能落在 Agent 可有效消费的范围内（降低风险，不作保证）。

取舍：先测后定，阈值不写死，由探针报告决定并经配置引用报告编号，报告缺失或配置未建时 API 与 CLI 明确说「未测量」、WebUI 不显示也不拒绝。统一取最保守值，不分模型、Agent 与资产类型，因为用户无法预知资产将被哪个 Agent 读取，代价是阈值偏低，报告须写明决定组合以便升级后上调。采样收敛为本机 3 组主流 Agent+模型配对（每单元格 90 次样本、允许少量失败同时守住 90% 单元格下界与 80% 位置桶下界），兼顾统计严谨与单次采集可执行性。只提示不阻断，第一期不新增会让存量主路径失败的拒绝路径。预览、保存、CI 与本地命令共用一套判定函数。`lucy-ops` 内置 `ops-questioning` 专司运维问数并瘦身拆分，作者规则独立落 `asset-authoring.md`（≤ 8 行），阈值数字由 CI 校验与配置一致。

可验证结果：SC-01～SC-11。

## 问题背景与证据锚点

- 现象：历史上 wiki、skill 与配置 YAML 体积过大，Agent 与模型难以消费，用户以为导入有效，实际无效（见[需求正文](../backlog/entries/REQ-0374-agent-context-capacity-guard.md)）。
- 现有上限只管传输与防滥用（源码核对，2026-12-31）：语义 YAML 单文件 8 MiB、整包 16 MiB、ZIP 20 MiB（`webui/server/semantic-limits.ts` 的 `SEMANTIC_BATCH_LIMITS`）；wiki Markdown 上传文件级上限 1 MiB（`webui/server/wiki.ts:1735–1741`，`400 WIKI_MARKDOWN_TOO_LARGE`），Fastify 默认 HTTP 请求体上限 1 MiB（`webui/server/index.ts:1225–1231`，超限 `413 FST_ERR_CTP_BODY_TOO_LARGE`）。`webui/server/skills/validator.ts` 只做结构校验（名称、标题、域、角色、状态、owner），无容量校验；HTTP 请求体上限仍适用。
- 读取路径无截断（源码核对）：`wiki_read` 经 `wiki-acl.ts` 剥离 frontmatter 后将整份 `page.body` 序列化返回（`webui/server/proxy/mcp-proxy.ts:13035–13045`）；`lucy_skill_read` 重新读取并返回 `skill.raw || skill.content`（含 frontmatter，`mcp-proxy.ts:14351–14404`）。对外默认 canonical 工具名以 `webui/server/mcp/tool-profile.ts` 为准（`wiki_get`、`skill_get`、`data_schema_get`），旧名为兼容别名，探针须固定 profile 并在报告记录。
- 仓内小量级先例：查询结果附带业务规程的预算 B=8192 字节、N=2 份（`webui/server/proxy/context-delivery.ts` 的 `CONTEXT_DELIVERY_BUDGETS`）。它约束附带内容，不约束资产本身，本条不改动它，不作为本条阈值依据。
- 内置 `skills/lucy-ops/ops-questioning.md` 约 10 KB，`wiki/lucy-ops/ops-questioning.md` 约 9.5 KB，官方副本共 6 份（3 份 Skill、3 份 Wiki），均无容量指引。属前瞻假设：目前无脱敏真实失败样例留档。反证边界：若探针证明 10 KB 级资产在冻结组合下全通过，仅说明「当前冻结组合与夹具未复现该量级的容量失败」，不排除更大资产或其他因素，阈值仍取实测值。
- 仓内无针对 `skills/`、`wiki/` 的体积门禁（`scripts/gates/` 无相关项）。

## 功能契约与边界

### 1. 容量估算函数（G1）

`estimateTokens(text)`：纯函数、确定性、无外部依赖。输入 UTF-8 文本，输出 `{ bytes, chars, estTokens }`。

- 初始口径：`estTokens = ceil(bytes / divisor)`，初值 `divisor = 3`。
- 冻结分词器：至少两种，在 `scripts/capacity/probe-matrix.json` 中冻结名称与精确版本（例如 `tiktoken/o200k_base` 与 `tiktoken/cl100k_base` 或对应官方 tokenizer）。
- 留出集分布冻结：独立留出集，不与除数调参样本重叠。按语言与资产类型分 3 组（中文 wiki、英文 skill、表级 YAML），每组至少 **299 份**，并按体积分层抽样：`0.5k–2k`、`2k–8k`、`8k–32k`、`32k–128k` 字节四档每档 ≥ 60 份，来源为确定性合成器与仓内非敏感样本（来源清单随校准报告落盘）。
- 覆盖率与高估上限：每组对每个冻结分词器全部满足「估算 ≥ 真实」（299/299 零失败，单侧 95% 精确下界 `99.0031%` ≥ 99%），且每组「估算 / 真实」比值的中位数不得超过 `1.5`。
- 统一除数可行性：必须存在一个正数除数同时满足全部 3 组 × 全部冻结分词器的覆盖率与中位比要求。不存在时停止推导，报告判无效，须修订本 Spec（如分资产设除数）后重来。
- 除数变更视为估算版本变更，必须用新的独立留出集重新校准，并随配置发布。预览、保存、CLI、CI 读同一份。

### 2. 容量探针（G2，离线研究工具）

命令 `npm run capacity:probe`（新命令，落地时登记到[测试门禁文档](../governance/test-layers-and-release-gates.md)）。只产出报告，不随产品发布。

**必测矩阵冻结（2027-01-01 委托人裁定本机 3 组主流组合）。** `scripts/capacity/probe-matrix.json` 在采集前冻结以下 3 组（Agent、模型）配对：

| 组合 ID | 本机 CLI 与实测版本 | 锁定模型 | 非交互与 MCP 调用形态 | 本机前置条件（2027-01-01 探查实况） |
|---|---|---|---|---|
| `claude-deepseek` | `claude` v2.1.346（Claude Code） | `DeepSeek-Flash`（显式 `--model DeepSeek-Flash`） | `claude -p --output-format stream-json --mcp-config <隔离文件>` | 已就绪；报告须记录 `ANTHROPIC_BASE_URL` 与响应流返回的实际模型 ID，防误切至 Haiku/Opus 映射模型 |
| `codex-gpt` | `codex` v0.173.0（Codex CLI） | `gpt-6.3-astra`（显式 `-m gpt-6.3-astra`） | `codex exec -s read-only -m <model> --json` + 隔离栈 MCP 覆写 | 已就绪（`~/.codex/auth.json` 与配置存在） |
| `kimi-k32` | `kimi` v2.11.1（Kimi Code CLI，`/Users/forrest/.kimi-code/bin/kimi`） | `kimi-code/k3.2-flash`（显式 `-m kimi-code/k3.2-flash`） | `kimi -p -m kimi-code/k3.2-flash --output-format stream-json` + 隔离目录 `.kimi-code/mcp.json` | 已就绪（2027-01-01 委托人裁定由原 `grok-auto` 切换为 Kimi Code CLI；`kimi doctor` 已认证，窗口 1M 按 `~/.kimi-code/config.toml` `max_context_size=1048576` 登记，模型或 CLI 升级触发复测） |

3 组 × 3 种资产类型（skill、wiki、表级 YAML）= **9 个单元格**。缺任一冻结对或采集中途删对，报告判无效，不得生成阈值。

**测量对象分三层记录。**
- **层 1（原始资产）**：字节数、估算 token、针位。
- **层 2（Lucy 工具返回）**：字节数、估算 token、针是否存在及其在返回内容中的位置桶（前 10%、中间、后 10%）。读取工具使用固定 canonical profile 下的 `wiki_get`、`skill_get`、`data_schema_get`。表级 YAML 探针读者须对合成测试表 `uat374_probe_tbl` 持有显式读取与全列可见授权，针位以层 2 返回内容中的实际位置计桶。
- **层 3（宿主实际消费）**：记录宿主是否截断、回答是否正确，以及证据等级三分类：`observed`（直接读自 CLI `stream-json`/`--json` 轨迹的输入 token 与工具回显）、`verifiable_estimate`（由层 2 返回字节加记录的提示包装开销推算，附原始轨迹路径）、`unobservable`（均不可得）。若截断判定或回答正确性为 `unobservable`，该次采样按失败处理；窗口占用分解若为 `unobservable`，须在报告显式标注，不得伪造占比。

**失败分类与预登记排除规则。**
- `projection_loss`：层 2 缺针，且已记录返回内容摘要证明缺失来自授权投影。**仅此一类**可从样本中排除并补样。
- `lucy_truncation`：Lucy 自身截断。属产品侧失败，计入失败并单列报告，不得排除。
- `host_truncation`、`model_miss`、`tool_error`、`timeout`：均计入失败。
- 有效率与补样上限（按**单个位置桶**计算）：每个位置桶目标为 **5 个有效样本**，要求桶有效率 `有效样本 / 总尝试次数 ≥ 80%`，对应每桶最多尝试 **`floor(5 / 0.80) = 6` 次**（最多允许 1 次 `projection_loss` 补样）。6 次尝试仍不足 5 个有效样本，或无法取得层 2 证据（一律计失败），该桶判无效，整份报告无效，不得推导。

**采样与判据（2027-01-01 委托人裁定方案 A）。**
- 每个单元格分 3 个针位置桶（前 10%、中间、后 10%），每桶 **5 个有效样本**，单元格共 **15 个有效样本**。
- **单元格通过条件（双门槛）**：单元格总失败数 **≤ 1**，且每个位置桶失败数 **≤ 1**。
  - 统计保证（精确 Clopper-Pearson 单侧 95% 下界）：单元格 15/15 下界 **`81.90%`**、14/15 下界 **`72.33%`**；单位置桶 5/5 下界 **`54.93%`**，可可靠检出宿主截断（0% 召回）与末尾显著衰减。
  - 可行性（真实单次成功率 99% 时）：单单元格通过概率 **`99.04%`**，全部 9 个单元格同时通过首档 `1k` 的概率 **`91.66%`**。
- 独立性：每次采样使用全新会话与独立生成的夹具实例，事实内容由固定种子序列生成并写入报告。夹具同源生成的不完全独立局限须写入报告。
- 成本与硬上限：3 组合 × 3 资产类型 × 6～9 档 × 15 样本，基础约 **810～1,215 次会话**，含补样与二分的硬上限 **2,000 次会话**。达上限立即停止并输出诊断报告，不写配置文件，交委托人裁定。采集（Plan T2）前须委托人确认成本。

**体积阶梯与停止规则。** 必测档按 `estTokens`：`1k、2k、4k、8k、16k、32k、64k、128k`。每个（组合×资产类型）从 `1k` 逐级上升，首次失败后再多测两档即停（不足两档则测到 `128k` 为止）。缺任一应测档，判 `incomplete_ladder`。

**全局二分（第二阶段）。** 第一阶段完成后，若全部（组合×资产类型）均通过 `1k`，取全局最小的首轮连续通过下界 `G = min limit_1(c, t)`。若 `G < 128k`，令 `N` 为阶梯中 `G` 的下一档，计算全局二分点 `b = round_0.5k(sqrt(G × N))`（四舍五入到最近的 `0.5k`），在**全部 9 个**（组合×资产类型）上补测 `b`。若 `G == 128k`，不执行二分。

### 3. 阈值推导（G3）

`deriveThreshold(matrix, windows)` 纯函数。按以下固定顺序校验，任一不满足即返回明确错误码，不得外推：

1. 矩阵完整性：包含全部冻结对（否则 `missing_frozen_pair`）；每个已测单元格 3 个位置桶各有 5 个有效样本且桶有效率 ≥ 80%（否则 `insufficient_samples`）。
2. 首档下界（优先于高档与二分完整性）：若任一（组合×资产类型）的 `1k` 不通过，立即返回 `below_floor`。
3. 阶梯与二分完整性：每个（组合×资产类型）均测齐从 `1k` 到「首败后两档或 `128k`」的全部必测档（否则 `incomplete_ladder`）；当 `G < 128k` 时，全部（组合×资产类型）均已测全局二分点 `b`（否则 `incomplete_bisect`）。

推导规则：
1. 每个（组合×资产类型）的首轮下界 `limit_1(c, t)`：从 `1k` 起连续通过的最大必测档。首败之后的任何通过（非单调）不跨越，但在报告标出。
2. `G = min over (c, t) of limit_1(c, t)`。
3. 召回决定值 `recommend0`：若 `G == 128k`，`recommend0 = 128k`；否则若全局二分点 `b` 在**全部**（组合×资产类型）均通过，则 `recommend0 = b`，否则 `recommend0 = G`。
4. 共同验证通过集合 `V`：在全部（组合×资产类型）上均已测且均通过的体积集合（必含 `{1k..G}`；当 `b` 全通过时含 `b`）。
5. 预算上限 `cap = floor(0.05 × 所测模型最小官方窗口)`；若 `cap < 1k`，返回 `cap_below_floor`。
6. `recommendTokens = max { v ∈ V : v ≤ min(recommend0, cap) }`。`binding = "recall"`（当 `recommend0 ≤ cap`）或 `"budget"`（当 `cap < recommend0`）。
7. `decidedBy`（字符串数组，逐字节升序，确定无歧义）：
   - 当 `binding == "recall"` 且 `recommend0 == G`（且存在 `b`）：取 `limit_1(c, t) == G` 或在 `b` 上失败的 `(comboId + ":" + assetType)` 并集（若 `G == 128k` 则取全部 9 项）；
   - 当 `binding == "recall"` 且 `recommend0 == b`：取 `limit_1(c, t) == G` 的 `(comboId + ":" + assetType)` 集合；
   - 当 `binding == "budget"`：取官方窗口等于 `min(windows)` 的 `comboId` 集合。
8. 输出完整字段：`{ recommendTokens, decidedBy, binding, estimatorDivisor, reportId, measuredAt, matrixId }`。

5% 是产品预算假设，不是实测结论。报告逐组合记录官方窗口、有效可用窗口及系统提示/工具定义/历史/返回包装占用（按 §2 层 3 证据等级标注，不可观测时标 `unobservable`），并列 3%、5%、10% 的灵敏度推导结果。生效值固定为 5%，调整须修订本 Spec。

### 4. 阈值配置与状态表（G4）

配置 `webui/config/context-capacity.json`：`configVersion`、`reportId`、`matrixId`、`measuredAt`、`estimatorDivisor`、`recommendTokens`、`decidedBy`、`binding`、`staleAfterDays`（默认 90）。`recommendTokens` 须为正整数，`estimatorDivisor` 须为正数，`decidedBy` 须为非空字符串数组，否则按配置损坏处理。

机器可读报告 `docs/reviews/<date>-req0374-capacity-probe.json` 与可读报告 `.md` 同目录。CI 从机器可读报告重新执行 `deriveThreshold`，逐项核对 §3 第 8 点全部 7 个字段，任一不一致即 CI 失败。冻结矩阵与留出集校准结果从报告同目录读取。

| 状态 | 判定条件 | API 字段 | WebUI | CLI | CI |
|---|---|---|---|---|---|
| 生效 | 配置完整且有效 | `ok` 或 `advise` | 仅 `advise` 显示 | 输出结论 | 通过（并核对报告重推） |
| 未配置 | 配置文件不存在 | `unmeasured`，`reason: "not_configured"` | 不显示 | 输出「未测量（未配置）」 | 只告警，跳过数值核对 |
| 配置损坏 | 文件存在但解析失败、缺字段或值非法 | `unmeasured`，`reason: "config_invalid"`，服务端日志一行 | 不显示 | 输出原因 | 失败 |
| 配置在但报告缺失 | 配置文件有效，仓内无对应 `.json` 报告 | 运行时不读报告，沿用配置 | 沿用配置 | 仓内运行时沿用配置并告警 | **失败** |
| 报告不符 | CI 重推结果与配置任一字段不相等 | 运行时不读报告，沿用配置 | 沿用配置 | 仓内运行时沿用配置并告警 | **失败** |
| 陈旧 | 超过 `staleAfterDays` | 沿用配置 | 沿用配置 | 告警 | 告警 |

`unmeasured` 时 `recommendTokens`、`reportId`、`configVersion` 均为 `null`，`bytes`、`chars`、`estTokens`、`contentSha256` 照常返回。「明确说未测量」仅指 API 与 CLI 输出；WebUI 静默不显示。配置版本变化后，后续响应带新 `configVersion`。

### 5. 容量判定函数、响应字段与入口矩阵（G5）

`assessCapacity(kind, finalText)`，`kind ∈ {skill, wiki, semantic_yaml}`，单文件输出：

```text
{ state: "ok" | "advise" | "unmeasured", reason?: string,
  bytes, chars, estTokens, recommendTokens: number | null,
  reportId: string | null, configVersion: string | null,
  contentSha256: string, hint?: string }
```

- 判定对象是**最终候选内容**：skill 为写入器装配后的完整 Markdown（含 frontmatter）；wiki 为落盘 Markdown；表级 YAML 为预览/写入产出的目标 YAML 文本。
- `estTokens > recommendTokens` 为 `advise`。不改变任何 HTTP 状态码、保存结果、既有硬上限与并发拒绝。

**入口矩阵（全部纳入第一期，附精确路由、函数与 JSON 响应路径）：**

| 资产 | 预览入口（函数） | 保存／提交入口（函数） | `capacity` JSON 路径 | 既有并发／硬限制合同（不改动） |
|---|---|---|---|---|
| skill 创建 | `POST /api/skills/preview`（`previewCreateSkillFile`） | `POST /api/skills`（`createSkillFile`） | `capacity`（顶层） | 既有结构校验与重名冲突 |
| skill 编辑 | `POST /api/skills/:domain/:name/preview`（`previewUpdateSkillFile`） | `PUT /api/skills/:domain/:name`（`updateSkillFile`） | `capacity`（顶层） | 缺版本 `428`、版本陈旧 `409`（`skills/writer.ts:109–114,344`） |
| wiki 编辑 | `PUT /api/wiki/:key` 带 `dryRun: true`（`previewWikiWrite`） | `PUT /api/wiki/:key`（`writeWiki`） | `data.capacity` | 版本陈旧 `409`（`wiki.ts:413–416,1676`） |
| wiki 上传 | `POST /api/wiki/upload/preview`（`previewWikiUpload`） | `POST /api/wiki/upload/commit`（`commitWikiUpload`） | `data.capacity` | 预览摘要不符 `409`；文件 >1 MiB `400 WIKI_MARKDOWN_TOO_LARGE`（服务层）；HTTP 体 >1 MiB `413 FST_ERR_CTP_BODY_TOO_LARGE` |
| 单表编辑 | `PUT /api/sources/:conn/:schema/:table` 预览（`previewSourcePatch`） | 同路径保存（`writeSourcePatch`） | `data.capacity` | 无统一 409；可能产 0 文件（`noChanges: true`）、单文件或 Manifest+overlay 双文件 |
| 单表导入 | `POST /api/sources/:conn/:schema/:table/import` 预览（`previewSourceYamlImport`） | 同路径保存（`writeSourceYamlImport`） | `data.capacity` | 既有 YAML 校验与文件上限 |
| 单表追加 | `POST /api/schema-manifests/:conn/:schema/tables` 带 `dryRun`（`index.ts:2014–2055`） | 同路径 `dryRun: false` | `data.capacity` | 仅允许 `{table, yaml, dryRun}`，既有表已存在与校验拒绝不变 |
| 语义校验与维护包 | `POST /api/semantic-assets/validate`（`validateSemanticAssets` / `stageSemanticMaintenanceImport`）；`GET /api/semantic-assets/plans/:validationId`（`describeSemanticBatchPlanWithPending`） | `POST /api/semantic-assets/publish`（`publishSemanticAssets`） | `data.capacity` | 普通校验无批量计划（`GET /plans/:id` 返 `409 PLAN_PREVIEW_NOT_AVAILABLE`）；维护包陈旧 `409 SEMANTIC_PLAN_DIGEST_MISMATCH`；单文件/整包超硬限 `400 FILE_TOO_LARGE`；维护包无变更 `no_change` 不跳转 |

**明确排除（第一期不做）**：整源 manifest 写入入口（`webui/server/index.ts:3947–3984`），与整源读取探测一并留待后续版本。

**单表多文件与整包聚合口径：**
- 单表编辑产 0 文件（`noChanges: true`）或维护包状态为 `no_change` 时，返回 `{ state: "ok", reason: "no_changes", totalExceeded: 0, exceeded: [] }`。
- 单表编辑同时产出 Manifest 与 overlay 两文件，或维护包/多文件校验含多个可编辑覆盖文件（只读依赖文件一律不计）时：逐文件调用 `assessCapacity("semantic_yaml", text)`，响应返回 `totalExceeded` 与 `exceeded`（最多前 5 项），排序固定为 `estTokens` 降序、同值按目标路径逐字节升序（`a.path < b.path ? -1 : 1`）。任一文件为 `advise` 时汇总 `state = "advise"`。

**预览与保存一致性**：同一入口对同一最终候选内容（`contentSha256` 相同）且同一 `configVersion`，预览与保存的 `capacity` 全字段逐一相等。并发冲突入口（skill 更新、wiki 写/传、维护包发布）在他人修改后返回既有 `409` 且不写入，刷新或重新预览后带新内容摘要并可保存；无 409 的单表入口在内容变化后保存以最终写入内容重算。配置版本切换后后续响应带新 `configVersion`。

提示文案：一句话，写明估算量、建议值，以及「入口放摘要，细节拆到引用文件或多个页面」，并标明为估算。

### 6. WebUI 呈现（G6）

在既有页面既有的预览或结果区内加一行行内提示，复用现有提示样式，不新增页面、菜单、Tab、按钮或弹窗：
- `/wiki`（`webui/src/pages/WikiEditor.tsx`）
- `/skills`（`webui/src/pages/skills/**`）
- `/catalog/:conn/:schema/:table`（`webui/src/pages/TableEditor.tsx`，覆盖单表编辑与导入）
- `/publish/workbench`（`webui/src/pages/publish/**` 与 `webui/src/components/semantic-assets/PublishBatchPlanPanel.tsx`，承接 `/catalog` 整包导入有变更跳转后的持续呈现；`/catalog` 整包无变更不跳转，也不需单独新增提示区）

仅 `advise` 时显示。`ok` 与 `unmeasured` 不显示。既有主按钮、确认弹窗与保存行为不变。

### 7. 内置资产、安装链与 CI（G7）

- 官方副本集合（6 份，与 `webui/server/__tests__/ops-probe-usage-and-routing.test.ts` 一致）：3 份 Skill（`skills/lucy-ops/`、`config/skills/lucy-ops/`、`webui/config/ops-evidence/skills/lucy-ops/`）与 3 份 Wiki（`wiki/lucy-ops/`、`config/wiki/lucy-ops/`、`webui/config/ops-evidence/wiki/lucy-ops/`）。Git 忽略目录（如 demo 副本）不作为 CI 输入。
- 安装与升级链：新增的 `asset-authoring.md` 与 `ops-questioning` 引用文件须纳入 `webui/config/ops-evidence/` 模板与 `webui/server/ops-evidence/assets.ts` 资产注册（同时兼容 `lucy-ops` 与 `platform-telemetry` 运行目录映射，`assets.ts:114–133`）。修改既有官方模板前，须在 `webui/server/ops-evidence/stock-digests.ts` 登记旧摘要（Skill `09e10afd0259…`、Wiki `bd19acf3652c…`），保证新装可用、旧官方模板可升级、客户定制内容受保护不被覆盖。
- 既有业务细则单测：`webui/server/__tests__/ops-probe-usage-and-routing.test.ts` 拆分后改为覆盖「入口 + 引用文件」合集，保证既有细则断言不丢失。
- `npm run lint:capacity`：逐文件检查全部官方副本不超过建议值；核对同类型官方副本内容一致（不跨 Skill/Wiki 比较）；核对 `asset-authoring.md` 规则 ≤ 8 行且引用阈值等于配置（`ops-questioning` 不含阈值数字）；核对拆分入口含显式引用键且引用资产同域、已发布、授权角色不窄于入口；按 §4 重推报告与核对配置。

### 8. 本地自查命令（G8）

`npm run capacity:check -- <路径...>`：复用同一 `assessCapacity`，输出与 API 同构字段。退出码：`0`＝检查完成（含 `ok`、`advise`、`unmeasured`）；`2`＝文件不可读或参数错误。第一期超限不阻断。

### 9. `lucy-ops` 指引与作者角色（G9）

- `ops-questioning.md` 专司运维问数（`roles_allowed: [lucy_ops_reader]`），仅瘦身拆分为短入口 + 同域引用文件，保留全部问数细则，不含容量阈值数字。
- 在 `skills/lucy-ops/` 新增作者指引短入口 `asset-authoring.md`（规则 ≤ 8 行）：写入或修改 wiki、skill、YAML 前，有本地仓库时运行 `capacity:check`，无本地仓库时调用对应预览 HTTP 入口读取 `capacity`；超建议值先拆分；未测量时不判断。
- **冻结授权角色（2027-01-01 委托人确认）**：`roles_allowed: [lucy_config, lucy_admin]`（遵循 `ops-evidence/assets.ts` 禁用 `["*"]`；遵守 `ops-evidence/ensure.ts` D22，不自动改写客户现网 `access.yaml`，客户自定义作者角色由管理员显式追加）。

## 核心流程（伪代码）

```text
# ─── 路径 A：运行时判定（预览与保存共用）───
function assessCapacity(kind, finalText):
    cfg = loadContextCapacityConfig()
    m = measure(finalText, cfg?.valid ? cfg.estimatorDivisor : 3)
    sha = sha256(finalText)
    if cfg is absent:  return { state: "unmeasured", reason: "not_configured", ...m, recommendTokens: null, reportId: null, configVersion: null, contentSha256: sha }
    if cfg is invalid: logOnce("capacity_config_invalid"); return { state: "unmeasured", reason: "config_invalid", ...m, recommendTokens: null, reportId: null, configVersion: null, contentSha256: sha }
    base = { ...m, recommendTokens: cfg.recommendTokens, reportId: cfg.reportId,
             configVersion: cfg.configVersion, contentSha256: sha }
    if m.estTokens > cfg.recommendTokens: return { state: "advise", ...base, hint: buildHint(m, cfg) }
    return { state: "ok", ...base }

function assessMultiYaml(files):      # 仅计本次可编辑覆盖/产出文件，不含只读依赖
    if files.length == 0: return { state: "ok", reason: "no_changes", totalExceeded: 0, exceeded: [] }
    items = [ { path: f.path, ...assessCapacity("semantic_yaml", f.text) } for f in files ]
    if any item.state == "unmeasured": return first unmeasured item
    bad = [ x for x in items if x.state == "advise" ]
    sort bad by (-x.estTokens, bytewiseAsc(x.path))
    return { state: bad.length > 0 ? "advise" : "ok", totalExceeded: bad.length, exceeded: bad.slice(0, 5), ... }

function handlePreview(kind, input):
    candidate = buildFinalCandidate(kind, input)      # 与保存使用同一装配函数
    result = existingValidateAndPreview(input)        # 既有拒绝与错误码不变
    attachCapacity(result, candidate)
    return result

function handleSave(kind, input):
    saved = existingValidateAndSave(input)            # 既有并发 409/428 与硬上限拒绝不变
    if saved.ok: attachCapacity(saved, saved.finalCandidate)
    return saved

# ─── 路径 B：阈值推导（离线，严格顺序）───
function passes(cell):
    # 仅 projection_loss 允许排除并补样（每桶最多 37 次尝试，保证有效率 >= 80%）
    # lucy_truncation / host_truncation / model_miss / tool_error / timeout / 缺层2或层3结果 均计失败
    require every bucket in [front, mid, tail] has valid == 30 and valid / attempts >= 0.80
    return totalFailures(cell) <= 4 and all(bucketFailures(b) <= 2 for b in [front, mid, tail])

function deriveThreshold(matrix, windows):
    require matrix covers all frozen pairs                     else error "missing_frozen_pair"
    require every tested cell meets bucket valid==30 & >=80%   else error "insufficient_samples"
    for (c, t): if not passes(cell(1k, c, t)):                 return error "below_floor"
    for (c, t): require all required rungs (1k..min(128k, firstFail+2)) tested  else error "incomplete_ladder"
    for (c, t): limit1[c, t] = largest s where all required s' <= s pass
    G = min(limit1.values)
    if G < 128k:
        b = round_0_5k(sqrt(G * nextRung(G)))
        require every (c, t) tested cell(b, c, t)              else error "incomplete_bisect"
        bAllPass = all(passes(cell(b, c, t)) for (c, t))
        recommend0 = bAllPass ? b : G
    else:
        bAllPass = false; recommend0 = 128k
    V = { s in {1k..G} } union (bAllPass ? { b } : empty)
    cap = floor(0.05 * min(windows))
    if cap < 1k:                                               return error "cap_below_floor"
    recommend = max { v in V : v <= min(recommend0, cap) }
    binding = (recommend0 <= cap) ? "recall" : "budget"
    decidedBy = computeDecidedBy(binding, recommend0, G, b, limit1, windows)  # bytewise sorted array
    return { recommendTokens: recommend, decidedBy, binding, estimatorDivisor, reportId, measuredAt, matrixId }

# ─── 路径 C：CI ───
if config absent: warn("not_configured"); skip numeric checks
else:
    require config valid and report.json exists                else fail
    require rederive(report.json) == config on all 7 fields    else fail
    for f in officialCopies(6 + refs + asset-authoring): if advise => fail
    check same-type official copies equal, asset-authoring rule <= 8 lines & cited == config
    check ops-questioning has no threshold number, ref keys resolvable, stock digests registered
```

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定，整体按最差子面。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：读取内置与已入库资产，超大时可能漏读且无从判断；**报告面**：未触碰 | **问数面**：新入库超大资产在入库前已被提示，降低漏读风险但不作保证；内置 `ops-questioning` 拆分为入口加引用后，冻结 5 题全对、读取 ≤ 2 次、耗时无明显恶化；**报告面**：不变 | P1·问数面 ＝ / P1·报告面 ＝ | SC-10（冻结 5 题 5/5、调用 ≤ 2 次及拆前后耗时对照）、SC-11（存量读取不变）。软提示不保证资产可靠，故不判 ↑ | 若拆分导致答错、调用 > 2 次或中位耗时增幅 > 20%，判回归并按 Plan 回退拆分前模板 |
| P2 治理方 | **语义口径面**：上传成功即以为生效；**权限授权面**：未触碰 | **语义口径面**：全部第一期预览与保存入口即时提示超出建议值及拆分建议，仍可保存；**权限授权面**：不变 | P2·语义口径面 ↑ / P2·权限授权面 ＝ | SC-05、SC-06、SC-07、SC-08、SC-09 | — |
| P3 运维方 | **运行观察面**：实例运行观察未变；**交付运维面**：内置模板随安装链部署 | **运行观察面**：未新增实时运行观察指标，保持不变；**交付运维面**：新增模板与引用随官方安装链升级且保护定制内容，作者侧获得自查入口与 CLI | P3·运行观察面 ＝ / P3·交付运维面 ＝ | SC-10（新装、旧模板升级、定制保护与完整自查实跑） | — |
| P4 管理层 | **口径质量面**：不知道资产是否生效 | **口径质量面**：本期无新增管理层可见面，报告供评审追溯，日常体验不变；业务结果面不变 | P4·口径质量面 ＝ / P4·业务结果面 ＝ | SC-04（报告可追溯，非管理层入口） | — |

无 `↓`。风险与补偿：保守阈值使部分合法大资产出现提示，第一期只提示不阻断（SC-05～SC-07、SC-11）；内置资产拆分的回归阈值与回退见 Plan。

## 验收标准

运行资源：最低配置 `2C/4Gi`，`lean`，小批量自建。验收范围：本条承诺及其直接相关的拒绝与恢复。无故障注入、无专项 MIP、无跨 Spec 联验。普通 MCP 默认 `mip local`。

| 编号 | 场景与动作 | 通过标准 |
|---|---|---|
| SC-01 | 估算函数单测与校准：同输入多次、空串、纯中文、纯英文、混合、多字节边界；冻结 ≥ 2 种分词器；按四档体积分层的独立留出集每组每分词器 ≥ 299 份；除数放大 100 倍（低估）与缩小为 1/100（高估）两个负例；不存在统一除数的负例 | 同输入结果恒等，空串为 0；留出集全部「估算 ≥ 真实」且中位比值 ≤ 1.5；放大负例因覆盖率不通过；缩小负例因中位比不通过；任一组不足 299 份或出现 1 例失败不通过；无统一除数时推导停止 |
| SC-02 | 探针桩空跑：三层记录（含层 3 证据等级 `observed`/`verifiable_estimate`/`unobservable`）、固定种子、阶梯、停止规则与全局二分、失败分类（`projection_loss` 排除补样且每桶最多 6 次尝试、`lucy_truncation` 计失败）；桶有效率 < 80%；缺冻结对；缺层 2 或层 3 截断/答案证据；夹具每次采样独立生成 | 报告含三层数据与证据等级、针位、种子序列、会话标识、分类计数、逐桶与单元格精确置信下界；同种子复跑一致；仅 `projection_loss` 排除且 ≤ 6 次尝试；有效率不足、缺冻结对、缺关键证据按失败或无效处理 |
| SC-03 | `deriveThreshold` 十例精确数值断言（窗口最小 200k，cap=10k）：① `limit_1` 最小 16k，二分 22.5k 全过 → `8k` / `budget`，`decidedBy` 为最小窗口模型；② `G=4k`，`b=5.5k` 在至少一单元格失败 → `4k` / `recall`；③ `G=4k`，`b = round_0.5k(sqrt(4k×8k)) = 5.5k`：(a) 全部 9 单元格通过 → `5.5k` / `recall`；(b) 任一单元格失败 → `4k` / `recall`；④ 非单调（`4k` 过、`8k` 败、`16k` 过）：`b=5.5k` 败取 `4k`，`b=5.5k` 全过取 `5.5k`，均不跨越 `8k`；⑤ `b` 仅 1 组合测过 → 报错 `incomplete_bisect`；⑥ 缺中间必测档 → 报错 `incomplete_ladder`；⑦ 任一单元格 `1k` 败（即使高档未测）→ 优先报错 `below_floor`；⑧ `cap < 1k` → 报错 `cap_below_floor`；⑨ 缺冻结对或任一桶有效样本 < 5 或有效率 < 80% → 报错 `missing_frozen_pair`/`insufficient_samples`；⑩ 删掉最差组合 → 报错 `missing_frozen_pair`（仅断言拒绝） | 逐例输出与期望全字段相等（含 `decidedBy` 升序数组与 §3 第 8 点全部 7 字段）；⑤～⑩ 均报错且不产出阈值 |
| SC-04 | 配置与报告：CI 重推机器可读报告；分别篡改配置 `recommendTokens`、`estimatorDivisor`、`decidedBy`、`matrixId`、`binding`；配置缺失、损坏（含非正整数 `recommendTokens`）、配置存在但报告缺失、陈旧；真实一次采集报告落库（覆盖 3 组主流配对与模型记录） | 篡改任一项或配置在但报告缺失，CI 均失败；缺失为未配置（运行时 `unmeasured`、`configVersion=null`，CI 只告警）；损坏为 `config_invalid`（日志一行，CI 失败）；陈旧只告警；报告覆盖冻结的 3 组主流组合；配置版本切换后后续响应带新 `configVersion` |
| SC-05 | skill 四入口（创建预览/保存、编辑预览/保存）：最终装配后 Markdown 低于、等于、略高于建议值（含 frontmatter 跨阈值）；编辑缺版本 `428`、陈旧版本 `409` | 低于、等于为 `ok`，略高为 `advise` 且顶层 `capacity` 含拆分建议；四入口保存均成功；装配跨阈值判 `advise`；`428`/`409` 拒绝无写入，刷新后可保存 |
| SC-06 | wiki 四入口（`PUT` 带 `dryRun`、`PUT`、上传预览、上传提交）：同上，字段在 `data.capacity`；分层测超限：服务函数单测传 > 1 MiB 验 `400 WIKI_MARKDOWN_TOO_LARGE`，HTTP 集成传 > 1 MiB JSON 验 `413 FST_ERR_CTP_BODY_TOO_LARGE`；陈旧版本/摘要 `409` | 同 SC-05；两种超限分别在对应测试层返回既有状态码与错误码；改小重传可成功并带 `data.capacity`；`409` 不写入 |
| SC-07 | 单表编辑（含 `noChanges: true` 与双文件）、单表导入、单表追加（`POST /api/schema-manifests/:conn/:schema/tables` `dryRun` 与保存）、语义校验、维护包预览/计划/发布：基于真实导出基线构造维护包（见 fixtures，覆盖文件位于 `overlays/uat374/t_big_a.yaml`～`t_big_h.yaml`，目标路径 `semantic-layer/uat374/t_big_*.yaml`，另有 2 个小覆盖与 1 个未改只读依赖 `_schema/dep_ro.yaml`）；分别跑 3 超限包、8 超限包、无变更包 `no_change`；普通校验请求 `/plans/:id`；超硬上限 | 3 超限包返回 3 项、`totalExceeded: 3`；8 超限包返回 fixtures 固定前 5 项且顺序精确、`totalExceeded: 8`；合法小文件与只读依赖不出现；`no_change` 与 `noChanges: true` 返回 `reason: "no_changes"`；批量计划与发布均带 `data.capacity`；普通校验请求计划保持 `409 PLAN_PREVIEW_NOT_AVAILABLE`；超单文件/整包硬上限返回 `400 FILE_TOO_LARGE`，改小后可发布 |
| SC-08 | 预览与保存对称：① 同内容预览后保存（覆盖 skill、wiki、单表编辑/导入/追加、维护包）；② 装配或规范化后跨阈值；③ 并发冲突入口（skill 更新、wiki、维护包）他人修改后保存；④ 无 409 的单表入口改内容后再保存；⑤ 配置版本切换 | ① 同 `contentSha256` 与 `configVersion` 时 `capacity` 全字段相等；② 预览与保存共用候选装配且一致；③ 返既有 `409`（维护包 `SEMANTIC_PLAN_DIGEST_MISMATCH`）且不写入，刷新重预后摘要更新并保存成功；④ 以最终内容重算且摘要变化；⑤ 带新 `configVersion` |
| SC-09 | WebUI 浏览器验证（`/wiki`、`/skills`、`/catalog/:conn/:schema/:table`、`/publish/workbench`，含 `/catalog` 整包导入有变更跳转工作台及无变更不跳转）：未超限、超限、`unmeasured`；浏览器首屏/提示计时与 API 耗时分列 | 仅超限出现提示，其余状态无提示；既有主按钮与保存行为不变；多文件提示仅在工作台出现，单文件页仅单行；整包有变更跳转后工作台持续展示提示，无变更不跳转 |
| SC-10 | 内置资产与作者自查：① `lint:capacity` 与 7 类变异负例（删引用文件、丢引用键、同类型副本漂移、规则 > 8 行、放大内置资产、改引用数字、未登记旧摘要）；② 新装与旧官方模板升级后引用可达、定制内容保留，既有 `ops-probe-usage-and-routing.test.ts` 覆盖入口+引用全绿；③ `capacity:check` 与 API 同文件字段一致，退出码 0/2 正确；④ 纯 MCP `lucy_ops_reader` 读 `ops-questioning` 入口 → 按引用键读引用，答 `fixtures.md` 冻结的 5 题（拆前先验 5/5），记录调用数与耗时；⑤ 作者完整自查双路径：（a）本地 `capacity:check` 路径（`advise` → 拆分 → `ok`）；（b）无本地仓库 HTTP 预览路径（作者角色 `lucy_config` 经 `skill_get` 读 `asset-authoring` → 调预览 API 得 `advise` → 拆分 → 复预 `ok`） | 官方副本全 `ok`；7 类变异负例均使 CI/升级测试失败；新装与升级通过且保护定制；拆后 5 题 5/5、读取 ≤ 2 次、中位耗时增幅 ≤ 20%；本地与无仓库两条作者自查链路均走通；canonical 工具名正确 |
| SC-11 | 存量与主路径：库内已有超建议值的 wiki、skill、表级 YAML 各一份；纯 MCP 经 `wiki_get`、`skill_get`、`data_schema_get` 读取并再保存；同身份同数据改前改后各读 30 次 | 原文件摘要与 MCP 返回摘要分列且与改前一致（YAML 为授权投影后一致）；再保存成功并带 `advise`；调用次数相同，耗时中位数增幅 ≤ 10%，新增错误 0；零静默删除、降级或拒绝 |

## 交互合同

- 路由：/wiki、/skills、/catalog/:conn/:schema/:table、/publish/workbench
- 基准页：/skills
- 一件事：治理方在上传、编辑、导入或发布 wiki、skill、语义资产前（整包导入的提示在发布工作台承接），看到该资产是否超出 Agent 可可靠消费的容量建议及一句拆分建议，并照常保存或发布
- 状态：首访：打开页面与既有预览区不显示容量提示；空：不适用：无资产内容时没有可判定的容量；加载：不适用：沿用既有预览加载态，不新增占位；错误：不适用：既有校验错误沿用原提示，容量判定失败降级为不显示；0 条：不适用：本条不新增列表；成功：预览或保存结果区在超出建议值时显示一行行内提示，含估算量、建议值与拆分建议；部分：未测量状态不显示任何提示，多文件包只列前 5 个超限文件与总数
- 主动作：既有保存、导入、发布按钮保持唯一 primary，本条不新增按钮，不做阻断、不做二次确认
- 决定信息：提示含估算量、建议值与拆分建议；多文件包给出超限文件总数与前 5 个文件名；估算量标明为估算
- 术语：容量建议与建议值为本条新增，已写入 Terminology Compliance
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，容量提示状态（ok、advise、unmeasured）与既有校验结果、保存结果分列呈现，互不覆盖

## 元素清单

- E1｜/wiki｜首访｜Wiki 预览区｜未超限与未测量时不显示容量提示，既有内容不变
- E2｜/wiki｜成功｜容量提示行｜单个 Wiki 页超出建议值时显示单行提示：估算量、建议值与拆分建议；保存、导入或发布仍可用
- E3｜/wiki｜部分｜未测量状态｜配置缺失或失效时不显示提示也不报错
- E4｜/wiki｜主动作｜既有主按钮｜保持既有唯一 primary，行为与超限与否无关
- E5｜/wiki｜决定信息｜提示内容｜含估算量、建议值与拆分建议，并标明为估算
- E6｜/skills｜首访｜Skill 预览区｜未超限与未测量时不显示容量提示，既有内容不变
- E7｜/skills｜成功｜容量提示行｜单个 Skill 超出建议值时显示单行提示：估算量、建议值与拆分建议；保存、导入或发布仍可用
- E8｜/skills｜部分｜未测量状态｜配置缺失或失效时不显示提示也不报错
- E9｜/skills｜主动作｜既有主按钮｜保持既有唯一 primary，行为与超限与否无关
- E10｜/skills｜决定信息｜提示内容｜含估算量、建议值与拆分建议，并标明为估算
- E11｜/catalog/:conn/:schema/:table｜首访｜单表编辑与导入预览区｜未超限与未测量时不显示容量提示，既有内容不变
- E12｜/catalog/:conn/:schema/:table｜成功｜容量提示行｜单个表级文件超出建议值时显示单行提示：估算量、建议值与拆分建议；保存、导入或发布仍可用
- E13｜/catalog/:conn/:schema/:table｜部分｜未测量状态｜配置缺失或失效时不显示提示也不报错
- E14｜/catalog/:conn/:schema/:table｜主动作｜既有主按钮｜保持既有唯一 primary，行为与超限与否无关
- E15｜/catalog/:conn/:schema/:table｜决定信息｜提示内容｜含估算量、建议值与拆分建议，并标明为估算
- E16｜/publish/workbench｜首访｜批量计划与校验结果区｜未超限与未测量时不显示容量提示，既有内容不变
- E17｜/publish/workbench｜成功｜容量提示行｜多文件包超出建议值时显示前 5 个文件与总数提示：估算量、建议值与拆分建议；保存、导入或发布仍可用
- E18｜/publish/workbench｜部分｜未测量状态｜配置缺失或失效时不显示提示也不报错；包内超限文件只列前 5 个与总数
- E19｜/publish/workbench｜主动作｜既有主按钮｜保持既有唯一 primary，行为与超限与否无关
- E20｜/publish/workbench｜决定信息｜提示内容｜含估算量、建议值与拆分建议，并标明为估算，另含超限文件总数与前 5 个文件名

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows [Lucy 产品术语规范](../../webui/docs/00-product-terminology-standard.md).

New terms: 容量建议（context capacity advice）、建议值（recommended capacity）。
