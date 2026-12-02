# REQ-0147（普通查数不走全域元数据工具）v0.1 独立交叉评审报告

**退回修订**

| 元数据 | 内容 |
|---|---|
| 评审对象 | REQ-0147 草案套件 v0.1（Spec / Plan / UAT `suite.md` / Backlog） |
| 评审日期 | 2026-12-01 |
| 评审角色 | 独立交叉评审（非实现者、非终稿确权人） |
| 评审基线 | `docs/specs/lucy-20261201-ordinary-query-metadata-path-spec.md` v0.1（S1）、现行 `webui/server/proxy/{acl,mcp-proxy,unscoped-metadata-denial,question-experience,audit-privacy,field-exposure-discovery}.ts`、REQ-0142 v1.3（S5）、P1-88 v1.1（S5） |
| 仓库写入范围 | 仅落盘本评审报告；未修改运行代码、配置、测试断言、Spec/Plan/UAT/索引及历史 PASS 跑次 |

---

## 1. 缺陷与缺口总表

| ID | 严重度 | 位置 | 问题 | 建议处置 | 是否已写入仓库 |
|---|---|---|---|---|---|
| F-01 | 阻塞 | Spec SC-05；UAT `suite.md` OQM-02 | **验收打不了假**：OQM-02 由脚本客户端硬编码在 `entity_details` 被拒后调用 `lucy_read_source`，再断言 `access_log` 中间无 `discover_data`。脚本写死下一跳时，即使拒绝正文仍诱导调用 `discover_data`，该用例也必然通过 | 改为断言拒绝响应的结构化 `data.nextTools` 与正文文本顺序（不含四个隐藏工具、不含来源/连接清单），并要求脚本**从响应 `data.nextTools` 动态解析下一跳**执行，禁止硬编码跳过正文/结构化字段检验（见 §1.1 替换句） | 否 |
| F-02 | 阻塞 | UAT `suite.md` OQM-04、`判定` | **验收打不了假**：OQM-04 仅断言 `access_log` 无四个隐藏工具。若脚本自己不调用它们，即使四工具仍在 `tools/list` 中，OQM-04 依然变绿；且 `suite.md`「判定」未显式声明「OQM-01 失败则整套不得 PASS」 | 在 OQM-04 补入前置断言「当次会话 `tools/list` 不含四工具」，并在 `suite.md`「判定」显式加写「OQM-01 失败则整套不得 PASS」（见 §1.1 替换句） | 否 |
| F-03 | 阻塞 | Spec D4、伪代码 `denialText` | **越界误伤已通过全库清单的身份**：`denialText` 对 `tool in {discover_data, dictionary_search} and reason is tool_forbidden or tool_not_allowed` 生效，**未限定 `!hasFullInventoryAccess`**。全覆盖身份若角色仅未勾选 `discover_data`，会收到「不要调用 `entity_details`、`sl_validate`… 当前身份下这些工具不会成功」，对其合法可见的 `entity_details` 构成事实性误导，也超出「只约束未过全库清单身份」的边界 | 将 D4 与伪代码分支收窄为仅当 `!hasFullInventoryAccess`（或对已过全库清单身份保持仅点名本次被拒工具 `discover_data`/`dictionary_search`），不得把 `entity_details`/`sl_validate` 一并写死为不可用（见 §1.1 替换句） | 否 |
| F-04 | 阻塞 | Plan 实施顺序第 3 步 | **取代范围过宽，易误伤 REQ-0142 §3.3 第 5 点**：Plan 第 3 步写「`buildDenialRepairPayload()`：模型可读正文改为 Spec 伪代码中的两句，去掉『可用连接』『可用来源』以及 source 名拼接」，未限定仅作用于 `isUnscopedMetadataDenial` 与未过门禁的 `discover_data`/`dictionary_search` 拒绝，实现时可能把仍有效的 `explicit_table_required:<table>`（「该资产需管理员逐表授权」＋附既有可用来源建议）一并删掉 | 在 Plan 第 3 步显式写明作用域守卫，保持 `explicit_table_required:<table>` 等其他拒绝分支的既有文案不变（见 §1.1 替换句） | 否 |
| F-05 | 阻塞 | Spec「范围」、D3、伪代码 `authorize`；现行 `mcp-proxy.ts:6043-6049`、`acl.ts:3824-3829`、`acl.ts:3912-3916` | **现行代码缺口未闭环**：(1) `mcp-proxy.ts:6043` 的 `DENIAL_REPAIR_TOOLS` **不含 `sl_validate`**，直调 `sl_validate` 被拒时 `denial` 为 `null`，完全不会输出 SC-02 要求的四工具文案与 `nextTools`；(2) `acl.ts:3824` 的 `admitToolsCallEntry`（字段暴露检查）与 `acl.ts:3912` 的 `tool_forbidden` 先于 `hasFullInventoryAccess` 执行，未过全库清单身份直调 `entity_details`/`sl_validate` 可能先返回 `field_exposure_unavailable` 或 `tool_forbidden` 而非 `unscoped_metadata_requires_full_inventory` | Spec「范围」与 Plan 第 2、3 步补入：(1) 将 `sl_validate` 加入 `DENIAL_REPAIR_TOOLS`（或对 `isUnscopedMetadataDenial(errorMsg)` 统一走 `buildDenialRepairPayload`）；(2) 明确 `HIDDEN` 四工具在未过 `hasFullInventoryAccess` 时，于 `admitToolsCallEntry` 与表名解析之前、且按明确优先级返回 `unscoped_metadata_requires_full_inventory`（见 §1.1 替换句） | 否 |
| F-06 | 高 | Plan 实施顺序第 1 步；UAT `suite.md` OQM-01 | **SC-01 三类未过门禁覆盖不全**：SC-01 要求覆盖「表范围、行权限、字段暴露」三种使 `hasFullInventoryAccess` 为假的身份，但 Plan 第 1 步与 OQM-01 仅列了「表范围不全的管理员角色名」，缺行权限与字段暴露用例，容易只测一种就放行 | Plan 第 1 步与 OQM-01 补齐行权限受限（`rows` 非无限制）与字段暴露非 OPEN/有裁剪两类用例（单测必做＋UAT 至少覆盖其一并交叉注明） | 否 |
| F-07 | 高 | UAT `suite.md` OQM-03 | **SC-03 验收漏验 `entity_details`**：SC-03 要求全覆盖身份在 `tools/list` 看到 `discover_data` **以及**按现有数据面规则可见的 `entity_details` 且直调不被新拒绝码拦住；但 OQM-03 只写 `discover_data`。若误藏了全覆盖身份的 `entity_details`，OQM-03 仍能通过 | OQM-03 补齐断言：全覆盖身份同时在 `tools/list` 看到 `discover_data` 与（在角色数据面允许时的）`entity_details`，且两者直调均不被 `unscoped_metadata_requires_full_inventory` 拦住 | 否 |
| F-08 | 高 | Spec D5、SC-07；现行 `mcp-proxy.ts:6123` | **零来源臂仍会拼接「可用连接」**：现行 `buildDenialRepairPayload`（`mcp-proxy.ts:6123`）在 `if (allow.sources.length > 0)` 之前执行 `if (allow.connections.length > 0) parts.push("可用连接：...")`。当身份有授权连接但零已授权来源时，B15 臂仍把「可用连接」写入正文，违反 D4 | D5 与 SC-07 明确写清：零来源臂走 B15 事实性错误，正文同时不得出现「可用连接」「可用来源」「请查询下方可用来源」及连接名/source 名，实现时移除 `mcp-proxy.ts:6123` 在该分支的拼接 | 否 |
| F-09 | 高 | Spec D6、SC-06；现行 `mcp-proxy.ts:2657,2913-2923`、`data-qa-instructions.md` | **「使用同一句」与中英双轨实现冲突**：`staticCoreRuleLines` 是英文，`data-qa-instructions.md` 是中文；运行时 `initialize` 默认注入 `staticCoreRuleLines`，仅在目录与 Skill 均空或构建异常时才回退读取 `data-qa-instructions.md`。要求字面「同一句」不可实施，且未定义两份漂移时以谁为准 | 将 D6/SC-06 改为「同一语义命题、中英双轨同步更新」，明确以 `staticCoreRuleLines` 为 `initialize` 主注入源、`data-qa-instructions.md` 为回退源与中文事实源，单测同时断言两处文本 | 否 |
| F-10 | 高 | Spec SC-02 vs D4 | **SC-02 漏禁连接名，且子串校验可被夹带绕过**：D4 禁止正文写「可用连接」「可用来源」以及连接名和 source 名，但 SC-02 只禁了「可用连接」「可用来源」和具体 source 名，漏掉**具体连接名**；且只锁子串允许实现者另加一句把连接/来源名写回正文 | 在 SC-02 补入「正文不含具体连接名与具体 source 名」，并要求结构化 `data.connections`/`data.sources` 中的任意一项均不得作为子串出现在正文文本中 | 否 |
| F-11 | 高 | Spec SC-03；UAT `suite.md` OQM-03 | **SC-03 自身缺少防放宽判定的失败条件，BLOCKED 记账权责不全**：放宽 `hasFullInventoryAccess` 的禁止只写在 `suite.md`「判定」，未写入 Spec SC-03；且未写清 `BLOCKED` 由谁记录、以及 `INDEX.md` 不得将 `BLOCKED` 记作 `PASS` | 在 SC-03 明确加入「放宽 `hasFullInventoryAccess` 六条中任一条即判定失败」；在 `suite.md` OQM-03 明确「由 UAT 执行人在跑次报告与 `INDEX.md` 如实记 `BLOCKED` 并列出未满足的具体条款号，不得记 `PASS`」 | 否 |
| F-12 | 高 | Spec「取代关系」；Plan 实施顺序第 3 步；`mcp-proxy-acl.test.ts:242` | **旧断言修改时序表述存在张力**：Spec 称「收口前，上述旧句仍然有效」，Plan 第 3 步却要求在实现阶段（S3/S4，尚未 S5 收口）改掉现行「可用来源出现恰好一次」测试断言 | 明确分层表述：「未获 S2 终稿确权与 S3 开发授权前，禁止修改运行代码与测试；获开发授权后在 REQ-0147 实现分支更新单测断言，原 P1-88/REQ-0142 已 PASS 历史跑次不改写，新合同自 REQ-0147 S5 收口起替代旧句」 | 否 |
| F-13 | 中 | Spec 背景、SC-01；现行 `acl.ts:2809-2846`、`rolePermissionDraft.ts:28,55`、`roles.ts:376` | **`sl_validate` 现状与增量断言未区分**：`sl_validate` 在只读/业务问答预设中默认未勾选，但在建模配置等勾选了 `sl_validate` 的角色上，现行 `allowedToolNames` 并未因未过全库清单而隐藏它；而 `discover_data`/`dictionary_search` 已由 REQ-0142 隐藏。草案未区隔「保持隐藏」与「本条新增隐藏」 | 在 Spec 背景与 Plan 第 1 步写清：`discover_data`/`dictionary_search` 属 REQ-0142 回归保持；`entity_details` 与（角色已勾选的）`sl_validate` 属本条新增隐藏，单测须覆盖「角色显式授予 `sl_validate` 但未过全库清单」的用例 | 否 |
| F-14 | 中 | Spec「受影响画像」P1、`非目标`、D6 | **能力边界与全覆盖身份指引张力未说明**：(1) `lucy_read_source` 提供语义层列/粒度/度量（受字段暴露裁剪），但不提供未入语义层的物理实体画像，P1 问数面未说明此收敛边界；(2) D6 全局删例外但非目标保留全覆盖身份可见四工具，未区分「事实查数」与「全覆盖身份的元数据/建模治理」 | 在 P1 问数面补注「未过全库清单身份本就不应读取跨表/物理实体画像，事实查数所需列/粒度/度量由 `lucy_read_source` 完整承接」；在 D6/SC-06 明确仅删除「事实查数场景」的调用例外，不禁止全覆盖身份在元数据治理/建模校验场景调用 | 否 |
| F-15 | 中 | Spec D3、SC-02；现行 `mcp-proxy.ts:6272`、`audit-privacy.ts:187` | **提前拒绝的审计上下文未显式落合同**：经查现行 `mcp-proxy.ts:2978,6272`，`argsSummary` 在 ACL 之前由 `summarizeArgsForAudit` 提取，提前拒绝仍会保留被点名的表入参，不会导致运维失明（P3 ↑ 成立），但草案未把「审计行保留 `argsSummary` 入参摘要」写进合同 | 在 SC-02 补一句「审计行记录 `outcome=denied`、执行状态未执行，并按现行脱敏规则在 `argsSummary` 保留调用参数摘要」 | 否 |
| F-16 | 低 | UAT 目录 `docs/qa/uat/suites/ordinary-query-metadata/` | 仅含 `suite.md`，缺 `cases.md` 与 `fixtures.md`。经核对邻近 S1 套件（`authorization-write-liveness`、`config-write-admission`、`webui-page-trend`）均在 S1 仅落 `suite.md`，不阻塞本轮 S1 草案 | 保持本轮不阻塞；进入 S3 开发实施前按 `CONVENTIONS.md` 补齐 `cases.md` 与 `fixtures.md` | 否 |

