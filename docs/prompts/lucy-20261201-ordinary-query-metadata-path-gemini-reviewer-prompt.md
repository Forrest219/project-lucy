# 普通查数不走全域元数据工具 — Gemini 交叉评审交付提示词

| 元数据 | 内容 |
|---|---|
| 文档名称 | 普通查数不走全域元数据工具 Gemini 交叉评审提示词 |
| 文档类型 | Other |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | REQ-0147 Spec／Plan／UAT v0.1，以及已收口的 REQ-0142、P1-88 |
| 适用范围 | 把下方 §1 整段交给 Gemini 做对抗式交叉评审。本提示词不是 Plan，不进入 `lint:spec-docs` |
| 输出位置 | docs/prompts/lucy-20261201-ordinary-query-metadata-path-gemini-reviewer-prompt.md |
| 角色 | 交叉评审。不终稿确权，不开发授权 |
| 主 Spec | [docs/specs/lucy-20261201-ordinary-query-metadata-path-spec.md](../specs/lucy-20261201-ordinary-query-metadata-path-spec.md) v0.1 |
| 主 Plan | [docs/plans/lucy-20261201-ordinary-query-metadata-path-plan.md](../plans/lucy-20261201-ordinary-query-metadata-path-plan.md) v0.1 |

## 0. 使用方法

1. 新开 Gemini 会话，仓库根为 `project-lucy`，分支 `lucy-v0.35`。
2. 粘贴下方「§1 完整提示词」整段发送。
3. 报告写入 `docs/reviews/2026-12-01-gemini-review-ordinary-query-metadata-path.md`。未授权写盘时，先在对话给出可落盘全文。
4. 本轮不改 `webui/server`、`webui/config/data-qa-instructions.md`、不跑实现、不重建 Docker、不 `git commit`。
5. Gemini 的结论不是终稿确权。终稿确权仍须 Codex CLI 终审，或无 Codex 时由委托人明示。开发授权另发。

---

## 1. 完整提示词（直接粘贴）

