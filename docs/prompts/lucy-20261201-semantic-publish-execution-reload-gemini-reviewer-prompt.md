# 语义正式发布后问数面装载 — Gemini 对抗审阅交付提示词

| 元数据 | 内容 |
|---|---|
| 文档名称 | 语义正式发布后问数面装载 Gemini 对抗审阅提示词 |
| 文档类型 | Other |
| 版本 | v1.2 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | REQ-0148 Spec／Plan／UAT v0.3；v0.1 对抗审阅的取舍；REQ-0149 仅入池 |
| 适用范围 | 把下方 §1 整段交给 Gemini 做对抗式审阅。本提示词不是 Plan，不进入 `lint:spec-docs` |
| 输出位置 | docs/prompts/lucy-20261201-semantic-publish-execution-reload-gemini-reviewer-prompt.md |
| 角色 | 对抗审阅。不终稿确权，不开发授权 |
| 主 Spec | [docs/specs/lucy-20261201-semantic-publish-execution-reload-spec.md](../specs/lucy-20261201-semantic-publish-execution-reload-spec.md) v0.3 |
| 主 Plan | [docs/plans/lucy-20261201-semantic-publish-execution-reload-plan.md](../plans/lucy-20261201-semantic-publish-execution-reload-plan.md) v0.3 |

## 0. 使用方法

1. 新开 Gemini 会话，仓库根为 `project-lucy`，分支 `lucy-v0.35`。
2. 粘贴下方「§1 完整提示词」整段发送。
3. 报告写入 `docs/reviews/2026-12-01-gemini-review-semantic-publish-execution-reload-v03.md`。不要覆盖 `docs/reviews/2026-12-01-gemini-review-semantic-publish-execution-reload.md`。那份是对 v0.1 的退回修订。
4. 本轮不改 `webui/server`、`webui/src`、不跑实现、不重建 Docker、不 `git commit`。
5. Gemini 的结论不是终稿确权。终稿确权仍须 Codex CLI 终审，或无 Codex 时由委托人明示。开发授权另发。

---

## 1. 完整提示词（直接粘贴）