### 1.1 可逐字闭合缺口的建议替换句

- **F-01（替换 Spec SC-05 与 UAT OQM-02 对应句）**：
  > **SC-05**：同一身份忽略清单先直调 `entity_details` 被拒后，校验拒绝响应的 `data.nextTools` 不含 `HIDDEN` 四工具且首个读源工具为 `lucy_read_source`，正文不含「可用连接」「可用来源」及任何连接名/source 名；脚本**直接读取响应中的 `data.nextTools`（而非硬编码）**发起下一次工具调用并成功。`access_log` 顺序为拒绝的 `entity_details` 后接放行的 `lucy_read_source`，中间无 `discover_data`。
- **F-02（追加至 UAT `suite.md`「判定」与 OQM-04）**：
  > **判定补充**：OQM-01 未通过时，整套不得记 `PASS`；OQM-04 必须在同一会话先断言 `tools/list` 不含四个隐藏工具，再执行主路径并核对 `access_log`。
- **F-03（替换 Spec D4 首句与伪代码 `denialText` 守卫）**：
  > **D4 首句**：未通过 `hasFullInventoryAccess` 的身份触发全域元数据拒绝（`unscoped_metadata_requires_full_inventory`），或触发 `discover_data`／`dictionary_search` 的 `tool_forbidden`／`tool_not_allowed` 拒绝时，模型可读正文不得包含「可用连接」「可用来源」，也不得逐个写下任何连接名或 source 名。已通过 `hasFullInventoryAccess` 但角色未开放 `discover_data`／`dictionary_search` 的身份，拒绝正文仅点名本次被拒工具，不得宣称 `entity_details`／`sl_validate` 不可用。