```text
你是 project-lucy 的独立交叉评审，不是实现者，也不是终稿确权人。评审对象是 2026-12-01 落盘的 REQ-0147 草案套件 v0.1。你的工作是证伪这份合同：找出不可实施、与已收口合同冲突、验收打不了假、或把已授权查数主路径锁死的缺口。

【角色边界】
- 做：先读材料与现行源码，再逐项给通过／不通过和证据。报告写清阻塞／高／中／低。对可逐字闭合的缺口，给出建议替换句，写在报告里。
- 不做：改 webui/server、webui/config、测试断言或运行代码。不改 Spec／Plan／UAT／索引的阶段或状态。不写「终稿已确权」「开发授权已获得」「UAT PASS」。不改写 P1-88 与 REQ-0142 的已 PASS 跑次。不放宽 hasFullInventoryAccess。不 git commit／push。不把一次自由模型对话当成验收。
- 当前状态是 S1 草案。讨论批准新开套件，不等于这份草案已经可定稿。

【必读 — 先读再判】
1. docs/specs/lucy-20261201-ordinary-query-metadata-path-spec.md（v0.1，REQ-0147）
2. docs/plans/lucy-20261201-ordinary-query-metadata-path-plan.md
3. docs/qa/uat/suites/ordinary-query-metadata/suite.md
4. docs/backlog/entries/REQ-0147-ordinary-query-metadata-path.md
5. docs/specs/lucy-20261201-unhardcode-sensitive-tables-and-unscoped-meta-gate-spec.md（REQ-0142，已收口）。重点 §3.2 六条放行条件、「不改变是否拦截」、§3.3 可读文案与「附既有可用来源建议」、文末前向标注
6. docs/specs/lucy-20261125-mcp-client-compat-and-sensitive-meta-visibility-spec.md（P1-88，已收口）。重点「可用来源出现恰好一次」、nextTools、B15，以及「后续修订」前向标注
7. docs/governance/DEVELOPMENT.md「第一性原理：主路径可用性优先」「新增 Spec／Plan 的落盘清单」「受影响画像」
8. docs/governance/user-personas.md 的判定规则
9. webui/docs/00-product-terminology-standard.md（只核对模型可读句是否撞禁用词）
10. 现行实现，只读：
    - webui/server/proxy/acl.ts：hasFullInventoryAccess、allowedToolNames、authorizeAndRewrite 里 entity_details／sl_validate 仅在 requested.length === 0 时拒绝的分支
    - webui/server/proxy/mcp-proxy.ts：buildDenialRepairPayload、staticCoreRuleLines
    - webui/server/proxy/unscoped-metadata-denial.ts
    - webui/config/data-qa-instructions.md「查询顺序」
    - 断言「可用来源」出现恰好一次的现行测试（mcp-proxy-acl 相关）
11. 登记：docs/backlog/README.md、docs/governance/e2e-ledger.md、docs/qa/uat/INDEX.md、docs/qa/uat/suite-faces.json 中 REQ-0147／UAT-SUITE-ORDINARY-QUERY-METADATA 各一行。目标版本为「—」时不得出现在 docs/releases/v0.35.0-scope.md

【草案声称的决议 — 证伪或确认】
- D1：只复用 hasFullInventoryAccess 与 unscoped_metadata_requires_full_inventory。不新写判定，不新写拒绝码。
- D2：未通过判定的身份，tools/list 与 initialize 都看不到 entity_details、sl_validate、discover_data、dictionary_search。角色名像管理员不放行。点了表名或 columns 为空都不是例外。
- D3：这四个工具在未通过判定时，tools/call 在解析表名并放行之前拒绝，审计为拒绝且未执行。已通过判定的身份保持现有可见性与调用结果。
- D4：这类拒绝，以及角色未开放 discover_data／dictionary_search 的拒绝，模型可读正文不得含「可用连接」「可用来源」或连接名、source 名。正文先点名四个工具，再给 nextTools。nextTools 是 lucy_catalog、lucy_read_source、lucy_query 与 allowedToolNames 的交集。来源与连接只留结构化字段。
- D5：零已授权来源仍走现有 B15，正文不出现「可用来源」或「请查询下方可用来源」。
- D6：事实查数指引删掉「为了列、粒度、度量或实体元数据，可以在 lucy_query 之前调用 entity_details」。列、粒度、度量只从 lucy_read_source 来。lucy_explain_query 只做诊断。data-qa-instructions.md 与 staticCoreRuleLines 使用同一句。
- D7：验收是 lean demo 上的脚本化 MCP 客户端。不用自由模型，不用 KSC 银行表。六条放行条件构造不出时，该臂记 BLOCKED，不改判定函数。
- 出口 SC-01 至 SC-08。闭口层级只有功能合同。收口不等于可上线。

【必须逐项给通过／不通过＋文件与符号证据】

A. 与已收口合同的取代范围
A1. 草案「取代关系」是否只取代 REQ-0142 对未过门禁身份的 entity_details／sl_validate 可见性与直调，以及 P1-88「正文里可用来源出现恰好一次」？有没有把仍有效的句子一起废掉？
A2. REQ-0142 §3.3 第 5 点「explicit_table_required 附既有可用来源建议」收口前仍然有效。伪代码的 denialText 是否只改全域元数据拒绝和 discover／dictionary 的 tool_forbidden，而不会在实现时被读成「所有拒绝正文都删掉可用来源」？Plan 第 3 步的措辞是否过宽？
A3. D4 后半句「角色未开放 discover_data／dictionary_search」是否会打到已经通过全库清单、但角色工具集不含这两个工具的身份？若会，这是否越出「只约束未过全库清单的身份」？
A4. 收口前旧句仍然有效，Plan 却要求改掉现行「恰好一次」断言。这个顺序是否要等本 Spec 收口才许改测试？草案有没有把「现在就改运行时代码」写成已经允许？
A5. 两份已收口 Spec 上的前向标注有没有改它们的阶段／状态或已 PASS 跑次？标注句子与本草案取代关系是否同一范围？

B. 现行代码缺口是否被合同盖住
B1. 对照 acl.ts：entity_details／sl_validate 在 requested.length > 0 时是否仍走数据面、不进 unscoped 拒绝？草案是否把这条路径写成必须在解析放行之前拒绝？有没有漏掉另一种入参形状（table 为字符串、schema+name、嵌套 table）仍能解析出表并绕过？
B2. allowedToolNames 与 initialize 可见工具是不是同一清单？只改一处能否让 SC-01 假绿？
B3. sl_validate 今天对未过全库清单的身份是否已经不可见？若本就不可见，SC-01 对它是否空转，合同要不要写明「保持不可见」而不是假装本条新藏了它？
B4. discover_data／dictionary_search 的隐藏是否已经由 REQ-0142 完成？本条验收若只复述那条，哪些断言才是新的、失败时能证明本条没做？
B5. buildDenialRepairPayload 今天是否仍先拼接「可用连接」「可用来源」再写请勿重试？零来源是否已经走 B15？D5 是在保持现状，还是在改 B15？
B6. 提前拒绝若不解析表名，审计里是否还留得下被点名的表？P3 运行观察面判 ↑ 是否成立，还是运维少了一条拒绝上下文、应当是 ↓ 并写补偿？

C. 主路径是否仍可用
C1. 未过全库清单、但已授权 source 的身份，lucy_catalog → lucy_read_source → lucy_query 是否被本条任何句子改成拒绝或空转？SC-04 与 SC-08 是否真能失败（例如门禁误伤后测试仍可写通过）？
C2. lucy_read_source 是否提供草案所说的列、粒度、度量？与 entity_details 相比，普通问数方会不会丢掉实体画像或维度详情且没有补偿？若会，P1 问数面不得判 ↑。对照 user-personas：↓ 必须有补偿路径和验收编号。
C3. D6／SC-06 是否对所有身份改指引，包括已通过全库清单、仍能看见这四个工具的身份？非目标说不隐藏他们的工具。指引改全局、可见性只改未过门禁，这两句是否互相矛盾？SC 有没有覆盖「全覆盖身份的指引仍允许实体元数据调用」或明确写成全局删除？
C4. staticCoreRuleLines 是英文，data-qa-instructions.md 是中文。D6「同一句」是字面同一字符串，还是同一命题各写一种语言？与 SC-06「都写明」是否冲突？运行时 initialize 实际注入的是哪一份？两份漂移时以哪份为准？
C5. 伪代码里的固定中文正文，和 SC-02 只锁子串，是否允许实现者另加一句把 source 名写回去？SC-02 禁止具体 source 名是否足够？

D. 验收能否打假
D1. SC-01 要求表范围、行权限、字段暴露三种未过门禁都隐藏。Plan 第 1 步只写「角色名含 admin、表范围不全」。行权限与字段暴露有没有用例？缺了会不会只测一种就当 SC-01 通过？
D2. SC-03 要求 discover_data 仍可见，并且按现有数据面规则仍可见 entity_details，直调不被本条新拒绝码拦住。OQM-03 只写 discover_data。只藏 entity_details、留下 discover_data 时，OQM-03 是否仍能通过？
D3. SC-05／OQM-02 规定脚本的下一次调用是 lucy_read_source，中间没有 discover_data。脚本本来就按合同写死下一跳时，这条是否必然通过、测不到「正文把模型带向 discover_data」？在不用自由模型的前提下，什么断言才测的是正文而不是测试自己听话？
D4. OQM-04 只看 access_log 没有这四个工具。客户端自己不调用它们时，工具仍在 tools/list 里，OQM-04 是否仍绿？套件是否要求 OQM-01 失败则整套不得 PASS？
D5. OQM-03 的 BLOCKED 与 PASS 是否写清：未满足六条中的哪一条、谁记录、INDEX 不得把 BLOCKED 写成通过？放宽判定函数除了套件「判定」里的一句，SC 本身有没有对应的失败条件？
D6. 套件只有 suite.md。对照 docs/qa/uat/CONVENTIONS.md 与邻近一套 S1 套件，缺 cases.md／fixtures.md 是否阻塞本轮，还是登记本身允许只有 suite.md？suite-faces 的 mcp＋strict＋mip exempt 理由是否和「不问询时延」一致？
D7. SC-07 的零来源正文若走 B15，而 B15 实现仍含「可用来源」，合同是要求改 B15 还是声明现状已满足？读 question-experience.ts 与 buildDenialRepairPayload 的零来源分支后再判。

E. 形态与授权
E1. 闭口层级是否只有功能合同；出口有没有掺上线、发布取证或整库旅程？
E2. 阶段 S1、状态中文、Plan 镜像、需求池阶段列同码、目标版本「—」、未写入 v0.35.0-scope.md。
E3. 伪代码是否盖住可见、提前拒绝、正文三支，并能对上 SC？hasFullInventoryAccess 六条是否没有被伪代码改写？
E4. 画像四行是否都有变更前、变更后、↑／＝／↓ 和可核对依据？有没有漏判的 ↓？
E5. Terminology：New terms 为 None 时，正文「不影响已授权数据源查询」是否沿用 REQ-0142 已有句，还是撞上术语表里禁止把「数据源」当主文？
E6. 交互合同豁免两行是否成立（不改 WebUI 表面）？Plan「浏览器验证」第一条是否为「不适用：」加非空说明？
E7. 需求池、勾连表、UAT INDEX、suite-faces、docs/README、docs/plans/README 是否都有本条，且没有第二套编号？

【结论三选一】
- 可交终稿确权：无阻塞。高优先级项已在报告里给出可直接替换的句子，或明确接受为已知限制且不阻碍之后的授权实施。你不改状态。
- 小修订后可交终稿确权：无未决阻塞，但有必须先改草案的高优先级项。报告给出逐段替换句。你仍不改仓库、不改状态。
- 退回修订：存在未闭合阻塞（越出取代范围、主路径可被锁死、SC 空转、与仍有效的 REQ-0142／P1-88 句子冲突、画像 ↓ 无补偿）。不要写成可以送终稿确权。

【立即视为阻塞】
- 放宽六条放行条件，或为点了若干列的 entity_details 单开可见例外
- 已授权查数主路径在合同里没有可失败的「仍能返回事实行」断言
- 取代关系误伤 REQ-0142 §3.3 第 5 点，或误伤已通过全库清单身份的现有调用
- SC-05 或 OQM-04 只靠测试脚本自己不调用被禁工具就能通过，且合同没有别的断言兜住
- 把 Gemini 本轮评审写成终稿确权、UAT PASS 或开发授权
- 要求重写 P1-88／REQ-0142 已 PASS 跑次，或把本条塞进 v0.35.0-scope 而目标版本仍是「—」

【输出】
1. 第一句只能是：可交终稿确权／小修订后可交终稿确权／退回修订。
2. 发现表：ID｜严重度(阻塞/高/中/低)｜位置｜问题｜建议处置｜是否已写入仓库（本轮应为否）。
3. D1–D7 与 SC-01–SC-08 各给：确认／需改／删除／合并。禁止「大体可以」。
4. A–E 每条写通过或不通过，并给出文件、符号或小节。读不到的写「未核实」并说明卡在哪，不得猜成通过。
5. 报告末尾写明：权威文本仍是 v0.1 S1；本轮未改运行代码；SC 未执行；未终稿确权；未开发授权。
6. 全文落到 docs/reviews/2026-12-01-gemini-review-ordinary-query-metadata-path.md，或在对话中给出同等全文。

现在开始：先读材料和源码，再下结论。不要实现。
```

---

## 2. 委托人收件检查

| 检查 | 通过标准 |
|---|---|
| 结论 | 三选一，没有「基本可以」 |
| 证据 | A–E 每条有文件或符号；未读到的标未核实 |
| 授权 | 报告没有把本轮写成终稿确权或开发授权 |
| 红线 | 没有建议放宽六条，没有建议改已 PASS 跑次 |
| 仓库 | `git status` 不出现 `webui/server` 或 `data-qa-instructions.md` 的实现改动 |
