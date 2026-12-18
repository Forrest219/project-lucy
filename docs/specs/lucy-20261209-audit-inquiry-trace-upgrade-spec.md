# 访问日志问询追踪升级 Spec（接入类别、筛选计数、结果形态、问询步骤时间线）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 访问日志问询追踪升级 Spec |
| 文档类型 / 版本 | Spec / v1.3.2（0.43 原合同 SC-01–SC-13 的开发补件；2026-12-18 Q1–Q6 口径裁决修订） |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Grok Build Agent） |
| 委托人 | xingchen |
| 基于材料 | 委托人 2026-12-09 提供的外部 Trace 系统截图（只作分类与交互参照，Lucy 不对接、不承担该系统）；[基线证据记录](../reviews/2026-12-09-inquiry-trace-baseline-evidence.md)；`webui/src/pages/admin/Audit.tsx`（问询记录与调用流水页签、筛选栏、问询详情抽屉、导出）、`webui/src/components/ApiDownloadLink.tsx`、`webui/src/lib/downloadApiFile.ts`、`webui/src/app/navigation.ts`、`webui/server/admin/audit.ts`、`audit-inquiry-serial.ts` 源码审计；`webui/docs/00-product-terminology-standard.md` 访问日志术语；REQ-0218 v1.2、REQ-0219 v1.1；[Codex 对抗评审记录](../reviews/2026-12-09-inquiry-trace-suite-codex-review.md) |
| 适用范围 | 治理方与运维方在访问日志页按接入类别与结果查找问询，并在问询详情中查看原话、追问链、每步入参、SQL 留痕与输出摘要 |
| 与既有 Spec 的关系 | 在 [调用链故事线 Spec](lucy-20261104-audit-call-storyline-spec.md) 与 [问询种类 Spec](lucy-20261102-audit-inquiry-kind-spec.md) 之上增强呈现；首屏性能以 [问询记录首屏 Spec](lucy-20261201-admin-audit-turns-first-page-spec.md) 测试台基线为准；视觉令牌与壳层归 [REQ-0214 UX/UI 全量统一](../backlog/entries/REQ-0214-lucy-0-45-ux-ui-unification.md)，本条只负责信息内容与交互行为；数据来源依赖 REQ-0218、REQ-0219；用量页不在本条改动 |
| 姊妹条目 | [REQ-0218 问询原文与追问采集](lucy-20261209-inquiry-question-capture-spec.md)；[REQ-0219 Lucy 输入输出完整留痕](lucy-20261209-lucy-io-full-record-spec.md) |
| 输出位置 | `docs/specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md` |
| 本次优化计划版本 | v0.45.0（仅本次新增后继设计；既有基础范围保留 v0.43.0） |
| 后继设计增量计划版本 | v0.45.0（仅 SC-14–SC-17 未授权后继提案；不随本批迁车） |
| 后继设计增量批次 | P1-C |
| 本次文档授权 | 2026-12-12 委托人批准 P0／P1 Spec 套件优化；仅设计与 CR，不实现、不构建镜像、不执行 UAT；原阶段、历史证据与独立授权保持 |

| 字段 | 内容 |
|---|---|
| 阶段 | S4.1 |
| 状态 | S4.1｜开发授权已获得（委托人 2026-12-09；交互评审 Q1–Q6 同次通过）；后端读模型／水位／facets／时间线与 `Audit.tsx` 主列表增强 UI（接入类别、形态快捷筛选、筛选计数、完整性提示、深链接提示）、`atu-fixtures.mjs`／`atu-suite-runner.mjs` 及前后端单测均已落地；2026-12-18 委托人确认 Q1–Q6 裁决（v1.3.2）：0.43 必做 15 项＝ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E，ATU-10 移出本版延至 v0.44／独立任务，夹具用 scale 档（不抬 target-10k）；2026-12-17 两个 run 记录仅作非验收参考记录，测试台 `ATU-v043` 2026-12-18 第三轮隔离栈执行：`expected.json`（117 场景＝113 必做＋4 非出口 PERF；15 必做用例，ATU-10 延至 v0.44／独立任务）与 resolved manifest 已补齐并独立审计 46/46 AUDIT_PASS（**AUDIT_PASS≠UAT PASS**；G1–G11 夹具缺口如实披露）；官方 seed 实写 185 行（60 turns／101 access_log／9 spans／9 trace_events／6 maintenance）；15 项必做 runner `--case all --strict` verdict=**BLOCKED**（exit 2：15 项全 BLOCKED、E1–E20 全 BLOCKED，缺 case-level 驱动证据）；scale 档 `uat:scale-baseline` 退出 0、7 天 `inferred_turns`=18,394、未抬 target-10k；不得 PASS，待补齐 case-level 驱动后严格重跑。（[第三轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-third-round/report.md)；第二轮（19,586）与首轮（19,773）同样全 BLOCKED，[第二轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-second-round/report.md)、[首轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-first-round/report.md)）导航提案仍须另确认；≠ 功能合同收口；≠ 可上线 |
| 关联需求 | [REQ-0220](../backlog/entries/REQ-0220-audit-inquiry-trace-upgrade.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261209-audit-inquiry-trace-upgrade-plan.md) |
| 测试台 | [UAT-SUITE-AUDIT-INQUIRY-TRACE-UPGRADE](../qa/uat/suites/audit-inquiry-trace-upgrade/suite.md) |
| 目标版本 | `v0.43.0`（2026-12-12 委托人计划迁入，见 [v0.43.0 范围单](../releases/v0.43.0-scope.md)） |

### 版本列车计划（2026-12-12，历史背景；现行阶段见上表 `S4.1`）

委托人计划将 REQ-0218／REQ-0219 未完成范围／REQ-0220 这批问询追踪能力迁入 `v0.43.0`。2026-12-12 当次登记只调整目标列车，原开发授权与 Q1–Q6 交互评审结论保持有效，不新增功能授权或导航授权；§7 导航提案不随迁车纳入授权。`v0.42.0` 范围尚未定稿，不构成随 0.42 交付的主张。

v1.3.2 是原 SC-01–SC-13 的可实施说明与验收补件，不新增 SC。附录 A 冻结共享读 DTO／API、读水位和有界失效处理；PR #125（`1804c98a`）已合入后端读模型、水位、facets 路由、成员代次、抽屉/步骤详情及导出 `maxId`/`X-Export-Max-Id` 代码；后续已合入 `Audit.tsx` 主列表增强 UI（`TraceFacetPanel`／`TraceCompletenessNotices`／`useTraceFacets` 已挂载）与 `atu-fixtures.mjs`／`atu-suite-runner.mjs`（见测试台开发交付附录），故障点与严格 UAT 执行仍**待补齐**。后继 0.45 的职责分授／敏感读取 SC-14–SC-17 保留为未授权提案，不进入本批实现或验收。

### 2026-12-18 收口口径裁决（v1.3.2，Q1–Q6 方案 A）

委托人 2026-12-18 确认 [Q1–Q6 裁决记录](../reviews/2026-12-18-req0218-req0220-closure-decisions.md) 全部推荐方案（A）：

- **本版必做 15 项**：ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E（E1–E20 元素清单派生汇总）；**ATU-10（首屏性能对比）移出本版**，延至 v0.44 或独立任务，不抬 target-10k。ATU-D（Dto 契约核对）与 ATU-E 只需小夹具与契约工件，保留在本版。
- **夹具档**：REQ-0220 用 **scale 档**（`uat:scale-baseline` 退出 0 且默认 7 天 `inferred_turns ≥ 10,000`），不抬 target-10k；REQ-0218 用 lean。
- **历史记录**：2026-12-17 `2026-12-17-v043-atu-subset-real` 与 `2026-12-17-v043-wave3-day0-and-atu-checkpoint` 仅作非验收参考记录（占位摘要、非严格证据，不构成验收证据）；`ATU-v043` 2026-12-18 第三轮隔离栈执行已补齐 expected／resolved 并独立审计 46/46 AUDIT_PASS，但 15 项必做仍全 BLOCKED（G1–G11 夹具缺口，无 case-level 驱动证据；[第三轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-third-round/report.md)；第二轮（19,586）与首轮（19,773）同样全 BLOCKED，[第二轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-second-round/report.md)、[首轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-first-round/report.md)），正式跑次须用真实 resolved manifest 与逐案证据。
- **执行前置**：候选统一 `v0.43.0` @ `f55b9b68` 的真实镜像 digest（`sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`）；改前 Base 已冻结并登记（`v0.42.3` @ `cdca3651`，`sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3`，见[Q5 镜像冻结记录](../reviews/2026-12-18-req0218-req0220-image-freeze.md)）；测试基建按 Q3 清单一次性批量授权（仅隔离 compose 项目／卷、故障默认关闭并回合法正控）；IQC-12 真实宿主固定本机 mcode cli 0.8.8（Base／候选同宿主同模型）。

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方与运维方在 `/admin/audit` 能按接入类别筛选问询与调用，有限取值的筛选项旁显示计数，问询记录可用四个结果形态快捷筛选直达排查入口；打开问询详情即可看到用户原话（或诚实的未上报标注）、追问链，以及每一步的执行参数、各次尝试、SQL 留痕与输出摘要；页面分别明示当前写入健康、所选范围内的历史缺口与辅助记录淘汰，调用导出有后续页时提示并可下载下一页；全程只读、不展示任何结果数据值，不改导航 IA。
- 本条出口：SC-01–SC-13；测试台 `UAT-SUITE-AUDIT-INQUIRY-TRACE-UPGRADE`。
- 不在本条出口：原话与追问的采集（归 REQ-0218）；入参、SQL、输出摘要、交付终态与对账的记录（归 REQ-0219）；§7 导航提案（须委托人独立确认）；用量页、调用监控与总览页改动；视觉令牌与全局壳层（归 REQ-0214）；SQL 重新执行、结果预览或任何数据值展示；问数性能主张；可上线。
- 上线关系：本条收口不表示可上线

## 1. 背景与问题

样本数字见 [基线证据记录](../reviews/2026-12-09-inquiry-trace-baseline-evidence.md)，只代表该样本。

| 编号 | 现状 | 依据 |
|---|---|---|
| UI-1 | 问询列表把交互问询、自动化管道与探针混在一起；现有「来源类型」区分用户原始问询与系统推断问询，「调用来源」区分调试台与 Agent 接入，都不能按接入方式分开 | `Audit.tsx` 筛选栏；术语标准访问日志节；证据 E-05、E-06 |
| UI-2 | 筛选栏已有来源类型、问询种类、调用来源、访问等级等下拉与若干文本输入，但没有取值计数 | `Audit.tsx` 筛选栏 |
| UI-3 | 问询详情没有原话（样本中全部未上报）；调用链只显示动作与结果，看不到完整入参、失败 SQL 与返回列结构 | `Audit.tsx` 问询详情抽屉；证据 E-02、E-13 |
| UI-4 | 排查价值高的形态没有入口；样本离线统计的近似分布见证据 E-17、E-18（未按本条 D4 口径重算） | 证据 E-17、E-18 |
| UI-5 | 调用导出有续页游标，但页面下载只取首页且不提示；`downloadApiFile` 不把响应头交回调用方；写入失败与对账缺口不可见；孤儿推断问询被当成问询展示 | `admin/audit.ts` 导出；`ApiDownloadLink.tsx`；`downloadApiFile.ts`；`seed-scale-audit-rows.mjs` 清理 |