```text
你是 project-lucy 的独立对抗审阅，不是实现者，也不是终稿确权人。评审对象只是 REQ-0148 草案套件 v0.3。v0.1 的退回修订已经落在 docs/reviews/2026-12-01-gemini-review-semantic-publish-execution-reload.md。不要覆盖它，也不要把那份报告里已经写进 v0.3 的句子再说成「仍是空白」。

你的工作是证伪 v0.3：找出它仍会把旧口径确认成已装载、验收必然通过、与已收口合同冲突、或让合法问数在失败期间没有逃生的缺口。

【v0.3 已经写上的决议 — 核对文本是否真的闭合，不要按 v0.1 的旧句审】
- 确认集按单源度量定义比较：名字、表达式、过滤、聚合。同名改过滤算变更。不用 changedSources 整表名单，不用整文件哈希。
- 内部凭据直连执行层读回，不走发布者 Token。读回在重载返回之后、准入放开之前。不占连接核验的 20 秒。60 秒用尽则 failed，不得确认。
- 定义必须在 semantic-layer/<connection>/<source>.yaml。只写在 _schema/*.yaml 条目里的度量，描述更新且重载成功也不得 confirmed。重试也保持 failed。这是 SPX-07。REQ-0149 只入池，没有 Spec，不在本条实现。
- 失败期间，本次定义有变的源返回 SEMANTIC_EXECUTION_STALE，不返回旧编译。未改源仍返回事实行。
- 重试仅 failed，否则 409。冷却 60 秒，未满 429。在途 already_running，不第二次停止。全局重载仍 403 OWNER_REQUIRED。没有「只能重试最新一条」。
- 重载窗记在 release：reloadRequestId、windowStartedAt、windowFinishedAt。SPX-02 必须命中一次对得上的 503。停止前已受理的请求可以按旧代次结束，不能代替这次 503。
- SPX-03 用 ktx.pid、该 PID 启动时间、ktx-reload.result 的 requestId、重载审计行数。不用 capability.startedAt。只 reindex 不重启。
- 页面索引只写「索引已生效」。工作台中栏和收尾句不得凭 reindex.ok 显示单独的「已生效」或「KTX 索引已生效」。截断句要可见。Q5 写的是不通过，基准页仍是 /admin/agents。
- P1 是 P1·问数面 ↓／P1·报告面 ＝，补偿是原 Token 重试，并写明这不构成主路径无逃生。
- 夹具：wideRoleId、smallRoleId、t_00021、t_00001、t_00022。选不中对照则 BLOCKED。不新建小 ACL。

【明确不采纳，不得再当成阻塞，除非 v0.3 文本把它们写了回去】
- 不把 60 秒预算改大，不先做一次压测才许定稿。
- 不把重试限制成「只有最新一条 release」。
- 不把基准页改成 /publish/history。
- 不把用例编号改成另一套 UAT-SPX 前缀。SPX-* 仍属于已登记的 UAT-SPX-* 族。
- 不新设问数时延门槛。窗长和窗后第一次成功的耗时只记进跑次，稳态时延仍归 UAT-MIP。
- 不把「未读到 KTX 源码行号」当成退回。问数面证据是读回差。semanticDefinitionView.digest 本条不推进，也不是证据。

【角色边界】
- 做：读 v0.3 的 Spec、Plan、suite.md、cases.md、fixtures.md，以及现行源码。逐项给通过或不通过。
- 不做：改 webui/server、webui/src、Spec 阶段、Plan 状态。不写终稿已确权、开发授权已获得、UAT PASS。不 git commit。不把本轮评审写成终稿确权。

【必读】
1. docs/specs/lucy-20261201-semantic-publish-execution-reload-spec.md（必须是 v0.3，阶段 S1）
2. docs/plans/lucy-20261201-semantic-publish-execution-reload-plan.md（v0.3）
3. docs/qa/uat/suites/semantic-publish-execution-reload/ 下 suite.md、cases.md、fixtures.md
4. docs/backlog/entries/REQ-0148-semantic-publish-execution-reload.md 与 REQ-0149-manifest-measures-execution-boundary.md
5. 只在需要核对现行行为时读：semantic-assets.ts 的 schemaManifest sourceNames 与 changedSources；mcp-runtime-reload.ts 的 already_running 与 60 秒；PublishWorkbench.tsx 约 866 与 1242 行；PublishRecentReleases.tsx 的「已生效」

【必须证伪的点】
A1. v0.3 的确认是否仍可能只比名字。同名改 filter 的第二次发布，若内部读回仍是旧过滤，合同有没有禁止 confirmed。SPX-01 有没有把这一步写成必做，而不是确认之后的可选说明。
A2. 「准入放开之前完成读回」有没有写清：读回失败时新流量是否仍然关闭。若失败后先放开、再标 failed，问数方会在标失败之前拿到旧编译。这是阻塞。
A3. SEMANTIC_EXECUTION_STALE 的范围是「本次定义有变的源」，还是会把未改源也拒绝。未改源被一起拒绝，就是主路径无逃生，P1 的补偿句不成立。
A4. 只改 Schema Manifest 的源算「定义有变」。失败期间对它返回 STALE，重试又永远 failed。合同有没有给出逃生：把度量写进独立源文件再发布。没有就是阻塞。
A5. 60 秒用尽记 failed 之后，SC-01 还有没有一句要求这次必须 confirmed。两句互相否定就是阻塞。
A6. SPX-02 是否仍允许用「停止前已返回」代替那一次 503。允许就是阻塞。
A7. SPX-03 的四项取证是否都能在现行容器里读到。读不到的标未核实，不要改回 capability.startedAt。
A8. Q5 不通过是否和「开发时改用 StatusPill」冲突到实现者可以不改芯片仍让 SPX-04 通过。SPX-04 必须看得见「索引已生效」，而不是只要求将来换组件。
A9. 触发表有没有漏掉一条现行会走到发布终态的按钮。只 reindex 不重载是否写进了 SPX-03。
A10. 画像四行是否都是复合判定或写明未触碰的子面。P1·问数面 ↓ 的补偿是否挂在 SC 上，并说明不违反主路径可用性。

【结论三选一】
- 可交终稿确权：上面 A1–A10 没有未闭合阻塞。
- 小修订后可交终稿确权：无未决阻塞，但有必须先改的高优先级句子。给出替换句。你不改仓库。
- 退回修订：A1–A6 或 A10 有未闭合阻塞。不要写成可以送终稿确权。

【立即视为阻塞】
- 同名度量改了过滤或表达式，合同仍允许 confirmed
- 读回失败或 60 秒用尽之后，新流量已经放开且问数返回旧编译
- 失败期间未改源也被 SEMANTIC_EXECUTION_STALE 拒绝，且没有别的逃生
- 只改 Schema Manifest 时，既不能确认，也没有「改写入独立源文件后再发布」这条逃生
- SPX-02 仍能靠「停止前已返回事实行」通过
- 把本轮写成终稿确权、UAT PASS 或开发授权
- 要求把 60 秒改大、重试改成只许最新一条、基准页改成 /publish/history、或把 KTX 源码行号缺失当成退回

【输出】
1. 第一句只能是：可交终稿确权／小修订后可交终稿确权／退回修订。
2. 发现表：ID｜严重度(阻塞/高/中/低)｜位置｜问题｜建议处置｜是否已写入仓库（本轮应为否）。
3. A1–A10 每条写通过或不通过，并给出文件与小节。读不到的写未核实。
4. 报告末尾写明：权威文本仍是 v0.3 S1；本轮未改运行代码；SC 未执行；未终稿确权；未开发授权。
5. 全文落到 docs/reviews/2026-12-01-gemini-review-semantic-publish-execution-reload-v03.md。不要覆盖 v0.1 那份报告。

现在开始：先读 v0.3，再下结论。不要实现。
```

---

## 2. 委托人收件检查

| 检查 | 通过标准 |
|---|---|
| 结论 | 三选一，没有「基本可以」 |
| 对象 | 报告写的是 v0.3，不是 v0.1 |
| 证据 | A1–A10 每条有文件或小节；未读到的标未核实 |
| 授权 | 报告没有把本轮写成终稿确权或开发授权 |
| 红线 | 没有把同名改过滤放过；没有把只写在 Schema Manifest 里的度量确认成已装载；没有要求把 60 秒改大 |
| 仓库 | `git status` 不出现 `webui/server` 或 `webui/src` 的实现改动 |