- **F-04（替换 Plan 实施顺序第 3 步）**：
  > 3. `buildDenialRepairPayload()`（及 `DENIAL_REPAIR_TOOLS`）：将 `sl_validate` 纳入修复载荷触发集合（或对 `isUnscopedMetadataDenial(reason)` 统一触发）。**仅在** `isUnscopedMetadataDenial(reason)` 或（未过全库清单身份的）`discover_data`/`dictionary_search` `tool_forbidden`/`tool_not_allowed` 分支中，将模型可读正文改为 Spec 伪代码两句，移除「可用连接」「可用来源」及连接名/source 名拼接（含零来源 B15 臂）；结构化字段保留 `connections`、`sources`、`nextTools`。**不得改动** `explicit_table_required:<table>`（REQ-0142 §3.3 第 5 点）及其他权限拒绝分支的既有正文。获开发授权后在实现分支更新 `mcp-proxy-acl.test.ts` 的「可用来源出现恰好一次」断言。对应 SC-02、SC-07。
- **F-05（追加至 Spec D3）**：
  > **D3 补充**：上述四个工具在未通过 `hasFullInventoryAccess` 时，于字段暴露入场门禁（`admitToolsCallEntry`）与表名解析放行之前统一返回 `unscoped_metadata_requires_full_inventory`（优先级高于因表名/列校验触发的数据面错误；角色工具白名单与全库清单门禁的判定顺序在实现与单测中固定并覆盖四工具，且 `sl_validate` 与其余三工具共用同一拒绝修复载荷）。