## 2. 设计决策

| 编号 | 决策 | 说明 |
|---|---|---|
| D1 | 现有筛选不变 | 「来源类型」（仅问询记录）、「问询种类」、「调用来源」（仅调用流水）、「访问等级」的选项、地址参数与语义保持不变；客户端、Agent、数据表等文本筛选保留 |
| D2 | 接入类别筛选 | 两个页签各新增「接入类别」：全部／交互式／集成／探针／未分类，地址参数 `accessClass`。问询记录按问询级类别、默认交互式（O1 已裁决）；调用流水按调用级类别、默认全部（REQ-0218 D15）。问询记录列表上方写明「另有集成 N 条、探针 M 条、未分类 K 条未显示」，一键切到全部 |
| D3 | 筛选计数 | 只为有限取值的筛选项显示计数：接入类别、结果类别、工具、原文状态（已上报／未上报／未存储）、是否截断、SQL 是否发往数据库、执行结果、交付终态。列表返回后携带附录 A 的 `readToken` 发起单项 facets 读取；计数按同水位下当前其他筛选计算，异步、单项限时 2 秒，超时或失败只在该项旁提示。列表先显示并可操作，计数随后填入；旧请求代次丢弃。水位失效只允许整轮自动刷新一次，再冲突则保留列表可操作、计数标不可用并提供手动刷新；不循环重试、不换入较新计数冒充一致。列表失败时本轮不发计数请求 |
| D4 | 结果形态与同水位读取 | 只在问询记录提供四个单选快捷筛选；一条问询可同时带多个形态标签。范围为该问询全部查数类调用（`lucy_query`、`lucy_certified_route`、`lucy_report_template`），不受调用级筛选与时间范围截断，按（入口接收时间，`access_log.id`）排序。**先失败后成功**：最后一次成功、此前至少一次错误或拒绝；**全部失败**：至少一次且全部错误或拒绝；**预算终止**：最后一次为预算终止；**截断交付**：至少一次成功、截断且交付终态 `delivered`，`pending` 不计入；无查数调用则无标签。附录 A 冻结有界标量水位：调用／问询／账本上界、安全投影游标、首次业务时刻、同 boot 在途序号和成员代次。分页成员、`total`、`hiddenCounts` 必须在列表的**同一只读事务**内由同一基集算出；facets／翻页按原水位重算。问询接入类别从上界内关联调用及不可变基础类别推导，禁止读取会被后来 probe 覆盖的当前物化类别或当前累计计数。迟到调用／投影、新账本／在途事件与时间推进不倒灌旧水位；删除、旧归属回填与推断问询重建使旧水位可检出失效。列表行与形态／类别聚合读取审计投影，必要账本事实通过既有 SecurityStore 的 operation 索引／seq 主键短只读 snapshot 有界读取，审计候选与 live 历史按小时范围定位；禁止写 `security.sqlite`、全窗 JSON 扫描、Node 物化全窗成员、跨请求事务及无界快照 |
| D5 | 问询显示与跳转 | 用户可见处显示「问询 ID」（`audit-inquiry-serial.ts` 的数字序号）；抽屉与问询 CSV 保留关联键；地址参数与内部跳转使用关联键（含 REQ-0218 的 `lucy_rec_` 键）。追问链显示「追问自：问询 ID N」与后续追问；关系未声明写「同会话前序：问询 ID N（关系未声明）」；前序仍在库时可跳转；前序已被清理只显示写入时的前序问询 ID 快照（REQ-0218 D9）与「前序已过期」，不提供跳转 |
| D6 | 问询详情：原话 | 抽屉顶部展示原话全文（保留换行与空白）或「未上报问询原文」；原文未存储（预览开关关闭）写「原文未存储（预览开关关闭）」；被截断写明原始长度；显示来源徽章、问询种类与接入类别 |
| D7 | 步骤时间线 | 沿用调用链故事线，每步可展开：执行参数、各次尝试（目标、发出时间、参数、结果；或「未调用上游」）、SQL 留痕（SQL 文本或缺失原因、是否发往数据库、执行结果三项分列）、输出摘要（列名与类型、返回行数、截断与上限、字节数、交付终态、错误文本或外部文本占位、下一步提示）。SQL 可复制、不可执行。输出摘要上方按交付终态（REQ-0219 §2.3、D10）给出提示，不把未确认写成未收到：①「客户端未收到以下内容（处理方准备的响应）」只用于 `failed` 且原因码属于「交给传输层之前结束」一组：`response_too_large`、`response_timeout`、`audit_prepare_failed`、`authorization_revoked`、`authorization_revoked_after_prepare`、`response_ended_externally`、`client_closed`、`client_closed_before_send`，以及订阅与握手一侧的 `subscription_admission_revoked`、`subscription_upstream_unavailable`、`handshake_blocked_at_send`、`handshake_send_failed`；②「交付未确认完成，以下为处理方准备的响应」用于发送中断开（`client_closed_before_finish`、`subscription_closed_before_finish`）、上述两组之外的其他 `failed` 原因码、`interrupted` 与 `unknown`（`no_terminal`）；③「交付终态待定（在途或投影未追平）」用于 `pending`；④ `delivered`、`unknown`（`legacy`）与 `unknown`（`admission_direct_write`）不显示提示。各类都附交付终态与原因码；原因码分组按源码锁定（Plan 步骤 5）。任何位置都不展示结果单元格值 |
| D8 | 调用流水行展开 | 使用与 D7 相同的步骤详情；有问询的行可跳到所属问询并打开抽屉 |
| D9 | 记录完整性三类 | 读 REQ-0219：**当前写入健康**（最近 15 分钟有投影写入失败时提示次数，恢复后消失）；**历史缺口**（所选范围相交的整点小时窗口中，已结算窗口的漏记、重复、缺终态条数，另列「仅补元数据」条数，补记不清除后者；对账按整点小时汇总，提示写明实际统计的小时起止，不按任意起止裁剪；未结算窗口逐段列出时段与原因：「在途长连接」或「投影未追平」，较早窗口未结算而较新窗口已结算时分别显示）；**辅助记录淘汰**（维护日志在所选范围内记录过 `trace_events` 提前淘汰时，显示被淘汰的时间区间与条数，与实例启用时长无关；没有淘汰记录时不提示）。三类都没有时不显示 |
| D10 | 只读与权限 | 页面全部操作只读；完整入参、SQL 与原话沿用访问日志现有读权限（REQ-0219 O1 已裁决） |
| D11 | 导出后续页 | 页内点击调用导出时，先把当前筛选冻结为快照：相对时间范围换算为绝对的 `since`／`until`（`until` 取点击时刻），快照与一个递增的请求代次绑定。读取现有响应头：有续页游标即提示「已导出 N 条（达到每页上限），还有后续记录」并提供「下载下一页」（secondary），N 取行数响应头；无游标不提示。响应返回时代次已不是当前代次（期间筛选已改变或已再次点击）则丢弃，不出现提示；筛选改变时清除提示；「下载下一页」始终用快照筛选与游标。为此 `downloadApiFile` 向调用方返回这两个响应头。文件超过大文件阈值时，现有逻辑取消首个响应正文并由浏览器用同一地址再次请求；因快照的 `until` 已冻结，两次请求得到同一批行，页面在取消前读取的响应头仍然有效，同样给出续页提示与「下载下一页」，另写一句「文件较大，已交由浏览器下载」。续页游标按（时间，事件 ID）续接，同一时刻超过每页上限的记录也能逐页导完。调用流水异步写入，首次与二次请求之间可能落入时间早于 `until` 的迟到行，为此导出接口新增可选参数 `maxId`：首个响应返回 `X-Export-Max-Id`（按 REQ-0260 codename-freeze 门禁定名，PR #125 `bdf56077` 已落地；原草案曾写作 `X-Lucy-Export-Max-Id`）（本次查询时 `access_log.id` 上限），大文件二次请求与「下载下一页」都携带它，查询加 `id ≤ maxId`；该参数不改文件格式与列。浏览器原生下载（新标签页打开、另存链接）不经页面，不提示。导出范围、文件名与内容不变；问询 CSV 不分页，不提示 |
| D12 | 历史兼容 | REQ-0218、REQ-0219 上线前的行缺新字段时显示「改造前记录，未采集」；接入类别为未分类；旧行的错误文本按现状显示并标注「改造前记录」（REQ-0219 D11：旧行在所有出口保持现状），新行才按外部文本占位；孤儿推断问询按 REQ-0219 清理后不再出现 |
| D13 | 深链接直达 | 现有地址参数不改义。`turnId`（数字问询 ID，或 `lucy_`／`lucy_rec_`／`inf_` 关联键）：切到问询记录页签，按 ID 直接读取并打开该问询抽屉，不依赖它是否在当前列表中；`eventId`（`access_log.id`）：切到调用流水页签，列表仍按现有语义筛选，同时按精确 ID 定位目标行并展开，行内提供跳到所属问询的入口，未归属问询时写明「未归属问询」。链接中的 `view`／`tab` 与直达目标冲突时以直达目标为准；两种链接都无视默认接入类别；目标不在当前列表（时间、访问等级、协议调用等其他筛选所致）时，列表上方写明「已按链接直达，当前筛选未包含该记录」并提供「清除筛选」；目标已过期或不存在时写明「记录已过期或不存在」。以上情形均在列表上方说明已临时显示全部接入类别 |
| D14 | 性能预算 | 在 `UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE` 同一规模档条件（默认 7 天推断问询 ≥ 10,000）下：同工作量对比（接入类别选「全部」）改前与改后首屏，浏览器进页与 API 的 p50 均不劣于改前 20%；新默认首访另记并满足同一上限；筛选计数 p50 ≤ 3,000 ms 且不阻塞首屏；抽屉到步骤列表可见 p50 ≤ 1,000 ms；单步展开 p50 ≤ 500 ms。浏览器耗时与 API 耗时分列 |

## 3. 核心流程（伪代码）

