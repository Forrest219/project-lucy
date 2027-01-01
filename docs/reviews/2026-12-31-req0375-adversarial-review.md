# REQ-0375 Spec 套件对抗性评审记录

| 项目 | 记录 |
|---|---|
| 评审对象 | `REQ-0375` Lucy Ops MCP 自动调用配置作者 Skill（v0.46.1 核心功能及发版阻断项） |
| 关联文档 | [需求正文](../backlog/entries/REQ-0402-ops-authoring.md) · [范围单](../backlog/ops-authoring-0461-scope.md) · [Spec v0.4](../specs/lucy-20261231-ops-authoring-spec.md) · [Plan v0.4](../plans/lucy-20261231-ops-authoring-plan.md) · [UAT 套件](../qa/uat/suites/req0375-ops-authoring/suite.md) · [用例](../qa/uat/suites/req0375-ops-authoring/cases.md) · [夹具](../qa/uat/suites/req0375-ops-authoring/fixtures.md) · [原 S2 记录](2026-12-31-req0375-s2.md) · [代码审查](2026-12-31-req0375-cr.md) · [合同复审](2026-12-31-req0375-contract-review.md) |
| 评审分支与提交 | 分支 `feat/req0375-ops-authoring` · HEAD `8f11922abd211302357217ed130141a145d05b5c`（工作树 `inbox/20261231-req0375-ops-authoring`；说明：当前主仓 `main` 尚无 REQ-0375） |
| 评审日期 | 2026-12-31（Asia/Shanghai） |
| 评审方式 | 独立只读对抗性评审：核验 Spec 套件内部一致性、架构/治理对齐、原控制面工具合同以及现有分支实现代码；未修改运行代码，未运行容器或浏览器；本地校验仅运行 `scripts/gates/authoring-rules.mjs` 与 `scripts/gates/export-ops-authors.mjs`（工作树未安装独立 `webui/node_modules`，`ia-inventory.mjs` 缺 `typescript` 依赖未跑全套 `lint:spec-suite`） |
| 独立裁决 | **NO-GO（不通过，退回定点修订，暂缓推进 UAT）**：存在 **5 项 P0 阻断缺陷**（合同级语义分裂/自相矛盾＋Spec v0.4 与当前分支代码硬错位）与 **4 项 P1 重要风险与治理缺口** |

## 1. 裁决摘要与前提事实

本分支台账现值已登记为 `S4.1`（先按 Spec v0.3 落地代码 `dbf6c8e01`，随后经 Codex 自审与 Kimi 三轮复审形成 Spec v0.4 `8f11922ab`，其中 Kimi 第三轮原判为定点退回、未做第四轮闭环）。

因此本次对抗性评审同时回答两个问题：

1. **是否可作为冻结开发合同直接落地**：**不可**。Spec v0.4 自身仍存在字段语义未冻结（`base_version`）、原写工具无服务端 CAS 承载能力、`legacy` profile `next_step.tool` 自相矛盾、`C1.5` 校验未明确豁免已认领中断恢复、以及 `compatible_range` 与当前 `0.45.1` 版本自锁等合同级缺口。
2. **是否可直接推进当前 `S4.1` 分支进入 Docker UAT**：**不可**。现有分支代码与 Spec v0.4 存在多项已实证错位，直接开跑 UAT 将在 `SC-01 / SC-04 / SC-10 / SC-11 / SC-12 / SC-13` 必败，须先完成 Spec v0.5 定点修订、同步修复代码并补齐自动化回归，再恢复构建与 Day-0 / 正式 UAT。

---

## 2. P0 阻断缺陷（清零前不得冻结推进）

### P0-1：`base_version` 语义双轨分裂，导致「历史恢复预览零起草」与「Role B 无需搬运材料」链路全断