- **F-08（替换 Spec D5 与 SC-07）**：
  > **D5**：零已授权来源时仍走现有 B15 事实性错误，正文不得出现「可用连接」「可用来源」「请查询下方可用来源」，也不得拼接任何连接名或 source 名（即使该身份存在已授权连接）。
- **F-09（替换 Spec D6 末句）**：
  > **D6 末句**：`webui/server/proxy/mcp-proxy.ts` 的 `staticCoreRuleLines`（英文，`initialize` 主注入源）与 `webui/config/data-qa-instructions.md`（中文，回退与文档事实源）表达同一语义命题并同步更新；单测同时校验两处不含被删例外。仅约束事实查数路径，不禁止已通过全库清单身份在元数据治理或语义校验场景调用这四个工具。
- **F-10（替换 Spec SC-02 正文禁止句）**：
  > **SC-02 正文禁止句**：正文不含「可用连接」「可用来源」，且结构化 `data.connections` 与 `data.sources` 中的任意连接名、source 名均不得作为子串出现在正文中。
- **F-11（追加至 Spec SC-03）**：
  > **SC-03 补充**：不得以放宽 `hasFullInventoryAccess` 六条中任一条的方式使本条通过，否则直接判失败；UAT 无法在 lean demo 构造六条全真时，由执行人在跑次报告与 `INDEX.md` 记 `BLOCKED` 并注明未满足条款号，不得记 `PASS`。

---

## 2. 决议（D1–D7）与验收出口（SC-01–SC-08）逐项裁定

### 2.1 决议 D1–D7