```text
GET turns(filters, accessClass = "interactive" default, shape?, readToken?):
  authenticate_by_existing_guard()                                          # token 不是权限
  normalize_absolute_time_and_filters()
  in one audit-db read transaction:
    wm = verify_token_or_capture_scalar_bounds_without_await(readToken, subject, boot, filters)
    check_membership_generation(wm)                                        # 失效则 409，不偷偷换水位
    check_live_history_floor_and_monotonic_deadline(wm)                     # 历史不足409，能力缺失503
    calls = SQL facts where id <= wm.maxCallId
    turns = SQL inquiries where inquiry_no <= wm.maxInquiryNo
    ledger = bounded_ledger_snapshot(operation/seq indexes, seq <= wm.maxLedgerSeq)
    live = registry_members_at(wm.liveReadSeq)                              # startSeq <= seq < endSeq
    base = derive_turns_as_of(turns, calls, ledger, live, wm.sopCursor, wm.asOfNow)
    # windowSettled uses frozen asOfNow/window+15m/ledger/cursor/live, never mutable cached state
    # accessClass = any probe within bound ? probe : immutable base class
    # legacy/no known base = unclassified; changes after wm cannot overwrite it
    page, total, hidden = SQL_page_count_hidden(base, filters)               # 三者同事务、同基集
  return existing_envelope_plus_traceRead(page, total, hidden, wm,
                                         completeness_with_own_observed_at(filters.time))

GET /api/admin/audit/facets(view, facet, filters, readToken):                 # 待实现；单项请求
  authenticate_by_existing_guard()
  in one audit-db read transaction:
    wm = verify_token(readToken, subject, boot, filters); check_membership_generation(wm)
    check_live_history_floor_and_monotonic_deadline(wm)
    counts = SQL_group_by(facet, same_as_of_base(wm), filters minus facet) within 2 s
  on timeout/read failure: return facet_unavailable()                        # 不把错误当 0
  return { facet, counts, readToken }

shape_tags(turn):                                                            # D4
  q = query_tier_calls(turn) where id <= wm.maxCallId ordered by (received_at, event_id)   # 不受调用级筛选影响
  if q is empty: return {}
  kind = c -> "ok" | "failed" | "budget_stop"
  tags = {}
  if kind(last(q)) == "ok" and any(kind(c) == "failed" for c in q[:-1]): add "fail_then_ok"
  if all(kind(c) == "failed" for c in q): add "all_failed"
  if kind(last(q)) == "budget_stop": add "budget_stop"
  if any(kind(c) == "ok" and c.truncated and sop_as_of(c, min(wm.maxLedgerSeq, wm.sopCursor)).state == "delivered" for c in q): add "truncated_delivery"   # 从有界事件按原merge折叠，不读取被覆盖的当前SOP状态
  return tags

completeness(range):                                                         # D9
  current  = health.failures(last 15 min)
  windows  = reconcile_results(range)
  hours    = whole_hours_intersecting(range)                                 # 写明实际统计的小时起止
  gaps     = sum(settled.missing + settled.duplicate + settled.no_terminal over hours)
  meta     = sum(settled.metadata_only over hours)
  pending  = [(w.start, w.end, w.reason) for w in hours if w.state == "pending"]   # 逐段列出
  eviction = maintenance_log.trace_evictions(range)                          # 区间与条数
  return { current, gaps, meta, pending, eviction }

render drawer(turn):
  header = text | "原文未存储（预览开关关闭）" | "未上报问询原文"            # D6
  chain  = follow_up_links(turn) shown by 问询 ID, jumpable if prev exists; "前序已过期" + prev_inquiry_no (no link) if purged   # D5
  on expand(step):                                                           # D7/D8
    show args_exec, attempts | "未调用上游",
         sql_text | missing_reason, sql_sent, sql_exec,
         output_summary(columns, row_count, truncated, cap, bytes, delivery, error | placeholder, next_step)
    notice = delivery_notice(delivery.state, delivery.reason)              # D7：未收到／未确认完成／待定／不提示
    if notice: label(notice, delivery.state, delivery.reason)
    missing new field on legacy rows -> "改造前记录，未采集"                  # D12
    never render result cells

on in-page call export():                                                   # D11
  snap = freeze(filters, until = now); gen = ++export_generation
  r = downloadApiFile(url(snap))                                             # 取消正文前已读到续页、行数与 maxId 响应头
                                                                             # 大文件二次请求地址带 maxId
  if gen != export_generation: return                                        # 过期响应丢弃
  if r.nextCursor:
    notice(rows = r.rowCount, large = r.native); offer secondary "下载下一页"(snap, r.nextCursor, r.maxId)
  else if r.native: notice("文件较大，已交由浏览器下载")
on filters change: export_generation++; clear notice
```

## 4. 验收

夹具与独立判据见测试台套件；判据不使用被测筛选、计数或对账接口作真值。

| ID | 可观察结果 |
|---|---|
| SC-01 | 首访问询记录默认交互式，未显示条数与夹具清单一致；切到全部后总数等于各类之和；调用流水默认全部；混合问询在问询记录按问询级、在调用流水按调用级出现，与清单一致；现有来源类型、问询种类、调用来源筛选行为与改前一致；地址参数在新标签页打开后筛选一致 |
| SC-02 | 各有限取值筛选的计数与夹具清单逐取值一致；组合筛选后列表与计数一致；列表、total、hiddenCounts 必须同水位。列表返回后向同问询追加 probe，旧 token 的类别／计数不变，刷新后该问询转 probe，四类 hiddenCounts 与总数同步；并验证零关联调用的 reported 行只用不可变基础类别、legacy=null 为未分类。单项计数超时只该项不可用；恢复后恢复。延迟期间改筛选，旧响应不能覆盖新轮。清理／旧归属变更使 token 返回 409；普通追加／关闭在途／迟到终态在历史覆盖内不失效。未来 live／账本事件不进入旧水位；历史容量驱逐命中旧水位时明确 409，不以空 live 返回假计数。并发 409 只触发一次整轮刷新，第二次冲突停止自动重试并保留列表与合法问数；非法／超长／过期／主体及过滤不符的 token 按附录 A 拒绝，TTL120s 用同 boot 单调钟、wall clock 跳变不能延寿；默认组合进程 adapter 正控、adapter 缺失503局部回退均验证，token 不能绕过原鉴权 |
| SC-03 | 夹具覆盖：先失败后成功、全部失败、最后一次预算终止、预算耗尽后续成功、只有权限拒绝、只有数据库执行失败、成功且截断且交付终态为 `delivered`、成功且截断但交付终态为 `failed`、成功且截断且交付终态为 `pending`、同一接收时间两次调用、跨时间范围的问询，各至少 2 条。四个快捷筛选集合与清单逐一相等；跨页成员、total、hiddenCounts、同屏计数同水位。列表后、计数前到达较新 delivered 投影，旧 token 不纳入；刷新后一起变化；无调用追加的迟到投影不导致 generation 失效，delivered 不逆转。保持同 SOP cursor，分别在列表后正常关闭在途／无终态关闭，以及跨过窗口末+15m，旧 token 的交付终态／集合／各计数均不默变，刷新后按新水位解释；新账本／live 事件同理。history overflow、120s期限或 boot 改变只能按附录 A 显式409；无循环恢复。列表后清理命中行或重建旧 inferred 归属，旧 token 409 且不得返回旧 total 配缺行 page；一次刷新后成员／各计数重新一致；连续变更按 SC-02 停止自动刷新。当前健康与历史对账／淘汰的 observedAt 分列，不冒充同水位实时数 |
| SC-04 | 抽屉顶部：已上报显示原话全文（含换行与连续空格）；未上报、原文未存储、截断分别如实标注；追问与关系未声明按 D5 显示且可跳转到仍在库的前序；前序已过期只显示文字、无跳转；显示的是问询 ID；前序已被清理时显示写入时的前序问询 ID 快照 |
| SC-05 | 展开成功、数据库执行失败、被拒、会话恢复重发四类查数步骤，执行参数、各次尝试、SQL 留痕三项与输出摘要与夹具写入值一致；新行的外部错误文本显示为占位，改造前行的错误文本按现状显示并标注「改造前记录」；SQL 可复制；整页文本与网络响应中检索不到夹具哨兵单元格值；提交门改发错误的一步写明「客户端未收到以下内容（处理方准备的响应）」与原因；发送中断开的一步写「交付未确认完成」；`pending` 的一步写「交付终态待定」；准入拒绝直接写出与改造前行不显示提示 |
| SC-06 | 调用流水行展开与抽屉中同一步骤内容一致；可跳到所属问询并打开抽屉 |
| SC-07 | 用独立缺口清单核对：① 注入当前写入失败，当前健康提示出现，恢复后 15 分钟内消失；② 历史漏记在恢复后仍显示；补记后漏记数清零、「仅补元数据」显示补记条数；③ 未结算窗口逐段列出时段与原因：构造「较早小时因在途长连接未结算、中间小时已结算、所选范围只覆盖部分小时且该小时有补记」，提示中的小时起止、各段原因与条数与清单一致；④ 没有淘汰记录时不出现淘汰提示；⑤ 发生 `trace_events` 提前淘汰时（含实例启用不足一年即触顶的情形）显示区间与条数 |
| SC-08 | 调用导出每页上限 N、数据 N+1 条：页内点击后出现提示与「下载下一页」，下一页文件只含第 N+1 条；数据恰好 N 条不提示；提示出现后改变筛选，提示消失；点击后、响应返回前改变筛选，旧响应不出现提示；超过大文件阈值且有后续页时，续页提示与「文件较大」同时出现，下一页只含后续行；超过阈值而无后续页时只出现「文件较大」；同一时刻超过每页上限的记录可逐页导完、无重无漏；用改前写入并冻结的旧行，文件名模式与文件体与改前一致；大文件首次与二次请求之间写入时间早于 `until` 的迟到行，不进入本次文件与续页 |
| SC-09 | 改造前写入的问询与调用打开后缺失字段显示「改造前记录，未采集」，无空白、无报错，接入类别为未分类；列表中不出现没有任何调用的孤儿推断问询 |
| SC-10 | 在 `UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE` 同一规模档条件下（夹具另含长原话、宽入参与各接入类别），按 D14 分列记录浏览器与 API 耗时：同工作量改前／改后对比与新默认首访分别判定；另测选定「截断交付」形态的首屏及其筛选计数，按 D14 首屏与计数上限判定 |
| SC-11 | 页面操作不产生写请求（网络面板核对）；在列表加载、筛选计数、抽屉展开、导出与 REQ-0219 清理并发进行时，并行纯 MCP 问数全部成交（本条不主张问数性能） |
| SC-12 | SQL、入参 JSON、表名、字段名、工具名、问询 ID、关联键、调用链路 ID 节点带翻译防御；先确认 Chrome 整页翻译已把一段普通中文说明译成英文（正控），再核对上述节点保持原文 |
| SC-13 | 运维方集成排障找回：两条集成会话问询（关联键分别为 `lucy_` 与 `lucy_rec_`）各用关联键与数字问询 ID 的 `turnId` 链接打开抽屉，另有一条 `inf_` 链接；链接带冲突的 `tab` 与不含目标的时间范围时仍直达，并写明「当前筛选未包含该记录」；用 `eventId` 链接进入时切到调用流水、按精确 ID 展开目标行（存在 ID 前缀相同的其他事件），可跳到所属问询；未归属事件写明「未归属问询」；已删除目标写明「记录已过期或不存在」；均提示已临时显示全部接入类别 |

## 5. 受影响画像

