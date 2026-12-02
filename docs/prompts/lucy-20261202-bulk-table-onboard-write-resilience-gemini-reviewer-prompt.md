# 大批量选表导入／启用写韧性 — Gemini Spec＋Code Review 提示词

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0162 大批量选表导入／启用写韧性 Gemini Spec＋Code Review 提示词 |
| 文档类型 | Other |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor |
| 委托人 | xingchen |
| 基于材料 | REQ-0162 Spec／Plan／UAT v1.0；实现 diff（deferCatalogReload、writeManifestInChunks、启用表 soft settle／单飞）；0132 路径复核笔记 |
| 适用范围 | 把下方 §1 整段交给 Gemini 做对抗式 **Spec 合同＋实现对照** 评审。本提示词不是 Plan，不进入 `lint:spec-docs` |
| 输出位置 | docs/prompts/lucy-20261202-bulk-table-onboard-write-resilience-gemini-reviewer-prompt.md |
| 角色 | 交叉评审。**不**代替终稿确权；**不**构成新的开发授权；**不**主张 UAT PASS／可上线 |
| 主 Spec | [docs/specs/lucy-20261202-bulk-table-onboard-write-resilience-spec.md](../specs/lucy-20261202-bulk-table-onboard-write-resilience-spec.md) v1.0 |
| 主 Plan | [docs/plans/lucy-20261202-bulk-table-onboard-write-resilience-plan.md](../plans/lucy-20261202-bulk-table-onboard-write-resilience-plan.md) v1.0 |

## 0. 使用方法

1. 新开 Gemini 会话，仓库根为 `project-lucy`，当前工作树（分支以本机为准，常见 `lucy-v0.35`）。
2. 粘贴下方「§1 完整提示词」整段发送。
3. 报告建议落盘：`docs/reviews/2026-12-02-gemini-review-req0162-bulk-table-onboard.md`。未授权写盘时，先在对话给出可落盘全文。
4. 本轮：**只读评审**。不改运行代码、不改 Spec／Plan／UAT 阶段状态、不重建 Docker、不跑规模 UAT、不 `git commit`／push。
5. Gemini 结论不是功能合同收口。阻塞项回实现者／委托人处置后再谈 S4／S5。

---

## 1. 完整提示词（直接粘贴）