| 编号 | 裁定 | 理由 |
|---|---|---|
| D1 | **确认** | 严格复用 REQ-0142 `hasFullInventoryAccess` 与 `unscoped_metadata_requires_full_inventory`，不新增判定函数与拒绝码，边界清晰 |
| D2 | **确认** | 未过全库清单身份在 `allowedToolNames()` 与 `initialize` 可见工具中统一隐藏四工具；角色名、已点表名、空 `columns` 均不例外 |
| D3 | **需改** | 缺少与 `admitToolsCallEntry`、`tool_forbidden` 的执行顺序约定，且未把 `sl_validate` 纳入 `DENIAL_REPAIR_TOOLS`（见 F-05） |
| D4 | **需改** | 后半句「角色未开放 `discover_data`/`dictionary_search`」未限定 `!hasFullInventoryAccess`，会误伤全覆盖身份（见 F-03） |
| D5 | **需改** | 现行 `mcp-proxy.ts:6123` 在零来源但有连接时仍会拼接「可用连接」，须明确一并移除（见 F-08） |
| D6 | **需改** | 「使用同一句」与中英双轨现实冲突，且未明确全覆盖身份在非事实治理场景的边界（见 F-09、F-14） |
| D7 | **需改** | 须明确脚本化客户端不得硬编码下一跳来绕过正文/结构化 `nextTools` 检验（见 F-01） |

### 2.2 验收出口 SC-01–SC-08

| 编号 | 裁定 | 理由 |
|---|---|---|
| SC-01 | **需改** | 须在配套 Plan/UAT 中落齐表范围、行权限、字段暴露三类未过门禁用例，并区分新增隐藏（`entity_details`/`sl_validate`）与回归隐藏（见 F-06、F-13） |
| SC-02 | **需改** | 漏禁「具体连接名」，未明确 `sl_validate` 同走修复载荷及多种表入参形态，建议补入 `argsSummary` 审计断言（见 F-05、F-10、F-15） |
| SC-03 | **需改** | 自身缺「放宽 `hasFullInventoryAccess` 即失败」的失败条件，且 UAT OQM-03 漏验 `entity_details`（见 F-07、F-11） |
| SC-04 | **确认** | 验证未过全库清单身份在已授权 source 上走通 `lucy_catalog → lucy_read_source → lucy_query` 且返回事实行，配合 SC-01 联动有效 |
| SC-05 | **需改** | 现写法允许硬编码脚本假绿，须改为校验响应正文与 `data.nextTools` 并动态驱动下一跳（见 F-01） |
| SC-06 | **需改** | 需对齐中英双轨事实源表述，避免字面冲突（见 F-09） |
| SC-07 | **需改** | 需补禁「可用连接」与具体连接名，覆盖 `mcp-proxy.ts:6123`（见 F-08） |
| SC-08 | **确认** | 有效验证拒绝后同身份 `lucy_query` 仍返回事实行、门禁未锁死主路径 |

---

## 3. 分项证伪核查（A–E）

### A. 与已收口合同的取代范围

- **A1：不通过**
  - 证据：Spec「取代关系」本身范围准确，但配合 D4 后半句（对 `discover_data`/`dictionary_search` 的 `tool_forbidden` 不区分是否通过全库清单）与 Plan 第 3 步（无作用域守卫地重写 `buildDenialRepairPayload` 正文），在落地层面超出了「仅取代 REQ-0142 对未过门禁身份的 `entity_details`/`sl_validate` 可见性与直调，以及 P1-88 正文可用来源出现恰好一次」的范围。
- **A2：不通过**
  - 证据：REQ-0142 §3.3 第 5 点（`docs/specs/lucy-20261201-unhardcode-sensitive-tables-and-unscoped-meta-gate-spec.md`）明确规定 `explicit_table_required:<table>` 面向用户的文案附既有可用来源建议。Spec 伪代码 `denialText` 首行有 `if not isUnscopedMetadataDenial(reason) and not (...) return existingDenialText(reason)` 守卫，但 **Plan 第 3 步**（`docs/plans/lucy-20261201-ordinary-query-metadata-path-plan.md:33`）措辞过宽，未写此守卫，容易在实现时误删 `mcp-proxy.ts:6155-6159` 中 `explicit_table_required` 分支的「可用来源」。
- **A3：不通过**
  - 证据：Spec D4 与伪代码 `denialText` 对 `tool in {discover_data, dictionary_search} and reason is tool_forbidden or tool_not_allowed` 直接输出「不要调用 `entity_details`、`sl_validate`、`discover_data`、`dictionary_search`。当前身份下这些工具不会成功」，未检查 `!hasFullInventoryAccess`。这会打到**已通过全库清单、仅角色未勾选这两个工具的身份**，越出「只约束未过全库清单身份」的边界。