- **命中合同与用例**：[Spec 准备请求和结果](../specs/lucy-20261231-ops-authoring-spec.md#L113)、[Spec 历史恢复预览](../specs/lucy-20261231-ops-authoring-spec.md#L204)、[Spec 无需搬运材料](../specs/lucy-20261231-ops-authoring-spec.md#L55)、`SC-01`、`SC-04`
- **合同缺口**：Spec 仅规定 `base_version` 为字符串，未冻结它究竟是**不透明版本标识/哈希**（如 `versionId` / `latest_version_id` / `overlayHash` / `expected`），还是**原件完整 YAML / Markdown 正文**。
- **代码实证与攻击路径**：
  1. 协议与调用侧把 `base_version` 当作版本标识：[authoring-prepare.ts](../../webui/server/ops/authoring-prepare.ts#L570) 将 `base_version` 声明为「已有对象的基准版本标识」，并把服务端读回的原文放入 `materials.original`（[authoring-prepare.ts](../../webui/server/ops/authoring-prepare.ts#L2052)）；[authoring-preview.ts](../../webui/server/ops/authoring-preview.ts#L551-L554) 也在直接预览中把 `payload.versionId` 或 `overlayHash` 写入 `base_version`（且 Wiki restore 在 [authoring-preview.ts](../../webui/server/ops/authoring-preview.ts#L646-L651) 读取的是 `payload.expected` / `current_file_version`，未读取 `payload.version_id`）。
  2. 执行引擎把 `base_version` 当作源码正文解析：[authoring-engine.ts](../../webui/server/ops/authoring-engine.ts#L2067-L2079) 的 `baseIsUsable`、[handleSemanticTarget](../../webui/server/ops/authoring-engine.ts#L2658-L2676) 与 [handleWikiTarget](../../webui/server/ops/authoring-engine.ts#L3303-L3322) 直接对 `base_version` 执行 `safeParseYaml` / `splitMarkdown`；同时 [readMaterials](../../webui/server/ops/authoring-engine.ts#L681-L715) **未读取 `materials.original`**。
  3. **直接后果**：
     - 语义 `action="restore"` 直接预览到达 [authoring-engine.ts](../../webui/server/ops/authoring-engine.ts#L2549-L2561) 时，因 `candidate=undefined` 且 `base.provided && base.text` 为真，落入**生成分支**（`compileSemanticPayload`），报 `MISSING_FIELD`（缺少物理列，转 `needs_input`），随后 `safeParseYaml("v1")` 失败再报 `ORIGINAL_UNVERIFIED`——直接违背「零起草、零模板回填」。
     - Role B 预置服务端可读定义、用户不搬运材料发起配置（`SC-01` / `SC-04`）时，读回的 `manifest_yaml` / `overlay_yaml` / `markdown` 进入 `materials.original` 后被引擎静默忽略。
- **最小修订要求**：
  - 在 Spec 明确分离「版本标识 `base_version`（opaque versionId / hash）」与「原件/历史内容载荷（服务端只读补全的内部 `origin:"read"` 结构）」，冻结 restore 直接预览如何由适配器把目标历史字节与当前基线传入校验分支，并强制跳过生成逻辑。
  - 同步改造 `authoring-preview.ts`（Wiki restore 正确绑定 `version_id` 与历史内容；语义 restore 透传恢复快照）与 `authoring-engine.ts`（消费 `materials.original`、区分版本标识与源码正文、restore 严格只做范围与差异校验）。

### P0-2：提交期 v2 核验误伤「已认领中断恢复（`C4.1`）」＋运行期制品防篡改失效＋`compatible_range` 与当前版本自锁

- **命中合同与用例**：[Spec 计划一致性与 v2 绑定](../specs/lucy-20261231-ops-authoring-spec.md#L206)、[Spec 作者制品与构建隔离](../specs/lucy-20261231-ops-authoring-spec.md#L215)、[UAT-375-04](../qa/uat/suites/req0375-ops-authoring/cases.md#L12)、[UAT-375-11/12](../qa/uat/suites/req0375-ops-authoring/cases.md#L26-L27)
- **三处实证缺陷**：
  1. **已受理中断恢复被 `C1.5` 截断**：[ops-batch.ts](../../webui/server/ops/ops-batch.ts#L1002-L1025) 仅在 `isSucceededOperation(database, opRec)` 为真时跳过 `verifyAuthoringPlanBinding`，而该校验位于 `C4`（[ops-batch.ts](../../webui/server/ops/ops-batch.ts#L1071-L1119)）之前。若操作已在认领后崩溃（`pending` 且 `unfinished.length > 0`，或 `recovery_required` / `pending_activation`），重启期间发生规则换版或制品损坏，客户端携原 `idempotency_key` 续办将被 `C1.5` 拒绝为 `ops_plan_authoring_mismatch`（`next_action:"re_preview"`），阻止进入 `C4.1 recoverPending` 收敛并诱发重复写入风险。
  2. **运行期不重启篡改制品拦不住既有 v2 新提交**：[authoring-engine.ts](../../webui/server/ops/authoring-engine.ts#L21) 与 [L282-L306](../../webui/server/ops/authoring-engine.ts#L282-L306) 仅在模块加载时缓存清单摘要与修订；[verifyAuthoringPlanBinding](../../webui/server/ops/authoring-preview.ts#L1239-L1258) 与 [authoring-prepare.ts](../../webui/server/ops/authoring-prepare.ts#L1928) 从未调用 `assertAuthorManifest()`，仅读模块缓存常量。进程不重启时令制品损坏或缺失，既有 v2 计划的新提交仍会通过核验，直接违背 `UAT-375-12`「运行期制品故障」。
  3. **`compatible_range` 未真实校验且存在版本自锁**：[authoring-artifact.ts](../../webui/server/ops/authoring-artifact.ts#L16-L17) 只校验 `body.compatible_range !== ">=0.46.1 <0.47.0"` 字符串字面量，从未与当前运行产品版本（`Dockerfile` / `VERSION` 现值 `0.45.1`）做 semver 区间判断。若按 Spec 真正执行兼容区间校验，当前 `0.45.1` 分支上所有准备与预览请求将立即全量报 `ops_authoring_unavailable`。
- **最小修订要求**：
  - 在 Spec 明确 `C1.5` 仅拦截未进入已受理状态的新认领；任何已有 `opRec` 处于 `succeeded / pending(已认领) / recovery_required / pending_activation` 一律优先进入 `C4` 幂等与恢复收敛。
  - 在 Spec 与代码中明确每次 `prepare`、直接预览与 v2 新提交前均须重新校验制品文件与摘要（或由统一同步/异步权威读入口实时校验）。
  - 在 Spec 明确 `compatible_range` 的运行期求值合同，以及未开线 Preview 分支（如 `0.45.1`）与正式 `0.46.1` 候选如何对齐版本校验（禁止用字面量比对绕过校验）。

### P0-3：无读权防覆盖缺乏原写工具 CAS 承载，且 `review` 强校验封死角色 B 零搬运审查

- **命中合同与用例**：[Spec 授权矩阵](../specs/lucy-20261231-ops-authoring-spec.md#L157)、[Spec 协议补充冻结](../specs/lucy-20261231-ops-authoring-spec.md#L229)、`SC-04`、第一性原理「主路径可用性优先」
- **三处实证缺陷**：
  1. **原写工具无服务侧 `base_version` CAS 参数**：[Spec L157](../specs/lucy-20261231-ops-authoring-spec.md#L157) 要求「标准模板没有单表读取权时可用授权提供的原件比对，原写工具必须在服务侧核实版本与内容一致且不得向调用方泄露未授权内容」。但 [ops-tools.ts](../../webui/server/ops/ops-tools.ts#L193-L217) 与 [ops-source-batch.ts](../../webui/server/ops/ops-source-batch.ts#L112-L122) 的 `gov_source_semantic_apply` 严格限制 `additionalProperties: false`，仅接受 `{ connectionId, schema, table, yaml?, action?, versionId?, sourceFileName? }`，**无任何调用侧 `base_version` / `expected_hash` 字段**，其 `beforeFiles` 仅核对预览→提交窗口内的外部修改。
  2. **Role A 无读权对已有同名表发 `intent:"create"` 未转存量核对**：[authoring-prepare.ts](../../webui/server/ops/authoring-prepare.ts#L2025-L2032) 在 `readAuthorized === false` 时不检查目标是否已存在，直接返回 `ready` 与 `next_step: preview`，未履行「已存在同名对象时转入存量核对，未经确认不得以新增覆盖」。Spec 须明确区分「无写权无读权（严禁泄露存在性）」与「有写权无读权（是否允许告知同名已存在并要求原件/版本核对，同时严禁披露旧值）」。
  3. **Role B（有读权）无搬运「只做审查」被过度拦截**：[authoring-prepare.ts](../../webui/server/ops/authoring-prepare.ts#L1463-L1467) 对 `intent === "review"` 同时强制要求 `candidate !== undefined`、`baseVersion !== undefined` 且 `originalVerified === true`，导致：
     - Role B 对服务端已有可读原件仅发起 `review`（不手搬正文进 `candidate`）被强判 `ORIGINAL_UNVERIFIED`；
     - Role A 仅审查自己提供的新增 `candidate` 同样被强判 `ORIGINAL_UNVERIFIED`。
- **最小修订要求**：
  - 在 Spec 中正面裁决 Role A 维护同名对象的服务侧核验机制：要么在原语义写工具上以向后兼容的可选字段补充 CAS（并评估旧客户端兼容），要么如实收窄 L157 措辞，明确该比对发生在 `gov_config_prepare` 侧（服务端仅比对哈希、绝不披露旧值）且原预览只提供既有窗口内 CAS。
  - 在 Spec 与 `authoring-prepare.ts` 精确区分三类 `review`：① 复核服务端可读原件（`originalVerified === true` 时不要求客户端搬运 `candidate` / `base_version`）；② 复核新候选（`candidate` 存在且无既有对象冲突）；③ 复核存量差异（无读权且缺少可信原件/版本时才判 `ORIGINAL_UNVERIFIED`）。

### P0-4：`legacy` Profile 下 `next_step.tool` 硬编码 canonical 名，违反 `ADJ-005` 与 `SC-10`

- **命中合同与用例**：[Spec 准备请求和结果](../specs/lucy-20261231-ops-authoring-spec.md#L117)、[Spec 注册与双 profile](../specs/lucy-20261231-ops-authoring-spec.md#L97)、[UAT-375-10](../qa/uat/suites/req0375-ops-authoring/cases.md#L18)、头表架构对齐 `ADJ-005`
- **冲突与实证**：
  - [Spec L117](../specs/lucy-20261231-ops-authoring-spec.md#L117) 同时写「`table_scope→gov_connection_tables_apply`、`semantic→gov_source_semantic_apply`」与「只给出当前可见的后续动作」——在 `X-MCP-Tool-Profile: legacy` 会话下自相矛盾，因为 `legacy` 的 `tools/list` 暴露的是 `lucy_ops_connection_tables` 与 `lucy_ops_source_import`，不含对应 `gov_*` 名称。
  - [authoring-prepare.ts](../../webui/server/ops/authoring-prepare.ts#L85-L90) 与 [mcp-proxy.ts](../../webui/server/proxy/mcp-proxy.ts#L12223-L12245) 未将当前会话 `profile` 传入准备处理器，也未在代理输出层通过 `formatToolNameForSession` 投影 `next_step.tool`。
- **最小修订要求**：在 Spec L117 显式冻结 `next_step.tool` 按当前会话 `profile` 同源投影（`canonical` 给 `gov_*`，`legacy` 给 `lucy_ops_*` 对应旧名），并在代理或准备入口落盘实现与双 profile 单测。

### P0-5：取消信号（`AbortSignal`）与 `authoring_runs` 冻结审计列在主链路断链

- **命中合同与用例**：[Spec 成本和隔离](../specs/lucy-20261231-ops-authoring-spec.md#L209)、[Spec 核心流程](../specs/lucy-20261231-ops-authoring-spec.md#L189)、[Spec 协议补充冻结](../specs/lucy-20261231-ops-authoring-spec.md#L229)、`SC-11`、`SC-13`、`SC-14`
- **两处实证断链**：
  1. **外部取消无法触发 worker 终止**：[mcp-proxy.ts](../../webui/server/proxy/mcp-proxy.ts#L12223) 的 `invokeControlPlaneTool`、拆分运行时 [control-tool-channel.ts](../../webui/server/runtime/control-tool-channel.ts#L106-L119) 的 `dispatch`、以及 [ops-batch.ts](../../webui/server/ops/ops-batch.ts#L496-L508) 的 `runDirectAuthoringPreview` 均未透传 `AbortSignal`。客户端断连或发送屏障撤权取消时，无法实时中断排队或执行中的 worker。
  2. **冻结审计列大面积落 `NULL`**：Spec L119 / L229 明确要求通过 `authoring_runs` 核对 `instance_id`、`policy_generation`、`intent`、`target_kind`、`failure_category`；但：
     - 直接预览路径（[ops-batch.ts](../../webui/server/ops/ops-batch.ts#L401-L417)、[L496-L508](../../webui/server/ops/ops-batch.ts#L496-L508)）未传入 `instance`、`policyGeneration`、`intent`、`target_kind`、`failure_category`；
     - 准备路径（[authoring-prepare.ts](../../webui/server/ops/authoring-prepare.ts#L1793-L1806)）未传入 `intent`、`target_kind`、`failure_category`。
- **最小修订要求**：将 `AbortSignal` 从 HTTP 请求/发送屏障贯穿 `control-tool-channel` → `invokeOpsTool` → `authoring-prepare` / `ops-batch` → `authoring-pool`；补齐准备与直接预览两条路径写入 `authoring_runs` 的全部冻结字段并补断言。

---

## 3. P1 重要风险与治理缺口

### P1-1：B1 离线等价门禁流于形式，且 `materials` 输入契约未冻结
- [Spec L215](../specs/lucy-20261231-ops-authoring-spec.md#L215) 要求「B1 出口须对固定正反例集逐项比对离线与内置产物/诊断/退出等级；差异须有版本解释并列入兼容矩阵，否则不得标记可交付」。
- 但 [scripts/gates/authoring-rules.mjs](../../scripts/gates/authoring-rules.mjs) 仅校验 `.cursor/skills/*/SKILL.md` 中的文本摘录与模板哈希，**未实际执行**离线 `review.py` / `lint-semantic-yaml.py` 与内置 TS 执行器的诊断对拍。
- 同时，[Spec L112](../specs/lucy-20261231-ops-authoring-spec.md#L112) 未冻结 `materials` 推荐/可识别结构，而 `authoring-engine.ts` 高度依赖特定键名与正则启发式，干净宿主在非示例盲测（`shop.sales.receipts`）中极易因 JSON 形态不匹配触发误判。

### P1-2：生产工具 Schema 泄露主考题答案（测试污染）
- [authoring-prepare.ts](../../webui/server/ops/authoring-prepare.ts#L429-L464) 的 `MATERIAL_EXAMPLES` 将 `shop.sales.orders` 的精确列名（`order_id`、`paid_cents`、`refund_cents`）、粒度（`一行一单`）、公式（`sum(paid_cents) / 100`、`sum(refund_cents) / sum(paid_cents)`）和零分母文案直接放进 `tools/list` 的 `inputSchema.examples`。
- 即使 v0.4 新增了 `receipts` 盲测，生产工具描述符仍应移除与验收考题重合的样例，改用领域中性的通用字段示例，避免污染 `SC-01` 自然语言首轮判定与膨胀 `tools/list` 上下文。

### P1-3：未配置连接晚于探查拦截＋拆分运行时只读准备误报写者错误码
- [authoring-prepare.ts](../../webui/server/ops/authoring-prepare.ts#L1904) 的初始逐目标授权未校验 `connection_id ∈ configuredConnectionIds`（延后到 [L2197](../../webui/server/ops/authoring-prepare.ts#L2197) 才过滤），对已授权但未在 `ktx.yaml` 配置的连接仍会先触发探查与 worker 执行，与 Spec「先于任何对象探查」有偏差。
- 拆分运行时下，[control-tool-channel.ts](../../webui/server/runtime/control-tool-channel.ts#L30-L41) 仅对 `probe === true` 返回 `control_plane_unavailable`；只读且无幂等键的 `gov_config_prepare` 在 IPC 传输失败时会误返 `ACCESS_CONTROL_WRITER_UNAVAILABLE` 并提示「用原幂等键重试」。同时 `cases.md` 尚未把拆分运行时列为显式必验子场景行。

### P1-4：镜像 `/app` 副本残留、基线落后、未来版本门禁与阶段诚实度
- [.dockerignore](../../.dockerignore) 未排除 `deploy/authoring/`，导致 [Dockerfile](../../Dockerfile#L168) 的 `COPY . .` 在 `/app/deploy/authoring/20261229.8/manifest.json` 留存副本（偏离 Spec L215「只 COPY 到镜像固定目录、不留 `/app` 副本」）。
- 套件冻结基线 `ebb37a749` 已落后于当前 `origin/main@20502561c`（含 `v0.45.1` 重切与交付回执）；目标版本 `v0.46.1` 在 `main`（`0.45.1`）上受 `REQ-0331` 未来版本合并门禁阻断，合入前需按规则同步基线与审批。
- 当前分支已升级合同至 v0.4 且存在上述 5 项 P0 错位，三台账仍维持 `S4.1｜分支代码已交付，UAT 待测` 会掩盖实际仍需代码返工的事实；此外 Spec 正文将 CLI 补丁号（`2.1.346`、`0.180.0`）写死在功能合同内，建议仅保留在 `fixtures.md` 与 `runs/` 跑次记录中，避免常规宿主升级引发合同漂移。

---

## 4. 最小收敛与放行条件

按以下顺序清零后，方可重新评估进入 Day-0 与正式 UAT：

1. **合同定点修订（Spec / Plan / Cases v0.5）**
   - [ ] 冻结 `base_version`（版本标识）vs 服务端原件/历史快照载体边界及 restore 只校验分支（P0-1）。
   - [ ] 明确 `C1.5` 豁免所有已有 `opRec` 的 `C4` 幂等/中断恢复收敛；冻结运行期每次请求复验制品及未开线 Preview 分支的 `compatible_range` 判定规则（P0-2）。
   - [ ] 明确 Role A 无读权同名防覆盖的服务侧核验承载（补可选 CAS 或收窄 L157）以及三类 `review` 的精确判定条件，保障 Role B 零搬运只审查（P0-3）。
   - [ ] 冻结 `next_step.tool` 按当前会话 `profile` 同源投影（P0-4）。
   - [ ] 在 Spec 补充 `materials` 推荐结构说明，在 `cases.md` 补入拆分运行时子场景，并将 CLI 具体补丁号收口到 `fixtures.md`（P1-1 / P1-3 / P1-4）。
2. **代码与门禁同步修复（`feat/req0375-ops-authoring`）**
   - [ ] 修复 P0-1 ~ P0-5 全部代码缺陷并补对应单测（含 restore 零起草、`C4.1` 换版/损坏制品收敛、运行期不重启删改制品拒新 v2 提交、Role B 无搬运 review、双 profile `next_step.tool`、`AbortSignal` 全链路透传、`authoring_runs` 全列非空校验）。
   - [ ] 清理 `MATERIAL_EXAMPLES` 考题泄露；前置 `configuredConnectionIds` 校验；修正拆分运行时 `gov_config_prepare` IPC 不可用码；`.dockerignore` 排除 `/app` 侧 `deploy/authoring/` 副本。
   - [ ] 补齐离线 Python（`review.py` / `lint-semantic-yaml.py`）vs 内置 TS 执行器的共享正反例等价对拍脚本与兼容矩阵（B1 出口）。
   - [ ] 在安装完整依赖的环境跑通全套 `npm run lint:spec-suite`、`npm --prefix webui run typecheck` 与回归单测。
3. **恢复构建与验收**
   - [ ] 完成上述清零并经复核通过后，再构建无源码挂载候选镜像，按先 Day-0、后 `SC-01～SC-14` 双宿主＋最小纯 MCP＋`UAT-MIP` 顺序推进验收。

## 5. 边界声明

本记录为 `REQ-0375` 的独立只读对抗性评审意见，不直接改写 Spec / Plan / 常青需求池 / `e2e-ledger` / 测试台 `INDEX.md` 的现行阶段与状态，不授予或变更开发、UAT、合并主干、开线或发布授权。阶段与台账同步由流程维护者在修订方案确认后同批办理。