```text
你是 project-lucy 的独立交叉评审，不是实现者，也不是终稿确权人。

评审对象：REQ-0162「大批量选表导入／启用写韧性（2000～5000）」——同时审：
（A）功能 Spec／Plan／UAT 合同是否可实施、可打假、主路径是否仍可用；
（B）当前工作树实现是否兑现合同，有无静默缩水、假绿单测、或引入新 503／叠写放大写窗。

当前开发台声称：S3｜实现中；委托人 2026-12-02「Implement the plan」＝终稿确权＋开发授权同批；UAT-SUITE-BULK-TABLE-ONBOARD 仍 NOT RUN。你不得把「已实现＋单测绿」写成 UAT PASS 或可上线。

【角色边界】
- 做：先读材料与现行源码，再逐项给通过／不通过和证据（文件路径＋符号／行级意图）。报告分阻塞／高／中／低。对可逐字闭合的合同缺口，给出建议替换句（写在报告里，你自己不改仓库）。
- 不做：改 webui/server、webui/src、测试断言、Spec／Plan／UAT／索引的阶段或状态。不写「功能合同已收口」「UAT PASS」「可上线」。不 git commit／push。不重建 Docker。不把自由模型对话当成验收。
- 遵守仓库第一性原理：主路径可用性优先（约束生效的同时，合法用户仍须可成交）。

【必读 — 先读再判；顺序强制】
合同与登记：
1. docs/specs/lucy-20261202-bulk-table-onboard-write-resilience-spec.md（v1.0，REQ-0162）— 全文，尤其范围／非目标、A–D 技术方案、SC-01–SC-08
2. docs/plans/lucy-20261202-bulk-table-onboard-write-resilience-plan.md
3. docs/qa/uat/suites/bulk-table-onboard/suite.md 与 cases.md
4. docs/backlog/entries/REQ-0162-bulk-table-onboard-write-resilience.md
5. docs/reviews/2026-12-02-req0162-authorization.md
6. docs/reviews/2026-12-02-req0162-0132-path-verify.md
7. 前序边界：docs/specs/lucy-20261130-write-window-zero-503-and-io-relief-spec.md（REQ-0132，展示读写窗）；docs/specs/lucy-20261115-large-schema-ingestion-spec.md（读结构每批 ≤50）；docs/backlog/entries/REQ-0144-config-write-admission.md（全量写入限额；本条只做启用表单飞子集）
8. docs/governance/DEVELOPMENT.md「第一性原理：主路径可用性优先」「受影响画像」；docs/governance/user-personas.md
9. webui/docs/00-product-terminology-standard.md（进度／启用表／Schema Manifest 用语）
10. 登记行：docs/backlog/README.md、docs/governance/e2e-ledger.md、docs/qa/uat/INDEX.md 中 REQ-0162／UAT-SUITE-BULK-TABLE-ONBOARD

实现（只读对照）：
11. webui/server/catalog-assets.ts — CatalogAssetUploadRequest.deferCatalogReload；deferredCatalogReloadRun；upload 末尾是否真跳过 reloadCatalog
12. webui/server/catalog-reload.ts — CatalogReloadStatus 是否含 deferred；deferred 是否会误入 runs 台账污染 lastByConnection
13. webui/server/index.ts — POST /api/catalog/assets/upload 是否透传 deferCatalogReload；PUT /api/connections/:connId/enabled-tables 的单飞 acquire／finally release、settleExecutionRuntime 软 pending、execution_ack 在 pending 时是否仍返回 written:true
14. webui/server/enabled-tables.ts — tryAcquireEnabledTablesWrite／release／CONFIG_WRITE_BUSY→429
15. webui/src/lib/prepareSchemaStructure.ts — MANIFEST_WRITE_CHUNK_THRESHOLD／SIZE、writeManifestInChunks（中间 defer、末批 reload、abort→cancelled）
16. webui/src/components/SchemaStructurePrep.tsx — 进度、取消、cancelled 诚实文案；是否仍可能走旧的单次 writeMinimalManifest 漏掉分批
17. webui/src/pages/connections/TableWhitelist.tsx — executionRuntimePending／CONFIG_WRITE_BUSY 提示；是否存在「按连接循环完整 PUT」放大写窗（多连接脏数据时的产品风险）
18. 单测：webui/server/__tests__/req0162-bulk-table-onboard.test.ts；api.catalog-assets 中 defer 用例；webui/src/__tests__/prepare-schema-structure.test.ts 中 writeManifestInChunks

【合同声称 — 证伪或确认】
- C1：一次勾选最多 5000 表；前台分批进度可取消；不做后台 job；不改 Schema 多选。
- C2：读结构沿用每批 ≤50＋缩批；UI 有总进度／取消。
- C3：Manifest ≥200 表按批 150 累积写；中间批 deferCatalogReload；末次才 reload；禁止产品路径把启用表拆成 N 次完整 PUT（每次都 catalog+policy+MCP）。
- C4：启用表最终一次 PUT；settle 失败 → written + executionRuntimePending，不整单硬 503 伪装回滚。
- C5：启用表非 dryRun 进程内单飞 → 429 CONFIG_WRITE_BUSY + Retry-After:1；全量会话／全局限额仍归 REQ-0144。
- C6：写窗展示读零 DISPLAY_SNAPSHOT_BUSY 复用 REQ-0132；本条 UAT 必须以启用表大保存为写源复核（BTO-06），不只 Role 保存。
- C7：同窗已授权 MCP 问数仍可用（SC-07／BTO-07）。

【必须逐项给通过／不通过＋证据】

A. Spec／Plan／UAT 合同质量
A1. SC-01–SC-08 是否每条都有可失败的证据形态？有无「实现者自己不调用就会绿」的空转 SC？
A2. 「禁止 N 次完整 PUT」是合同约束还是仅文档劝告？代码／单测／UAT 哪一层能抓住违规？
A3. 批大小 150、阈值 200 是否与 Plan／前端常量一致？不一致谁为准？
A4. deferred 状态是否进入 CatalogReloadStatus 公共类型后，会破坏只认 success|failed 的调用方？列出错方。
A5. 取消／续跑（SC-08）合同是否覆盖：读阶段取消 vs 写 Manifest 中途取消 vs 启用表保存中途（保存不可分批）？有无过度承诺？
A6. 画像四行 ↑／＝／↓ 与补偿是否成立？P2 在「中间批无 reload」期间看到旧目录，是否诚实披露、会否误判「已导入完成」？
A7. 与 REQ-0132／0144／大 Schema 接入的边界句是否互相撕咬（例如本条单飞是否被读成已实现 REQ-0144）？
A8. UAT 必做环境（规模档／5000 臂）缺水位 BLOCKED 规则是否写清？lean 冒充能否被 INDEX 判死？

B. 实现是否兑现合同（对照源码）
B1. deferCatalogReload=true 时：文件是否仍落盘＋镜像？是否确定未调用 reloadCatalog？reload.status 是否为 deferred？record.reloadRunId 是否按合同可空？
B2. writeManifestInChunks：表数 <200 是否单次上传且不 defer？≥200 时中间批是否全部 defer、仅末批不 defer？abort 后 status=cancelled 且已写子集计数是否诚实？
B3. SchemaStructurePrep 主路径（首次生成／覆盖确认／refresh 选表）是否都走 writeManifestInChunks，而不是残留 writeMinimalManifest 绕过分批？
B4. 启用表 PUT：settleExecutionRuntime 抛 EXECUTION_RUNTIME_NOT_LOADED／503 时，请求是否仍 200 且 written:true、executionRuntimePending:true？有无仍把整单 throw 回客户端的路径？
B5. 单飞：第二笔非 dryRun 是否 429？dryRun 是否不占槽？acquire 后异常／早退是否 finally 释放（死锁单飞）？
B6. TableWhitelist 多连接 changedConnections 循环 PUT：是否与「禁止 N 次完整 PUT」冲突？若多连接各一次是否可接受？报告须明确裁定。
B7. execution_ack 在 pending 时 classifyReturn ok:true —— 是否掩盖真正的 execution 失败，导致 runtimeAck／策略成功假绿？与 Spec C4 字面是否一致？
B8. 单测是否只测「快乐路径常量」？0132 路径复核测试若仅 assert 字符串数组 ["C","D","P","L"]，是否构成假绿（测不到 index.ts 真用这些 scope）？

C. 压力／503／主路径风险
C1. 累积 YAML 分批上传（每批重写更大文件）在 5000 表下是否可能把事件循环／磁盘打满，从而间接 503？合同有无承认与缓解？是否应改为真正的 append-batch 单文件增量？
C2. 启用表一次 PUT 仍在屏障内串行 catalog_reload＋policy_commit＋execution_reload：软 pending 是否只修好「保存请求自身 503」，却仍允许长写窗拖死探针／MCP？与 SC-07 如何同时成立？
C3. 中间批 defer 后，sources／启用表页是否可能让用户对未 reload 的 Manifest 点「启用」并保存失败或脏写？有无门禁？
C4. 取消后「可续跑」：再次打开是否真能发现已写入子集并只补差集，还是会整包覆盖丢手写列说明？

D. 登记与阶段诚实
D1. 常青池／e2e-ledger／INDEX 阶段是否同为 S3｜实现中、UAT NOT RUN？有无写成 S5 或 PASS？
D2. 授权记录范围是否越权（例如宣称 REQ-0144 已落地）？
D3. 闭口层级是否仍只是功能合同？有无掺可上线？

【结论三选一】
- 可继续规模 UAT：无阻塞；高优先级项仅为已知限制或已给替换句且不阻碍 BTO 开跑。你不改状态。
- 小修订后可开 UAT：无未决阻塞，但实现或合同必须先改（报告给替换句／补测清单）。你不改仓库。
- 退回修订：存在未闭合阻塞（主路径可锁死、N 次 PUT 仍是产品路径、soft settle 名不副实、单飞可卡死、SC／单测假绿、与 0132／0144 边界撕咬）。不要写成可以送 S4／S5。

【立即视为阻塞】
- 中间批仍触发全连接 catalog reload，或末批也 defer 导致目录永不可见
- 启用表 settle 失败仍返回请求级 503，或 written≠true 却声称软 pending
- 单飞 acquire 后无释放路径，导致后续保存永久 429
- 产品主路径仍对同一连接循环完整 PUT 放大写窗，且合同／测试都不拦
- 把「常量断言 C/D/P/L」或「未跑 BTO-06」写成展示读零 503 已证明
- 把本轮 Gemini 评审写成功能合同收口、UAT PASS、可上线或新的开发授权

【报告结构】
1. 摘要（三选一结论＋阻塞数）
2. Spec／UAT 发现（A）
3. 实现对照发现（B）
4. 503／主路径风险（C）
5. 登记诚实性（D）
6. 建议替换句／补测清单（可执行，按优先级）
7. 非目标确认（Schema 多选、后台 job、REQ-0118、REQ-0134 未被本实现偷做）

用中文写报告。每个不通过项必须带：严重级别、证据路径、为何失败、建议处置。
```

---

## 2. 落盘建议（给委托人）

| 项 | 内容 |
|---|---|
| 报告路径 | `docs/reviews/2026-12-02-gemini-review-req0162-bulk-table-onboard.md` |
| 处置 | 阻塞／高优先 → 回实现者修补或修订 Spec；通过后才排规模档 BTO UAT |
| 勿混淆 | Gemini 评审 ≠ Codex 终审（若仓库规则仍要求）；≠ UAT PASS；≠ 可上线 |