- **A4：不通过**
  - 证据：Spec「取代关系」与「授权边界」写明「收口前，上述旧句仍然有效。本草案不授权提前改运行代码」，Plan「开工前置」亦写明须先完成终稿确权并另发开发授权，**没有**把现在就改运行时代码写成允许。但 Plan 第 3 步要求在实现期（S3/S4，尚未 S5 收口）改掉 `webui/server/__tests__/mcp-proxy-acl.test.ts:242`（`expect(text.split("可用来源：").length - 1).toBe(1)`），与「收口前旧句仍有效」在 S3/S4 实现窗口存在表述冲突，需明示「获开发授权后在实现分支改单测、S5 收口正式生效」。
- **A5：通过**
  - 证据：已核对 REQ-0142（`lucy-20261201-unhardcode-sensitive-tables-and-unscoped-meta-gate-spec.md` §0，阶段 S5、v1.3、PASS 跑次未改）与 P1-88（`lucy-20261125-mcp-client-compat-and-sensitive-meta-visibility-spec.md` 头部，阶段 S5、v1.1、PASS 跑次未改）。两份前向标注均未修改原 Spec 阶段/状态或已 PASS 跑次，且标注范围与本草案「取代关系」一节一致。

### B. 现行代码缺口是否被合同盖住

- **B1：不通过**
  - 证据：`webui/server/proxy/acl.ts:3923` 仅对 `policy.sensitiveMetadataTools`（`dictionary_search`、`discover_data`）在未过 `hasFullInventoryAccess` 时提前拒绝；而 `acl.ts:3965-3975` 对 `entity_details`/`sl_validate` 仅在 `requested.length === 0` 时返回 `UNSCOPED_METADATA_DENIAL`，当 `requested.length > 0`（含 `table` 字符串、`schema+name`、嵌套 `table`、`entities` 等由 `addEntityDetailRef` 在 `acl.ts:680-720` 解析出的表名）仍走数据面放行。草案虽然写了必须在解析表名放行之前拒绝，但漏掉了两处前置拦截：`acl.ts:3824-3829` 的 `admitToolsCallEntry`（字段暴露入场门禁）与 `acl.ts:3912-3916` 的 `tool_forbidden` 均先于 `hasFullInventoryAccess`；若不调整顺序，直调可能被其他错误码截胡。
- **B2：通过**
  - 证据：核查 `webui/server/proxy/mcp-proxy.ts:2578`（`resolveInstructionsVisibility`）、`mcp-proxy.ts:4925`（`localToolsListPayload`）、`mcp-proxy.ts:4987`（`writeToolsListResponse`），三处均统一调用 `allowedToolNames(identity)` 作为单一工具可见清单。因此修改 `allowedToolNames` 会同步生效于 `tools/list` 与 `initialize`，不存在只改一处导致 SC-01 假绿的结构性分叉。
- **B3：不通过**
  - 证据：核查 `webui/server/proxy/acl.ts:2809-2846`，`allowedToolNames()` 对 `DATA_PLANE_TOOL_SET`（含 `sl_validate`）仅检查 `wildcardTables || capabilityTools.has(tool)`，**并未**因未过 `hasFullInventoryAccess` 而隐藏 `sl_validate`。在 `webui/src/lib/rolePermissionDraft.ts:28,55` 中只读/业务问答预设默认不含 `sl_validate`，但 `webui/server/admin/roles.ts:376` 的建模配置类角色包含 `sl_validate`。因此 `sl_validate` 并非「今天本就对所有未过全库清单身份不可见」——如果用默认问答预设测试 SC-01 会出现空转，合同与 Plan 必须显式要求构造「角色授予了 `sl_validate` 但未过全库清单」的用例来证明新增隐藏生效。
- **B4：不通过**
  - 证据：`discover_data` 与 `dictionary_search` 的隐藏已由 REQ-0142 在 `acl.ts:2833` 完成。草案与 Plan 未在验收项中明确区隔「REQ-0142 回归断言」与「REQ-0147 新增断言」（即 `entity_details` 隐藏、已授权 `sl_validate` 隐藏、带表名直调提前拒绝、`sl_validate` 走修复载荷、正文去来源清单），导致读者难以判断哪些断言失败才真正证明本条未实现。