> 事实源：[user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面与报告面：不进入访问日志 | 问数面：页面只读，与清理并发时问数照常。报告面：未触碰（Live Report 不经访问日志） | P1·问数面 ＝／P1·报告面 ＝ | 问数面：SC-11；报告面：未触碰 Live Report 路由 | — |
| P2 治理方 | 语义口径面：看不到用户问了什么、失败时发了什么 SQL；权限授权面：被拒调用只见拒绝码 | 语义口径面：原话、追问链、每步 SQL 留痕可见，有限取值筛选有计数与四个快捷入口。权限授权面：被拒步骤可见完整入参与拒绝类别 | P2·语义口径面 ↑／P2·权限授权面 ↑ | 语义口径面：SC-02–SC-04；权限授权面：SC-05 | — |
| P3 运维方 | 运行观察面：问询记录默认显示全部；写入失败、对账缺口与导出续页不可见。交付运维面：不涉及 | 运行观察面：默认只显示交互式，看集成问询要多一步；完整性三类提示与导出续页。交付运维面：未触碰（无迁移，读 REQ-0218／0219 字段） | P3·运行观察面 ↓／P3·交付运维面 ＝ | 运行观察面：SC-01、SC-07、SC-08、SC-13；交付运维面：本条不含存储迁移 | 常驻未显示条数与一键切换全部；深链接与调用流水跳转直达，不受默认筛选影响（SC-01、SC-13） |
| P4 管理层 | 口径质量面与业务结果面：用量页指标 | 未触碰：用量页与指标口径不在本条改动 | P4·口径质量面 ＝／P4·业务结果面 ＝ | 本条不改 `/admin/usage` 与指标计算 | — |

触发最差口径：P3·运行观察面判为下降，补偿路径挂 SC-01、SC-13。

## 6. 第一性原理检查

| # | 问题 | 回答 |
|---|---|---|
| 1 | 生效后最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。页面只读，问数路径不经过本条；并发场景见 SC-11 |
| 2 | 若增加拒绝／门禁，逃生路径是否可执行并纳入必做 UAT？ | 不增加门禁。默认接入类别可一键切回全部，深链接直达（SC-01、SC-13） |
| 3 | 验收是否同时覆盖「约束生效」与「合法路径成交」？ | 是。SC-05 验证不展示数据，SC-11 验证问数照常 |
| 4 | 是否避免把宿主缺席记成用例前置 BLOCKED？ | 夹具用纯 MCP 脚本构造；浏览器用本机前台 Chrome |

## 7. 导航

本条不增删改一级分组、二级菜单项或页内分页 Tab，不改默认 Tab，不触发导航 IA 独立确认。接入类别与结果形态是页内筛选，不是分页 Tab。

以下为提案，未经委托人对清单独立确认前不得实现，也不进入本条出口；另需与 REQ-0214「冻结现有 IA」的约束一并裁决：

| 提案 | 内容 | 涉及路由与分组 | 受影响画像 |
|---|---|---|---|
| NAV-P1 | 二级菜单「访问日志」更名为「问询追踪」 | `/admin/audit`，一级分组「访问治理」不变 | P2、P3（菜单名变化，需更新操作说明） |
| NAV-P2 | 访问日志增加页内 Tab「会话」，按会话组织集成与探针 | `/admin/audit` 新增 Tab，默认 Tab 不变 | P3·运行观察面 |
| NAV-P3 | 「调用监控」并入访问日志 | `/ops/calls` 改为重定向到 `/admin/audit`；一级分组「运行状态」减少「调用监控」一项 | P3·运行观察面 |

## 8. 待决策

| 编号 | 问题 | 起草默认 | 影响 |
|---|---|---|---|
| O1 | 问询记录默认接入类别 | **已裁决（2026-12-09）**：交互式 | D2、SC-01、P3·运行观察面 |
| O2 | D14 性能预算 | **定稿（2026-12-09）**：首屏不劣于改前 20%，其余按表；规模档测程另含选定结果形态及其计数 | SC-10 |
| O3 | 完整入参、SQL 与原话的查看权限 | **已裁决（2026-12-09）**：沿用访问日志现有读权限（同 REQ-0219 O1） | D10 |
| O4 | §7 导航提案是否推进 | **定稿（2026-12-09）**：本条不推进，原留待 0.45 范围取舍与 REQ-0214 IA 冻结一并决定。2026-12-12 计划迁车不包含本提案；推进前仍须委托人针对导航清单独立确认 | §7 |

## 交互合同

- 路由：/admin/audit
- 基准页：/admin/agents
- 一件事：让治理方和运维方按接入类别与结果快速找到一次问询，并在一个抽屉里看清用户原话、每一步做了什么、发出的 SQL 和返回了什么
- 状态：首访：问询记录默认显示交互式问询，上方写明未显示的其他接入类别条数；空：所选时间范围内没有任何问询时说明当前范围无记录并提示调整时间范围；加载：列表、筛选计数与抽屉步骤分别显示行内加载提示，筛选计数加载不阻塞列表；错误：列表接口失败时在列表区说明原因并保留筛选条件，单个筛选计数或单步详情失败只在该处提示；0 条：筛选或快捷筛选无匹配时写明「没有符合筛选条件的问询」并提供清除筛选，与时间范围内无记录区分；成功：列表、计数与抽屉内容按筛选显示，筛选写入地址可分享；部分：当前写入健康异常、历史缺口、仅补元数据、待结算、辅助记录淘汰、导出有后续页、改造前记录缺字段或筛选计数不可用时分别明示数量与原因
- 主动作：页头不新增按钮，沿用现有动作组且至多 1 个 primary；抽屉内「复制 SQL」与导出提示中的「下载下一页」为 secondary；不做：不展示结果数据值、不提供 SQL 重新执行、不在页面写入或修改任何记录、不新增侧栏菜单或页内分页 Tab、不改变导出范围与文件名
- 决定信息：接入类别与未显示条数、筛选取值计数、结果形态、问询 ID、原话或未上报与未存储标注、追问关系、每步尝试与 SQL 留痕三项、输出摘要中的截断与上限、交付终态、记录完整性三类提示、导出后续页提示
- 术语：沿用已登记的访问日志术语，本条新增术语见 Terminology Compliance
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定；接入类别、来源类型、问询种类、来源徽章四者正交展示，SQL 留痕三项与结果类别分列，当前写入健康、历史缺口与辅助记录淘汰分开展示

## 元素清单

- E1｜/admin/audit｜首访｜问询记录列表与列表上方说明｜默认显示交互式问询，写明另有集成、探针、未分类各多少条未显示
- E2｜/admin/audit｜空｜问询记录列表区｜时间范围内无任何问询时说明当前范围无记录，并提示调整时间范围
- E3｜/admin/audit｜加载｜列表区、筛选计数与问询详情抽屉｜各区独立显示行内加载提示；列表先返回并可操作，计数随后携带同一读水位返回或单项超时降级；列表刷新或筛选改变时旧一轮计数响应丢弃，不覆盖新一轮结果
- E4｜/admin/audit｜错误｜列表区、筛选计数与步骤详情｜列表失败时说明原因并保留筛选；单个计数或单步详情失败只在该处提示
- E5｜/admin/audit｜0 条｜问询记录与调用流水列表区｜筛选无匹配时，问询记录显示「没有符合筛选条件的问询」、调用流水显示「没有符合筛选条件的调用」，均提供清除筛选入口，不与无记录混淆
- E6｜/admin/audit｜成功｜列表、筛选计数与问询详情抽屉｜列表与计数按筛选一致显示，筛选写入地址，新标签页打开结果一致
- E7｜/admin/audit｜部分｜列表上方提示区与抽屉字段｜当前写入健康、历史缺口、仅补元数据、待结算、辅助记录淘汰、导出后续页、改造前记录与计数不可用分别写明数量与原因
- E8｜/admin/audit｜主动作｜页头动作区、抽屉操作区与导出提示｜页头不新增按钮且至多 1 个 primary；复制 SQL 与下载下一页为 secondary，无执行类按钮
- E9｜/admin/audit｜决定信息｜问询详情抽屉顶部与步骤展开区｜展示问询 ID、原话或标注、追问关系、尝试与 SQL 留痕三项、截断与上限、交付终态
- E10｜/admin/audit｜接入类别筛选｜筛选栏｜全部、交互式、集成、探针、未分类可切换，问询记录默认交互式，调用流水默认全部，与现有来源类型和调用来源并存
- E11｜/admin/audit｜筛选计数｜筛选栏与高级筛选区｜有限取值的筛选项列出取值与计数，组合后与列表一致
- E12｜/admin/audit｜结果形态快捷筛选｜问询记录筛选栏｜四项单选，命中与服务端口径一致，列表行可显示多个形态标签
- E13｜/admin/audit｜追问链｜问询详情抽屉顶部｜显示追问自与后续追问的问询 ID，可跳转；关系未声明或前序已过期时如实标注
- E14｜/admin/audit｜步骤 SQL 留痕｜问询详情步骤展开区｜显示 SQL 或缺失原因、是否发往数据库与执行结果，SQL 可复制不可执行
- E15｜/admin/audit｜步骤输出摘要｜问询详情步骤展开区｜显示列名与类型、行数、截断与上限、字节数、交付终态、错误文本或占位与下一步提示，不含数据值
- E16｜/admin/audit｜调用流水行展开｜调用流水列表｜展开内容与抽屉同一步骤一致，可跳到所属问询
- E17｜/admin/audit｜记录完整性提示｜列表上方提示区｜当前写入健康、历史缺口与辅助记录淘汰三类分开出现，都没有时不显示
- E18｜/admin/audit｜导出后续页提示｜页头下方提示区｜页内导出有后续页时写明已导出条数并提供下载下一页；大文件改由浏览器下载时另写「文件较大，已交由浏览器下载」；无后续页时只在大文件情形出现该句；筛选已改变或响应已过期时不出现
- E19｜/admin/audit｜深链接直达｜列表上方说明、问询详情抽屉与调用流水行｜`turnId` 链接切到问询记录并打开抽屉，`eventId` 链接切到调用流水并按精确 ID 展开该行、可跳到所属问询；目标不在当前列表或已过期时分别说明；均说明已临时显示全部接入类别
- E20｜/admin/audit｜步骤尝试记录｜问询详情步骤展开区｜显示每次尝试的目标、发出时间与结果，或未调用上游

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| 英文 | 中文主术语 | 禁用 | 说明 |
|---|---|---|---|
| Result Shape | 结果形态 | 质量标签、问题类型 | 问询级标签：先失败后成功／全部失败／预算终止／截断交付；可多标签，快捷筛选单选 |
| Facet Count | 筛选计数 | 统计、热度 | 有限取值筛选项旁的条数，按当前其他筛选条件计算 |
| Legacy Record | 改造前记录 | 旧数据、脏数据 | REQ-0218／REQ-0219 上线前写入、缺少新字段的行 |
| Current Write Health | 当前写入健康 | 审计健康（混用） | 最近 15 分钟的投影写入失败次数 |
| Historical Gap | 历史缺口 | 数据缺失 | 所选范围内已结算窗口对账得出的漏记、重复与缺终态 |
| Metadata-only Backfill | 仅补元数据 | 已修复、已补齐 | 漏记后只按入口账本补回的行，内容不完整 |
| Auxiliary Eviction | 辅助记录淘汰 | 保留期不足 | `trace_events` 因容量上限提前淘汰的时间区间与条数 |

接入类别、追问、关系未声明、采集路径见 REQ-0218；SQL 留痕、输出摘要、交付终态、记录完整性见 REQ-0219。现有「送达状态」（`delivery_status` 四值）不改义，本页不以该名称展示新读数。现有「来源类型」「调用来源」「问询 ID」「关联键」沿用术语标准，不改义。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/11-components-data-grid.md`
- `webui/docs/design-system/14-components-filter-input.md`
- `webui/docs/design-system/15-components-overlay.md`
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/25-new-page-blueprint.md`

### What This Change Follows

- 按改版页蓝图：不新增页面与布局模式；筛选计数复用筛选输入组件与既有高级筛选区，问询详情复用现有抽屉与调用链故事线。
- 按钮规范 §3：页头不新增按钮；抽屉与提示中的按钮为 secondary。
- 状态模式：加载、错误、0 条与部分可用分区展示，不用整页阻断。
- SQL、JSON、表名、字段名、工具名与各类 ID 节点带 `translate="no"` 与 `notranslate`。

### Exceptions (If Any)

- None

### Follow-up Needed

- 视觉令牌与壳层随 REQ-0214 统一调整，本条不先行改视觉。

## 附录 A：0.43 共享读 API／DTO 冻结（v1.3.1，待实现）

本附录是原 SC-01–SC-13 的服务端、前端与夹具共同合同。2026-12-12 只读核对了 `server/admin/audit.ts` 的现有调用列表、问询列表、问询详情和 CSV 路由，以及 `src/lib/types.ts` 的 `AuditResponse`／`AuditTurnsResponse`／`AuditTurnDetailResponse`。下列新增能力尚未实现，不以现有路由存在推定新字段已可用。

### A.1 路由与兼容方式

成功仍用 `{ok:true,data:...}`；现有字段名、类型与旧查询行为保留。新页面显式带 `traceSchema=1`，新增内容放在 `data.traceRead` 与条目／详情的 `trace` 中；未带该参数的客户端继续原合同。`schema_version=1` 是新增 JSON 块的版本，**不**更名旧字段；`timeout_diagnostics.schema_version` 沿用 REQ-0219 自己的版本。

| 方法／路由 | 现状／本次增量 | 参数与界限 | 响应位置 |
|---|---|---|---|
| `GET /api/admin/audit/turns` | 复用现有问询列表；新增 trace 模式 | 原 `user/since/until/source/turnId/tableSearch/outcome/q/inquiryKind/lookbackHours/hours/limit/offset` 不改义；新增下表筛选、`traceSchema=1`、可选 `readToken`。`limit` 默认 50、最大 500，`offset` 为非负整数；续页必须带同一 token | 原 `entries/total/summary/kindCounts/referenceLatency/projection/inferredRebuild` 保留；新增 `traceRead`、每条 `entries[].trace` |
| `GET /api/admin/audit` | 复用现有调用列表与**已有**纯数字 `eventId` 精确过滤 | 保留现有过滤与 `includeAuthFailures` 语义；新增 trace 筛选／`traceSchema/readToken`。单步展开复用 `eventId=<正整数>&includeAuthFailures=0&limit=1&traceSchema=1&traceDetail=step`，不新增 `/:id` 路由；`traceDetail=step` 只允许精确单行读取 | 原调用／认证失败区分和 `authFailureCount` 保留；调用条目新增 `trace`，仅精确单步读取附 `trace.step`。认证失败不是调用，不伪造 SQL／步骤字段 |
| `GET /api/admin/audit/turns/:turnId` | 复用现有数字问询 ID／`lucy_`／`lucy_rec_`／`inf_` 解析 | 原 `hours` 保留；trace 模式新增 `stepLimit`（默认 50、最大 100）／`stepOffset`（非负）、`nextLimit`（默认 20、最大 100）／`nextOffset`（非负）。详情为本次当前只读事务，不接受列表 `readToken`，以自己的 `observedAt` 明示读取时刻 | 原 `accessLogs` 保留；trace 模式只分页当前步骤摘要，新增 `trace.question/previous/next/stepsPage/nextPage/observedAt`。展开仍从上行精确调用读取同一 `StepDTO` |
| `GET /api/admin/audit/facets` | **新增只读路由，待实现** | `view=turns\|calls`、单个 `facet`、与列表相同的规范筛选、`traceSchema=1`、必填 `readToken`；一次请求只算一个有限取值项 | `data={schema_version:1,view,facet,readToken,status,values,reason,observedAt}`；`status=ready\|unavailable`。ready 时 `values=[{value,count}]`，unavailable 时 `values=null`，不可用不能返回全零 |
| `GET /api/admin/audit/export` | 复用现有 CSV 与续页头，补 D11 的上界 | 原筛选／`limit/cursor/bom` 保留；新增可选非负安全整数 `maxId`，首响应新增 `X-Export-Max-Id`（按 REQ-0260 codename-freeze 门禁定名，PR #125 `bdf56077` 已落地；原草案曾写作 `X-Lucy-Export-Max-Id`）；沿用 `X-Lucy-Export-Row-Count` 与可选 `X-Lucy-Export-Next-Cursor` | CSV 字节与列不因 DTO 增加而改变；大文件二次请求和后续页带冻结的 `since/until/maxId`，不复用页面 `readToken` |

问询导出、证据包、`/api/admin/trace/events` 和对账路由保持各自既有合同，不为本页面另造同义路由。详情在当前时刻已被清理时返回 404，列表的旧行可保留并标目标已过期；详情变化不偷偷重写旧列表计数。旧客户端的详情返回不改成分页；新 trace 模式避免一次把完整宽入参／全部步骤装进列表。

### A.2 查询与有限取值

| 新参数／facet | 枚举／语义 | 适用面 |
|---|---|---|
| `accessClass` | `all/interactive/integration/probe/unclassified`；问询默认 interactive、调用默认 all；内部未知存 null，响应统一为 unclassified | 两列表；facet `accessClass` |
| `shape` | `fail_then_ok/all_failed/budget_stop/truncated_delivery`，省略＝不按形态过滤；由 D4 派生，不是主状态新枚举 | 仅问询列表 |
| `questionState` | `reported/unreported/suppressed/legacy`；分别为已采集、未上报、开关未存、改造前记录 | 两列表；facet 同名 |
| `truncated` | `true/false/unknown`，不把历史未采集当 false | 两列表；facet 同名 |
| `sqlSent` | `yes/no/unknown/not_applicable` | 两列表；facet 同名 |
| `sqlExec` | `ok/failed/not_executed/unknown/not_applicable` | 两列表；facet 同名 |
| `deliveryState` | `delivered/failed/interrupted/pending/unknown`，与旧 `deliveryStatus` 不改名、不混义 | 两列表；facet 同名 |
| `tool`／`outcome` | 复用现有工具名与结果过滤；facet outcome 固定返回 `ok/error/denied/budget_stop/unknown`，与旧 primaryStatus 八桶分开 | 两列表；facet `tool/outcome` |

调用字段用于问询过滤时，语义是“本问询内至少一次上界内调用满足该条件”；多个调用级条件必须由**同一次调用**同时满足，不能从两次调用拼出一次匹配。问询 `shape` 仍按全部上界内查数调用计算，不被这些筛选截断。facet 只移除它自己的过滤维度，保留其他维度，`shape` 不是有限取值计数项。`hiddenCounts` 则只移除 `accessClass`，保留其他问询筛选，返回四类完整计数（不是当前页计数）；UI 只把未选择类别呈现为“另有…未显示”。

时间参数在首次列表读取时规范为固定 UTC `since/until`，返回在 `traceRead.filters`；后续请求原样携带，禁止相对时间在各请求中重新取 now。`view`、规范筛选与排序进入 `filterHash`；分页 `limit/offset`、单项 facet 名不进入该 hash。非法新参数／枚举拒绝 400，不静默转 all；旧参数仍沿用其现有默认与校验行为。

facet 服务端单项预算 2 秒，客户端每轮最多两个计数请求并发；单项最多 256 个取值、单值最多 128 Unicode 码点。工具取值超过此界限时该项返回 unavailable／`cardinality_limit`，不能悄悄截断后宣称计数完整；不影响列表和其他计数。沿用既有重读准入、SQL 索引和可中止的读取边界，禁止以主线程全窗 JSON／Node 扫描绕过预算；D14 性能门槛不变。

### A.3 Read Token 与成员一致性

`data.traceRead` 固定形态如下；该块为新增 DTO，旧 `projection` 仍保持原义：

```json
{
  "schema_version": 1,
  "readToken": "<signed scalar token>",
  "filters": {"since":"2026-12-05T00:00:00.000Z","until":"2026-12-12T00:00:00.000Z","accessClass":"interactive"},
  "watermark": {"maxCallId":1200,"maxInquiryNo":450,"maxAuthFailureId":8,"maxLedgerSeq":8300,"sopCursor":8200,"asOfNow":"2026-12-12T00:00:00.000Z","liveReadSeq":910,"membershipGeneration":12,"bootId":"boot-ref","issuedAt":"2026-12-12T00:00:00.000Z","expiresAt":"2026-12-12T00:02:00.000Z"},
  "hiddenCounts": {"interactive":12,"integration":3,"probe":2,"unclassified":1},
  "completeness": {"currentWriteHealth":{"observedAt":"2026-12-12T00:00:00.100Z","windowMinutes":15,"failures":0},"historical":{"observedAt":"2026-12-12T00:00:00.100Z","since":"2026-12-05T00:00:00.000Z","until":"2026-12-12T00:00:00.000Z","missing":0,"duplicate":0,"noTerminal":0,"metadataOnly":0,"pendingWindows":[]},"evictions":{"observedAt":"2026-12-12T00:00:00.100Z","ranges":[]}}
}
```

调用列表的 `hiddenCounts=null`（D2 不在调用页展示未选类别条数），问询列表则必须返回四类完整对象；不能省略后让 UI 以零补齐。`filters` 须包含实际采用的所有规范筛选，示例只是节选。365天cutoff与15分钟结算均取冻结 `asOfNow`，不能在facets／翻页重新取当前时间。

- token 仅装 HMAC 签名的标量：schema、上表水位、`view/filterHash/subjectHash` 及内部单调钟截止值；长度最大 **2,048 ASCII 字节**，TTL **120 秒**，正文／响应不含密钥。`subjectHash` 绑定原鉴权主体，`bootId` 绑定本次同 owner 服务进程；只使用进程私有随机签名材料，重启后旧 token 失效。内部 `expiresMonoMs=首次捕获的单调钟毫秒+120000` 为同 boot 有限非负标量，不增加服务端逐 token 状态；每次使用按单调钟截止拒绝，wall clock 前／后跳不能延寿。公开 `asOfNow/issuedAt/expiresAt` 是 UTC 展示／业务解释，`expiresAt=issuedAt+120s` 不代替单调期限。token 不携带权限、不保存成员 ID 集合、不在每次读取时写磁盘；不得记录完整 token 到运行日志。
- 每次使用前仍执行现有 `requireWebuiAuthHook`／原审计读权限与撤权检查。验证通过只表示该主体可请求此读取水位，不授予任何数据或角色；open 模式继续原 `local-admin` 语义，MCP Bearer 令牌不能凭 token 变成管理员。
- 首次列表在持有 live registry 的**同一进程 owner 的同步、无 await 捕获段**固定 boot、`asOfNow`（UTC 首次时刻）、单调截止、`liveReadSeq` 与 `maxLedgerSeq`；审计上界、成员代次与 page、total、hiddenCounts、可见 summary／kindCounts 在**同一审计库短只读事务**观察和计算。账本另用短只读 snapshot，所有读取严格受已捕获的 `maxLedgerSeq` 限制；不主张跨库原子事务。新 live／账本事件一律不倒灌。facets／后续页另开短只读事务，验证同代次、boot／期限／历史覆盖并按同上界重算；不跨请求持有 SQLite 事务、不复制全窗结果进内存。认证失败沿原独立事件语义，使用 `maxAuthFailureId` 限定自己的显示范围，不计入工具 facets 或调用 total。各序号为非负安全整数，asOfNow 为必填 UTC RFC3339 毫秒时间串；legacy 旧请求不返回这些新增水位。
- **同 owner 接线是待交付前置，不是已有能力声明。** 本版默认 Docker 开发／UAT 采用 `webui/server/index.ts` 的 `buildProxy` 组合进程，给现有 `webui/server/proxy/audit.ts` 的 `markIngressLive/markIngressSettled` registry 注入共享 read adapter，adapter 在该 owner 内同步捕获上述水位并提供有界 as-of 读取。不得新增 IPC／分布式能力、不得假设另一进程 JS Set 可直接读。split 形态缺同 owner adapter 时增强模式明确503、可达无 `traceSchema` 的原列表入口且合法问数继续可用，不能将未知 live 当空；本版不宣称 split 增强 PASS。gate 同时覆盖默认组合正控与 adapter 缺失负控。
- 同步签发顺序必须保证 `maxCallId` 基集不纳入 received `seq>maxLedgerSeq` 的新operation；若检测到跨界新operation，须从本水位基集排除，不能误标legacy。真正改造前无账本旧行仍保持既有legacy语义。registry finish／close幂等，二次关闭不能修改首次endSeq或新增关闭历史。
- 问询只纳入 `inquiry_no ≤ maxInquiryNo` 的持久映射，调用只纳入 `id ≤ maxCallId`。问询类别＝该上界内关联调用任一为 probe 则 probe，否则取 REQ-0218 新增的不可变 `inquiry_base_access_class`（创建时身份快照 `interactive/integration`；legacy 为 null）；null 显示 unclassified。禁止使用后来被覆盖的 `inquiry_access_class`、当前身份 workloadClass、当前累计 call_count／时间范围摘要替代；显示的调用数、起止、结果形态及调用派生筛选均从同一有界事实集算出。原问询时间过滤基准不改，推断问询的可变成员由下项保护。
- `membershipGeneration` 是**待实现**的审计库持久标量，复用现有 `inquiry_serial_meta`，新增键 `trace_read_membership_generation_v1`（非负安全整数文本，初始 0）；不修改其序号分配键、不新增表。初始化只在原 schema 迁移／预热进行，GET 不写。清理／删除、旧调用归属或推断关联重建、会改变旧成员或筛选事实的回填／修订，在对应写事务中有实际变化时递增；no-op、普通新调用／新问询追加、问询类别缓存更新、安全投影正常推进不递增。所有真实写入口须覆盖，不以后台定时器定期无条件 bump。大清理按实际提交的有界 chunk 更新，失败回滚不递增；读代次与数据须在同事务观察，不能出现删完未 bump 的成功窗。
- **权威 as-of reader（待实现）**：所有列表／facets 的交付派生统一使用 `L=maxLedgerSeq`、`C=sopCursor`、`asOfNow`、`liveReadSeq`。入口账本及各 operation 的 last-seq 查询都严格 `seq≤L`；不能复用当前会自行取 `max(当前上界,resume.max)` 的 `readIngressLedgerWindow` 当旧水位 reader。canonical全集仍来自 `security_events`，审计 SOP 仅候选定位／快路，不能把投影缺失解释成没有入口。按稳定 `first_seq/admitted_at` 定位有界小时候选；当前 SOP `last_seq≤min(L,C)` 时可直接用其状态，被较新 seq 覆盖的 operation 通过现有 operation 索引批量读取 `seq≤min(L,C)` 事件、按原投影 merge 语义折叠，不能丢弃整行使旧终态丢失。对 `(C,L]` 未投影尾段仅按 seq 主键有界读取补齐 canonical 候选／账本 last-seq；全程严格L，不自行抬高上界。复用现有 operation 索引／seq主键，**不存在可假定的security时间／phase索引，不新增安全库DDL或写入**；必要性能索引只在审计库现有表补 `admitted_at/first_seq`。同源折叠细节引用服务端现有 merge，不在UI复刻。reader／快路／有界补全／覆盖证明与预算验证均为开发交付，现 helper 不视为已支持；canonical覆盖无法证明或预算不足时局部 unavailable并提供原列表，不能假settled、全窗JSON／宽Node扫描或放宽D14／单项2秒预算。
- `windowSettled` 只按冻结 `asOfNow≥窗口末+15分钟`、`seq≤L` 的窗口账本与 last-seq、冻结 SOP cursor 和下项历史 live 集合计算；不得读后来的可变结算缓存／当前 now／当前 inFlight 集合。交付函数沿 REQ-0219 既有优先级按这些 as-of 输入计算；同一 SOP cursor 下正常关闭／无终态关闭、跨过15分钟或未来账本事件都不改变旧 token 的交付终态／列表成员／计数，刷新后才反映新事实。delivered 是不逆转终态；若出现修订终态等非正常旧事实变更，必须递增成员代次。普通迟到调用、迟到投影、probe 缓存变化及 live start／close 在历史覆盖内都不使旧 token 失效。
- **有界共享 live 历史（待实现）**：复用现有 D4 registry，active 记录增加 `startSeq`，同 boot 每次 start／close 单调递增共享事件序号；关闭从 active 移出时保存 `{operationId,receivedAt,startSeq,endSeq,closedMono}` tombstone，区间是 `startSeq≤liveReadSeq<endSeq`（active 的 endSeq 视为正无穷）。共享索引按 operation 与 receivedAt 小时范围读取，不是逐 token 缓存、不保存结果成员或把 ID 塞入 token。active 长 SSE 沿现有生命周期保留，不能因120秒删掉仍在途记录；在既有 active 集合之外，关闭 tombstone 最多 **32,768 条／120秒**，过期使用同 boot 单调钟 `closedMono`，不使用 wall clock。超容量或期限驱逐最老关闭记录时，与删除原子地设置 `historyFloorSeq=max(原floor,被驱逐endSeq)`；任何旧 token 的 `liveReadSeq<historyFloorSeq` 必须409 `AUDIT_READ_VIEW_INVALIDATED`，不能重算空 live 或返回假计数。未低于floor的 token 保持稳定；普通 start／close／迟到终态不全局 bump membershipGeneration。每次开始读取前检查floor，同步有界读取／SQL计算完成返回前再次检查；若读取期间覆盖丢失则409，不发200混合结果。TTL120从签发单调期限计算，关闭后保留120秒足以覆盖尚未过期的较早token；容量例外只走显式409。
- 完整性三类是 D9 的**各自观测**，不是水位内调用 total 的算术组成。当前健康使用 `currentWriteHealth.observedAt` 的最近 15 分钟；历史整点小时对账、淘汰披露分别带自己的 observedAt／范围／pending 原因。UI 不把三者加到列表 total，也不声称实时健康已冻结到 sopCursor。facets 不重新返回一份较新的 completeness 偷换当前列表；整轮刷新才更新它。

`historical.pendingWindows` 的每段为 `{since,until,reason,earliestIngressAt}`，reason 仅 `in_flight/cursor_lag`，最早入口不可得为 null；整点边界与 D9 一致。`evictions.ranges` 每项为 `{from,to,count,maintenanceId,observedAt}`，引用 REQ-0219 维护日志的淘汰区间、非负条数和记录标识，不能从“实例未满一年”或文件大小推算。无历史缺口／淘汰时分别为真实零计数／空数组；读取失败不能返回空数组假正常，需局部 unavailable 原因与 observedAt，不影响主列表。

### A.4 问询／步骤 DTO 与事实来源

新增块用显式 null 表示未取得值，不以空字符串／0／空数组冒充缺失。现有旧字段的 optional 形态继续兼容；下面各新字段在 trace 模式中必须出现。新增块不包含结果行／单元格，输入中已有取值依 REQ-0219 O5 保留。

| DTO／字段 | 类型、枚举与空值 | 唯一事实来源／边界 |
|---|---|---|
| `entries[].trace`（问询列表） | `{schema_version:1,accessClass,questionState,resultShapes}`；类别四值；questionState 见 A.2；resultShapes 为 D4 标签数组（无形态是 `[]`） | 类别按 A.3 重算；采集状态来自 conversation_turns／已知 legacy；形态来自同水位调用与安全投影，不使用页面推测 |
| 问询详情 `trace.question` | `{state,text,capturePath,truncated,originalCodePointLength}`；text `string\|null`；capturePath `begin/param/null`；truncated `boolean\|null`；长度 `非负整数\|null` | REQ-0218 `question_text/capture_path/question_text_suppressed/question_truncated` 与原始码点长度。未上报／开关关闭／legacy 均 text=null，各按 state 解释；原文不再从 args_summary 或 trace kernel 反推 |
| 问询详情 `trace.previous/next` | previous 为 null 或 `{correlationKey,inquiryNo,relation,expired}`；relation `new/follow_up/unspecified`；key／no 可 null；next 为同结构引用数组；stepsPage `{total,limit,offset,hasMore}` | REQ-0218 持久前序与数字序号快照；expired=true 时只给序号与标注，不构造链接；后续引用按有界步骤页／后续页读取，不一次无界加载整条追问链 |
| 调用／步骤摘要 `trace` | `{schema_version:1,accessClass,questionState,sqlSent,sqlExec,deliveryOutcome,observedAt}`；sqlSent／sqlExec 见 A.2；legacy 未采集为 null 并带 `missingReason=legacy` | access_log 调用级类别与 REQ-0219 字段；deliveryOutcome 从 REQ-0219 §2.3 服务端统一函数取得，不从 outcome 或旧 deliveryStatus 推导 |
| `trace.step.argsExec` | `EncodedAuditValue\|null`；值形态、截断包装、原始字节与 SHA-256 严格引用 REQ-0219 D7，DTO 不另序列化或掩码第二次 | access_log 的 args_exec 义务字段；null 时 step.missingReasons 按字段记 legacy/not_observed/write_failed，不降格读旧 argsSummary 冒称完整入参 |
| `trace.step.upstreamStatus/attempts` | upstreamStatus `recorded/not_called/not_observed/legacy`；attempts 为 REQ-0219 尝试数组或 null。not_called 才允许 `[]` 表示确定未调用；legacy／缺证用 null | REQ-0219 传输边界持久化尝试，至少有 attemptId、target、via、sentAt、args、result；目标 KTX/Hive，本地不伪造上游尝试；参数包装同 D7 |
| `trace.step.sql` | `{text,missingReason,sent,execution}\|null`；text `string\|null`；sent `yes/no/unknown/not_applicable/null`；execution `ok/failed/not_executed/unknown/not_applicable/null` | REQ-0219 D8／路径观察矩阵；无 SQL 的具体受控缺失码来自 producer，unknown 与 legacy null 分开；不能由是否有文本反推已到库 |
| `trace.step.outputSummary` | `{columns,columnCount,columnsTruncated,rowCount,truncated,limit,bytes,errorCode,errorText,nextStepKind}\|null`，数值／布尔／文本可 null；columns 为 `{name,type,missingReason}` 数组或 null，type 缺失为 null＋type_not_provided | REQ-0219 D10 白名单；最多 500 列及已有 columns_truncated 语义。外部文本为 producer 已生成占位，旧行原文只按 D12 标注；不加入结果 data/rows/cells |
| `deliveryOutcome` | `{state,reason,observedAt}`；state 五值见 A.2，reason 固定原因码或 null | REQ-0219 §2.3；当前详情按自己的 observedAt 读取，列表形态按 A.3 水位读取；旧 deliveryStatus 四值保持原字段原义 |
| `trace.step.timeout_diagnostics` | 原样引用 REQ-0219 schema_version=1 的有界白名单 DTO；缺失仍按其 legacy/completeness 规则，不返回空对象假正常 | REQ-0219 D19；本条不新建诊断状态机。`fallback.evidence_tasks[].status` 只接受 **not_started/not_observed/obtained/unavailable**；它是补证可得状态，非任务执行生命周期；not_observed 不等于已经检索的 association.no_match，渠道 availability 分列 |
| `trace.step.missingReasons` | `Record<字段路径,legacy/not_exposed/not_observed/interrupted/oversize/write_failed/response_mismatch/conflicting_evidence>` | producer 已知缺口，不能由 null 反推失败、越权或未执行；列表/详情/精确调用读取共用一套 mapper |

步骤完整内容只由精确 `eventId` 请求读取；drawer 与调用流水展开均消费此 `StepDTO`，不分别维护不同模型。追问引用分页沿用详情路由的 `nextLimit`（默认 20、最大 100）／`nextOffset`（非负）与 `trace.nextPage={total,limit,offset,hasMore}`，不新增导航或路由。问询详情与单步详情均返回自己的 observedAt；UI 允许明确显示“记录已更新”，不能把当前详情替换进旧轮 facets 的真值。

读取权限沿现有全局鉴权与原访问日志读权限，所有新增字段、facet、精确步骤读取同样保护；不创建 owner/operator 以外新角色或敏感分授点。新旧身份的正反测试必须同时覆盖整个响应、JSON 子字段、CSV 与深链接。后继 SC-14–SC-17 的技术摘要／敏感全文分授不在此处启用。

### A.5 错误、失效与有界恢复

trace 模式错误统一 `{ok:false,error:{code,message,retryable}}`；用户可见中文使用现有“访问日志”“记录”术语。先走既有鉴权：未登录沿用 401 AUTH_REQUIRED，原配置／状态不可用沿原 503；不得先校验 token 向未授权人泄露其有效性。

| 状态码／code | 条件 | 页面行为 |
|---|---|---|
| 400 `AUDIT_TRACE_QUERY_INVALID` | 非法新参数、枚举、长度、offset、maxId，或把列表 token 用到独立当前详情 | 局部显示请求无效，保留筛选供修正；不自动重试 |
| 400 `AUDIT_TRACE_SCHEMA_UNSUPPORTED` | traceSchema 不是 1 | 提示增强记录暂不可用；保留既有列表入口，不把旧 DTO 当新合同通过 |
| 400 `AUDIT_READ_TOKEN_INVALID` | 缺 token（facets）、token 超过 2,048 B、解析／签名无效、filter/view 不匹配 | 丢弃该计数响应；不以新水位补回，不自动循环 |
| 403 `AUDIT_READ_TOKEN_SUBJECT_MISMATCH` | 当前已鉴权主体与 token 不同 | 不返回数据，不重用他人 token；登录／刷新由用户发起 |
| 409 `AUDIT_READ_VIEW_EXPIRED` | 同 boot 单调钟达到签发后120秒截止，或 boot 改变；UTC时钟跳变不延寿 | 中文“访问日志已更新，请刷新后继续”；按下段最多一次整轮刷新 |
| 409 `AUDIT_READ_VIEW_INVALIDATED` | 实际删除／旧成员变更后的 generation 不同，或 `liveReadSeq<historyFloorSeq` | 同上；禁止用缺了行／live历史的数据返回旧 total 或 200 假一致 |
| 404 `AUDIT_RECORD_NOT_FOUND` | 精确调用或问询当前不存在／已过期 | D13 的“记录已过期或不存在”，不撤掉其他列表内容；旧非 trace 详情 404 形态保持兼容 |
| 503 `AUDIT_TRACE_READ_UNAVAILABLE` | schema／成员代次／同 owner registry历史adapter／权威as-of reader未就绪、读取层不可用 | 增强内容局部不可用；提供可达的无 `traceSchema` 原列表入口，合法问数继续可用，不新增重试风暴 |
| 200 facet `status=unavailable` | 单项超时、read_failed、cardinality_limit | values=null，单项提示；其他项与列表可操作，不把不可用当零条 |

每轮以首次列表请求的前端代次标识；同轮多个 facets 的 409 合并为**一个**恢复动作：保留旧列表与筛选，取消旧 facets，无 token 重取列表，再用新 token 重发 facets **一次**。若同轮再次冲突，停止所有自动刷新；保留已有列表可用并标计数未更新，提供手动刷新。首次尚无旧列表、增强首次503或连续409无法完成时，必须提供可达的无 `traceSchema` 原列表入口（保留原有可表达筛选，并明确增强计数暂不可用），不能要求保留不存在的列表。更改筛选或用户明确刷新才是新轮；不能靠分配新轮 ID 绕过一次上限。失败恢复不清空用户筛选、不触发写请求或 MCP 重放。新增契约测试必须证实普通追加／close在历史覆盖内不会持续触发 generation／409。

### A.6 请求／响应例与交付物

```http
GET /api/admin/audit/turns?traceSchema=1&since=2026-12-05T00%3A00%3A00.000Z&until=2026-12-12T00%3A00%3A00.000Z&accessClass=interactive&limit=50&offset=0
```

```json
{"ok":true,"data":{"total":12,"entries":[{"id":"lucy_rec_example","inquiryNo":450,"trace":{"schema_version":1,"accessClass":"interactive","questionState":"reported","resultShapes":["fail_then_ok"]}}],"traceRead":{"schema_version":1,"readToken":"<t1>","filters":{"since":"2026-12-05T00:00:00.000Z","until":"2026-12-12T00:00:00.000Z","accessClass":"interactive"},"watermark":{"maxCallId":1200,"maxInquiryNo":450,"maxAuthFailureId":8,"maxLedgerSeq":8300,"sopCursor":8200,"asOfNow":"2026-12-12T00:00:00.000Z","liveReadSeq":910,"membershipGeneration":12,"bootId":"boot-ref","issuedAt":"2026-12-12T00:00:00.000Z","expiresAt":"2026-12-12T00:02:00.000Z"},"hiddenCounts":{"interactive":12,"integration":3,"probe":2,"unclassified":1},"completeness":{"currentWriteHealth":{"observedAt":"2026-12-12T00:00:00.100Z","windowMinutes":15,"failures":0},"historical":{"observedAt":"2026-12-12T00:00:00.100Z","since":"2026-12-05T00:00:00.000Z","until":"2026-12-12T00:00:00.000Z","missing":0,"duplicate":0,"noTerminal":0,"metadataOnly":0,"pendingWindows":[]},"evictions":{"observedAt":"2026-12-12T00:00:00.100Z","ranges":[]}}}}}
```

例中的旧 DTO 字段与 entries 为节选；实际响应须保留原完整字段，本例只用于展示新增块的挂载位置，不作为整条旧 DTO 的 JSON fixture。

```http
GET /api/admin/audit/facets?traceSchema=1&view=turns&facet=accessClass&readToken=<t1>&since=2026-12-05T00%3A00%3A00.000Z&until=2026-12-12T00%3A00%3A00.000Z&accessClass=interactive
GET /api/admin/audit?eventId=1200&includeAuthFailures=0&limit=1&traceSchema=1&traceDetail=step
```

```json
{"ok":true,"data":{"schema_version":1,"view":"turns","facet":"accessClass","readToken":"<t1>","status":"ready","values":[{"value":"interactive","count":12},{"value":"integration","count":3},{"value":"probe","count":2},{"value":"unclassified","count":1}],"reason":null,"observedAt":"2026-12-12T00:00:00.200Z"}}
```

StepDTO 中 argsExec／attempts／sql／outputSummary 在 legacy 且未采集时允许为 null，并在 missingReasons 中逐项说明；timeout_diagnostics 必须引用 REQ-0219 的完整 legacy mapper，不能另造节选形态。新行有已知字段时不得整步降为 legacy。

```json
{"ok":false,"error":{"code":"AUDIT_READ_VIEW_INVALIDATED","message":"访问日志已更新，请刷新后继续","retryable":true}}
```

未来交付清单（当前均待实现／未执行）：共享类型 `webui/src/lib/audit-inquiry-trace-contract.ts`；服务端同源 mapper／SQL 水位模块 `webui/server/admin/audit-inquiry-trace-read.ts`，默认组合进程同 owner registry adapter接线、共享有界tombstone及严格上界的权威账本／SOP as-of reader，既有 audit 路由只接线；契约测试 `webui/server/__tests__/audit-inquiry-trace-contract.test.ts`／`audit-inquiry-trace-watermark.test.ts`；组件契约覆盖旧代次丢弃、一次刷新上限与单步共用 mapper；隔离夹具 `scripts/uat/atu-fixtures.mjs` 与执行器 `scripts/uat/atu-suite-runner.mjs`（命令、manifest／expected 和严格退出码见测试套件开发交付附录）。这些是拟交付路径，允许按仓库既有模块边界拆分，但 Spec→API→DTO→ATU 映射不得失联；不得把文件名列在这里当成文件已存在或测试已通过。鉴权、legacy、nullable、四值补证状态、结果哨兵、token 非权限、长度/单调期限/主体/过滤绑定、probe／迟到投影／清理、同cursor下live正常与无终态关闭／跨15分钟／未来账本、history容量／boot与adapter缺失负控均进入上述契约测试和 ATU-02/03；原SC分母不增加。

新增标识均为内部技术字段／API 参数／错误码，非用户可见产品概念；遵循本 Spec Terminology Compliance，不新增术语表条目。展示 SQL、JSON、标识与路径仍按既有翻译防御规则。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-12-09 | 初稿（S1）：在 `/admin/audit` 内增强来源分类、分面筛选、结果形态、问询步骤时间线与完整性提示；导航改动只作提案 |
| v0.2 | 2026-12-09 | 按 Codex 对抗评审第 1 轮修订：接入类别与现有筛选并存（R1-17）；结果形态规则（R1-18）；完整性三分（R1-19）；独立判据（R1-22）；首屏基线（R1-23）；改版蓝图与导出续页（R1-24）；画像与导航提案（R1-25） |
| v0.3 | 2026-12-09 | 按 Codex 对抗评审第 2 轮修订：移除用量页改动，路由只剩 `/admin/audit`（R2-12）；问询 ID 用现有数字序号、关联键含 `lucy_rec_`（R2-04）；问询级与调用级接入类别分别筛选（R2-06）；截断交付要求已送达、按接收时间排序（R2-13）；完整性加入待结算与仅补元数据，淘汰显示区间与条数（R2-09、R2-11）；导出续页改读现有游标头，`downloadApiFile` 返回响应头（R2-17）；筛选计数只覆盖有限取值项（R2-17）；同工作量性能对比（R2-14）；画像按标准子面重填，NAV-P3 补源路由与分组（R2-16）第 3 轮事实更正：结果形态排序的事件 ID 为 `access_log.id`（R3-11）。 |
| v0.4 | 2026-12-09 | 按 Codex 对抗评审第 3 轮与委托人裁决修订：O1、O3 已裁决；截断交付读交付终态、`pending` 不计入（R3-07）；前序已过期只显示不跳转，`turnId`／`eventId` 深链接沿用现有语义（R3-11）；淘汰提示只看是否有淘汰记录，新读数用「交付终态」（R3-12）；导出提示只用条数与续页、绑定筛选快照、大文件改为分次导出提示，文件体比对限冻结旧行（R3-16）。第 4 轮复核后就地修正：E5 按页签区分问询与调用的零匹配文案（R4-14） |
| v1.0 | 2026-12-09 | 定稿（S2，委托人明示确认，授权代理定义第 4 轮 P0 修法）：结果形态的分页、总数与计数同一读快照，问询命中只由自身调用决定（R4-12）；完整性按整点小时统计并逐段列出未结算时段与原因（R4-08）；导出冻结绝对时间快照与请求代次，大文件路径照常给续页提示，同刻溢出靠游标续接（R4-09、R3-16）；深链接按 ID 直达、与页签和其他筛选冲突时以目标为准并提示（R4-10、R3-11）；旧行错误文本按现状显示并标注（R4-04）；交互评审 Q1–Q6 按治理规则在申请开发授权时确认 |
| v1.1 | 2026-12-09 | 按提交 `ca2f9cd0` 后对抗审阅的核实结论修订（待委托人重新确认）：列表与计数改用读水位对齐，「截断交付」只读审计库（审阅 P0-5）；已过期前序显示写入时的问询 ID 快照（P0-4）；交付失败时标注客户端未收到（P1-2）；导出新增可选 `maxId` 锚定大文件与续页（P1-4）；元数据引用版本更正（P2） |
| v1.2 | 2026-12-09 | 按提交 `e9c3fe5b` 后复核修订（待委托人重新确认）：计数在列表返回后携带读水位发起，E3、SC-02 改为「列表先返回、计数随后、旧一轮丢弃」，删去「计数先于列表完成」（复核 P1-1）；输出摘要提示按交付终态分四类，未确认、待定、改造前与准入直接写出不再标「客户端未收到」（复核 P1-2） |
| v1.2-S3 | 2026-12-09 | 委托人明示定稿并授权进入 S3（目标列车 v0.45.0）；同次确认交互评审 Q1–Q6 全部通过；合同正文仍为 v1.2；导航仍只作提案 |
| v1.2 迁车登记 | 2026-12-12 | 委托人计划将本条迁入 v0.43.0；阶段 S3、既有开发授权、交互评审与 UAT NOT RUN 不变；导航提案不随迁车纳入授权，不据此推定 0.42 范围。 |
| v1.3.1 开发补件 | 2026-12-12 | 委托人授权仅补齐文档至可交付开发：冻结原 SC-01–SC-13 的共享 DTO／API、有界签名读水位与失效恢复、probe／清理／迟到投影竞态验收；原 S3、授权与 NOT RUN 不变。新增接口／字段／执行器均待实现；0.45 SC-14–SC-17 后继提案仍未获开发授权。 |
| v1.3.1 水位交接补件 | 2026-12-12 | 就地补齐asOfNow／maxLedgerSeq／liveReadSeq、单调TTL、同owner adapter、有界共享live关闭历史和权威SOP事件as-of reader；关闭／跨窗口／未来事件不得默变旧计数，历史不足显式409、缺adapter局部503回原列表；补原SC-02／03竞态断言，不增加SC分母。仅文档，未实现／未UAT；S3、原授权与0.45边界不变。 |
| v1.3.2 收口口径裁决 | 2026-12-18 | 按委托人确认的 Q1–Q6 裁决修订：只把 ATU-10 移出 0.43 必做（本版必做 15 项，ATU-D／ATU-E 保留）；夹具档固定 scale（不抬 target-10k）；12-17 subset-real 与 Wave 3 checkpoint 仅作非验收参考记录，ATU-v043 改回 NOT RUN／待严格重跑；测试基建批量授权（Q3）、真实宿主 mcode cli 0.8.8（Q4）、候选 v0.43.0 @ f55b9b68（Q5）另行执行；Q5 镜像 digest 已于 2026-12-18 冻结（见[Q5 镜像冻结记录](../reviews/2026-12-18-req0218-req0220-image-freeze.md)）。原 SC-01–SC-13、S4.1 与原授权不变；导航提案与 0.45 边界不变。 |
| v1.3.2 第三轮执行登记 | 2026-12-18 | 第三轮隔离栈执行补齐并独立审计 expected.json／resolved manifest（46/46 AUDIT_PASS≠UAT PASS，G1–G11 夹具缺口披露）；官方 seed 实写 185 行；15 项必做 runner verdict=BLOCKED（exit 2，15 项与 E1–E20 全 BLOCKED）；状态结论仍为 BLOCKED，不改变 v1.3.2 合同、分母与 S4.1。 |

## v0.45.0 / P1-C：四类核心用户设计增量（仅文档）

> 设计事实源：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5／§3；职责后继 [REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md)。四类是核心读者，不新增站点角色或用户画像。

**增量边界：** 既有已确权 v1.2 合同 SC-01–SC-13 的未完成展示与验收按本文件头部计划迁入 v0.43.0，沿原合同与既有授权执行。仅本节新增职责分授／敏感读取设计 SC-14–SC-17 仍为 v0.45.0 未授权后继提案，不随本批迁车、不进入 v0.43.0 原合同出口。保持 v1.2 的 S3、既有终稿与开发授权、测试台 NOT RUN；既有读权限、导航提案及性能门槛不因本次增补自动改变。

### Before / After 与四类用户故事

| Before：当前不足 | After：后续可观察行为 |
|---|---|
| 问询时间线可规划展示原话、SQL 与输出摘要，但技术排障、完整审计与记录缺口的读者边界易混；未采集、未知、未交付等状态不能混为一类失败。 | 让获授用户从同一问询定位步骤、尝试与交付状态；技术摘要和敏感全文分别按后继授权显示，不泄露结果单元格。缺原话、缺 SQL 或缺终态明确解释并链接可达下一步。 |

| 核心用户 | 本条承接的故事 | 后续应取得的证据 |
|---|---|---|
| CIO | 按权限查清主体、步骤与结果，不误认审计全覆盖 | 记录范围和历史缺口可核对 |
| 系统运维 | 只看获授技术信号仍能定位超时与失败 | 技术摘要与完整记录两臂 |
| 数据部门 Ops | 从原问题和实际口径定位重复异常 | 获授原话／SQL与缺失原因 |
| Explorer | 提供问询标识即可转交排障，恢复后继续原任务 | 不要求读治理后台或结果副本 |

### 本次增量的规范顺序

1. v1.2 D10 既有访问日志读权限保持。新增职责粒度隐藏／裁剪为与 REQ-0251 配对的后继合同，不在未完成迁移时撤掉当前合法读面，也不由本条建立第二套 grant 解析器。
2. 页面、API、CSV 与深链接对同一敏感范围同源判断；没有某字段授权时，不以复制、导出、跳转或旧字段别名绕过。结果单元格一律不展示、不新增存储。
3. 按 REQ-0219 的实际观测区分 prepared、交付未知、发送前失败和 delivered；未采集、历史记录与缺证如实标注。导航 IA 仍不变，§7 提案不自动获准。

这些要求是待定稿的后继设计；与本条已有确权／已实施范围不同的行为，须先冻结增量合同及迁移，再取得独立运行开发授权。本次不通过包名、模型指引或重启改变现有权限。

### SC 增量（尚未实施／尚未执行）

| 编号 | 可打假的正向与负向判据 | 设计验证面 |
|---|---|---|
| SC-14 | 同一记录以技术摘要与完整审计两组授权读取，页面、详情 API、CSV、深链接结论相同；权限收窄后不能由旧缓存或导出读取未授全文。 | 多出口同源负控＋合法摘要 |
| SC-15 | 缺原话、缺 SQL、无终态、历史字段缺失与真实零行分别有正确标注；已采集的获授内容仍可查看，不把 unknown 显示为未收到。 | 独立记录夹具＋浏览器 |
| SC-16 | 系统运维从获授摘要取得调用标识及下一步；完整审计身份可按原入口排障；Explorer 无须登录后台仍可继续合法问数。 | 两类读者与纯 MCP 对照 |
| SC-17 | 未来界面复验同时记录前台浏览器主内容／步骤可见耗时和 API 耗时，保持 v1.2 性能预算；结果哨兵不出现在任何读面。 | 既有规模基线＋浏览器分列 |

新增编号不倒灌为旧 S4／S5 出口或历史跑次结果；后续新增／收窄行为由其增量授权与测试台实际跑次判定。仅方法、兼容或证据要求不重开已收口业务合同。

### 最低充分夹具与验证边界

本增量局部正反语义设计默认 **lean**，小批量专属身份／状态样本，优先复用已有 named volume；需要冷启动或恢复时用独立副本，不清共享卷。原合同的规模、资源、性能和故障注入硬门槛保持，不能用 lean 代替；需要规模时按 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) 先 check、复用最低充分档，资源不足只调限额不重灌。

纯 MCP 验约束与同入口合法恢复；涉及既有 WebUI 可见面时另做真实前台浏览器＋即时计时，并与 API 耗时分列，不新增导航或移动端范围。本轮只修文档，不启动 Compose、不造数、不执行测试台用例；未来执行会话按治理 down 保卷。