- **B5：不通过**
  - 证据：核查 `webui/server/proxy/mcp-proxy.ts:6111-6140` 与 `webui/server/proxy/question-experience.ts:1954-1960`：(1) 当前 `buildDenialRepairPayload` 确实先拼 `可用连接：`（line 6123）和 `可用来源：`（line 6125）再写请勿重试；(2) 零来源臂已走 `closure.factualError`（B15，无「可用来源」/「请查询下方可用来源」），**但 line 6123 在 `if (allow.sources.length > 0)` 之前，只要有已授权连接就会仍拼「可用连接：…」**，所以 D5 并非纯保持现状，必须改掉该拼接；(3) **`mcp-proxy.ts:6043-6049` 的 `DENIAL_REPAIR_TOOLS` 缺少 `sl_validate`**，导致 `sl_validate` 被拒时根本不进 `buildDenialRepairPayload`。
- **B6：通过**
  - 证据：核查 `webui/server/proxy/mcp-proxy.ts:2978,6272` 与 `webui/server/proxy/audit-privacy.ts:187`，`argsSummary` 在进入 ACL 裁决之前已由 `summarizeArgsForAudit(toolName, args)` 生成并传入 `recordRequestAudit`。即使 `authorizeAndRewrite` 提前拒绝、不解析表名，`access_log` 的 `argsSummary` 仍会保留调用方传入的表名参数（脱敏有界），运维并未丢失拒绝上下文，P3 运行观察面判 ↑ 成立（建议在 SC-02 补显式断言锁定该行为，见 F-15）。

### C. 主路径是否仍可用

- **C1：通过**
  - 证据：未过全库清单但已授权 source 的身份，`lucy_catalog`、`lucy_read_source`、`lucy_query` 均不在 `HIDDEN` 集合内，本条不改变它们的可见性与放行逻辑；SC-04（走通三跳返回事实行）与 SC-08（拒绝后再查 `lucy_query` 返回事实行）均要求返回真实数据行，门禁误伤主路径时这两条会真实失败。
- **C2：不通过**
  - 证据：`lucy_read_source`（`mcp-proxy.ts:439,2694` 与 `field-exposure-discovery.ts:58-107`）返回经字段暴露裁剪后的语义层列、粒度（grain）、度量与维度，可满足普通事实查数。但与 `entity_details` 相比，普通问数方不再能查看语义层外的物理表实体画像。虽然该收敛符合安全最小权限，但对照 `docs/governance/user-personas.md`，Spec 受影响画像对 P1 问数面仅判 ↑ 且完全未说明「物理实体画像收敛由具备全库清单权限的治理方承接」的边界说明，表述不够完整。
- **C3：不通过**
  - 证据：Spec D6/SC-06 全局删除「为了列、粒度、度量或实体元数据可以在 `lucy_query` 之前调用 `entity_details`」，而非目标又声明「已通过全库清单的身份仍能看见并调用这四个工具。事实查数指引对它们同样适用」。两者在「事实查数」上不矛盾，但未明确全覆盖身份在**非事实查数**（如建模/元数据治理）时是否允许调用，容易在实现 `staticCoreRuleLines` 时写成一刀切禁用。
- **C4：不通过**
  - 证据：`staticCoreRuleLines`（`mcp-proxy.ts:2657`）为英文，`webui/config/data-qa-instructions.md`（「查询顺序」）为中文；运行时 `initialize` 默认注入 `staticCoreRuleLines`，仅在 `catalog` 与 `skills` 均为空或 `buildRoleAwareInstructionsUntimed` 抛错时回退到 `data-qa-instructions.md`（`mcp-proxy.ts:2913-2923`）。D6 写「使用同一句」与双语现实冲突，且未规定两份漂移时的主次关系。
- **C5：不通过**
  - 证据：Spec 伪代码给出固定中文两句，但 SC-02 仅锁子串且漏掉了 D4 明确禁止的**具体连接名**（仅禁「可用连接」「可用来源」与具体 source 名）。若实现者在正文末尾另拼连接名或额外引导句，SC-02 仍可能放行。

### D. 验收能否打假

- **D1：不通过**
  - 证据：SC-01 写明覆盖表范围、行权限、字段暴露三种未过门禁身份，但 Plan 第 1 步（`plan.md:31`）与 UAT OQM-01（`suite.md:31`）只写了「表范围不全的管理员角色名」，缺少行权限与字段暴露用例，只测一种即可伪装通过。
- **D2：不通过**
  - 证据：SC-03 要求全覆盖身份看到 `discover_data` 以及按现有数据面规则可见的 `entity_details` 且直调不被新拒绝码拦住；但 UAT OQM-03（`suite.md:33`）只检查 `discover_data`。只藏 `entity_details`、留下 `discover_data` 时 OQM-03 仍能通过。
- **D3：不通过**
  - 证据：SC-05 与 OQM-02 由脚本客户端硬编码下一跳为 `lucy_read_source`，只查 `access_log` 中间无 `discover_data`。这测的是「脚本自己听话」，测不到「拒绝正文是否仍把模型带向 `discover_data`」。在不用自由模型的前提下，必须断言响应结构化 `data.nextTools` 与正文文本，并由脚本动态读取 `data.nextTools` 驱动下一次调用（见 F-01）。
- **D4：不通过**
  - 证据：OQM-04 仅断言 `access_log` 没有四个隐藏工具，未绑定当次 `tools/list` 检查；若脚本不调用它们，即使四工具仍暴露在 `tools/list`，OQM-04 依然变绿；且 `suite.md`「判定」未显式声明「OQM-01 失败则整套不得 PASS」（见 F-02）。
- **D5：不通过**
  - 证据：放宽 `hasFullInventoryAccess` 的失败条件只写在 `suite.md`「判定」中，Spec SC-03 表格本身缺失对应失败条件；且未写清 `BLOCKED` 由谁登记以及 `INDEX.md` 严禁把 `BLOCKED` 记成 `PASS`（见 F-11）。
- **D6：通过**
  - 证据：核查 `docs/qa/uat/CONVENTIONS.md` 及邻近三个 S1 套件（`authorization-write-liveness`、`config-write-admission`、`webui-page-trend`），S1 草案阶段均仅落 `suite.md`，不阻塞本轮评审（进入 S3 实施前补齐 `cases.md`/`fixtures.md` 即可）。`docs/qa/uat/suite-faces.json:6-15` 中 `faces: ["mcp"]`、`tier: "strict"`、`mip: { status: "exempt", reason: "本套件验证未过全库清单身份的工具清单与拒绝正文；问询热路径时延归 UAT-MIP" }` 与「不问询时延」一致。
- **D7：不通过**
  - 证据：核查 `webui/server/proxy/question-experience.ts:1954-1960`（`buildRepairClosure`）与 `mcp-proxy.ts:6123,6130-6134`，零来源臂虽已走 B15 且不含「可用来源」/「请查询下方可用来源」，但 `mcp-proxy.ts:6123` 在有授权连接、零授权来源时仍会拼入「可用连接：…」。合同把 D5 写成纯保持现状，漏掉了这处必改代码。

### E. 形态与授权

- **E1：通过**
  - 证据：Spec「闭口层级」仅声明「功能合同」，出口仅 SC-01 至 SC-08 与 `UAT-SUITE-ORDINARY-QUERY-METADATA`，明确排除上线、发布取证与 REQ-0142 阶段二。
- **E2：通过**
  - 证据：Spec 阶段 `S1`、状态中文完整；Plan 镜像 `S1｜草案`；`docs/backlog/entries/REQ-0147-ordinary-query-metadata-path.md` 与 `docs/backlog/README.md:25` 阶段列同码 `S1`、目标版本为 `—`；`docs/releases/v0.35.0-scope.md` 中检索 `REQ-0147` 命中 0 条。
- **E3：通过**
  - 证据：`docs/backlog/README.md:25`、`docs/governance/e2e-ledger.md:32`、`docs/qa/uat/INDEX.md:11`、`docs/qa/uat/suite-faces.json:6-15`、`docs/README.md:48`、`docs/plans/README.md:7` 均已各登记一行，稳定 ID 统一为 `REQ-0147`，无第二 ID。
- **E4：通过**
  - 证据：Spec、Plan、Backlog 头部均明确写清「终稿未确权」「未获开发授权」「未授权前禁止改运行代码」。
- **E5：通过**
  - 证据：对照 `webui/docs/00-product-terminology-standard.md` §3，模型可读正文未撞禁用词（禁用项为「创建数据源作主按钮」「修改数据源」「重复数据源」「数据源热力」），且明确不把内部称呼「敏感元数据工具」写进正文。
- **E6：通过**
  - 证据：本条仅改 MCP 工具可见性、拒绝正文与问数指引，不改 WebUI 页面/表单/按钮，Spec「交互合同豁免」与 Plan「浏览器验证：不适用」成立。
- **E7：通过**
  - 证据：REQ-0142（S5）与 P1-88（S5）的阶段、状态与已 PASS 跑次文件均未被改写，仅含前向标注。

---

权威文本仍是 v0.1 S1；本轮未改运行代码；SC 未执行；未终稿确权；未开发授权。
