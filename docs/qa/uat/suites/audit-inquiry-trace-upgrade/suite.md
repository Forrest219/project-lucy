# UAT-SUITE-AUDIT-INQUIRY-TRACE-UPGRADE — 访问日志问询追踪升级

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-AUDIT-INQUIRY-TRACE-UPGRADE` |
| 总账 | REQ-0220 |
| 合同版本 | Spec／Plan v1.3.2（原 v1.2 SC-01–SC-13 的0.43开发补件；S4.1、原授权／交互评审不变；0.45后继SC-14–SC-17不纳入；2026-12-18 Q1–Q6 口径裁决：0.43 必做 15 项、ATU-10 移出本版、夹具 scale 档、12-17 记录非验收参考） |
| 关联 | [Spec](../../../../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md) · [Plan](../../../../plans/lucy-20261209-audit-inquiry-trace-upgrade-plan.md) · [正文](../../../../backlog/entries/REQ-0220-audit-inquiry-trace-upgrade.md) · [Q1–Q6 裁决记录](../../../../reviews/2026-12-18-req0218-req0220-closure-decisions.md) · [Q5 镜像冻结记录](../../../../reviews/2026-12-18-req0218-req0220-image-freeze.md)（候选 `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`；改前 Base `v0.42.3` @ `cdca3651` `sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3`） · [Wave 3 Checkpoint（非验收参考）](runs/2026-12-17-v043-wave3-day0-and-atu-checkpoint/README.md) |
| 环境 | 本机 Docker 规模档（`uat:scale-baseline` 退出 0，且默认 7 天推断问询 ≥ 10,000，与 `UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE` 同条件）；故障点只在隔离栈启用；真实前台 Chrome 1920×1080，浏览器耗时与 API 耗时分列；WebUI 与 MCP 地址以本次容器端口为准；元素核对证据落 `docs/reviews/` |
| 验收面 | `suite-faces.json`：`faces=[webui, mcp, api]`、`tier=strict` |
| MIP | 显式豁免（[suite-faces](../../suite-faces.json)）：MCP 面只核对页面使用与清理并发期间问数成交，不主张问数性能；如主张性能须另挂 [UAT-MIP](../mcp-inquiry-performance/suite.md) |
| 结果 | **BLOCKED**（2026-12-18 第三轮隔离栈执行：expected.json（117 场景＝113 必做＋4 非出口 PERF）与 resolved manifest 已补齐并独立审计 46/46 AUDIT_PASS（**AUDIT_PASS≠UAT PASS**；G1–G11 夹具缺口披露）；官方 seed 实写 185 行；15 项必做 runner `--case all --strict` verdict=**BLOCKED**（exit 2：15 项全 BLOCKED、E1–E20 全 BLOCKED，缺 case-level 驱动证据），[第三轮报告](runs/2026-12-18-lucy-atu-v043-third-round/report.md)；scale 档 `uat:scale-baseline` 退出 0、7 天 `inferred_turns`=18,394、未抬 target-10k；第二轮（19,586）与首轮（19,773）同样全 BLOCKED；S4.1｜v1.3.2；0.43 必做 15 项＝ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E；ATU-10 移出本版延至 v0.44／独立任务；夹具为 scale 档、不抬 target-10k；2026-12-17 `v043-atu-subset-real` 与 Wave 3 `SUBSET_RUN` Checkpoint 仅作非验收参考记录、不构成验收证据；不得 PASS，待补齐 case-level 驱动后严格重跑） |

## 版本列车计划（2026-12-12）

委托人计划将本套件对应的未完成范围由 v0.45.0 迁入 v0.43.0；原合同、开发授权、Q1–Q6 交互评审与验收判据继续有效。本次登记不改变 S3 或 NOT RUN，不新增功能／导航授权；导航提案不随迁车纳入授权。v0.42.0 范围尚未定稿，不据此主张随 0.42 交付。

2026-12-12 v1.3.1 按委托人授权补齐开发文档：以 Spec 附录 A 为共享 API／DTO／读水位事实源，补 ATU-02／03 竞态与 ATU-D 交付核对。当前不运行测试、不生成新PASS；后继职责分授／敏感读取SC-14–SC-17仍在0.45提案，不属于本套件0.43分母。

## 夹具与执行前置

开发授权获得、且 REQ-0218 与 REQ-0219 字段已在本次镜像中落地后构造。标「基建」的夹具需隔离测试基建授权；2026-12-18 已按 Q3 一次性批量授权 REQ-0218＋REQ-0220 清单（仅隔离 compose 项目／卷、故障默认关闭并有合法查询正控、结束 `down` 保卷）。以下均为必做夹具；缺任一项，依赖它的用例记 BLOCKED，整套不得 PASS。夹具脚本在写入前生成期望清单（每条问询的问询 ID、问询级与调用级接入类别、各筛选取值、形态标签、步骤字段期望值），判据只用该清单，不用被测筛选、计数或对账接口作真值。

| 代号 | 定义与独立 oracle | 缺失时 |
|---|---|---|
| Src | 接入类别：交互式身份 6 条问询（含已上报与未上报）、集成身份 1 个会话 30 次调用、探针 5 次调用、交互式与探针混合的问询 2 条、改造前未分类行；清单列出每类问询 ID 与调用 ID | ATU-01 BLOCKED |
| Fu | 追问链：同会话 3 条，第 2 条 `followUp=true`，第 3 条不声明；原文含换行与连续空格；原文未存储与截断各 1 条；前序仍在库的追问与前序已被清理的追问各 1 条 | ATU-04 BLOCKED |
| Sh | 结果形态：Spec SC-03 列出的十一种组合各至少 2 条（含截断成功且交付终态为 `pending`、之后终态到达的问询）；形态问询数超过一页；另 2 条无查数类调用作负控 | ATU-03 BLOCKED |
| Sql | 步骤详情：成功、数据库执行失败、被拒、会话恢复重发四类查数各 1 次；新行外部错误文本 1 例、改造前行错误文本 1 例；隔离库单元格哨兵 `UAT_ATU_CELL_<随机后缀>` 被成功查询返回；交付终态样本：提交门超限改发错误、发送中断开（`client_closed_before_finish`）、`pending`（REQ-0219 投影调度暂停）、准入拒绝直接写出、改造前行各 1 | ATU-05 BLOCKED |
| Leg | 改造前记录：在升级前镜像上写入的问询与调用（保留卷升级得到） | ATU-09 BLOCKED |
| Gap | 独立缺口清单（基建：投影写入故障点、对账与补记手动触发）：当前写入失败、预先记录的历史漏记键、未结算窗口（较早小时因在途长连接未结算、中间小时已结算、所选范围只覆盖部分小时且该小时有补记）、确有 `trace_events` 提前淘汰的维护日志副本、实例启用不足一年且无淘汰记录的副本、实例启用不足一年即触顶淘汰的副本；脚本记录每份副本的期望提示 | ATU-07 对应项 BLOCKED |
| Exp | 调用导出每页上限 N，分别构造 N 与 N+1 条；文件超过大文件阈值且有后续页、超过阈值而无后续页各一组；同一时刻超过 N 条的一组；响应延迟故障点（用于下载途中改变筛选）；大文件首次与二次请求之间写入迟到行的钩子；改前镜像写入并冻结的旧行在固定导出时间下的导出文件体哈希 | ATU-08 BLOCKED |
| Ff | 故障点（基建）：列表接口失败、列表与抽屉延迟、筛选计数延迟后成功、筛选计数单项超时、单步详情失败；均可开启与关闭 | ATU-02 超时项、E3、E4 BLOCKED |
| Em | 空与零匹配：选一个没有任何问询的时间范围；在有记录的范围内用一个夹具清单确认零命中的筛选组合 | E2、E5 BLOCKED |
| Tr | 翻译正控：页面上一段普通中文说明，用于确认整页翻译已生效 | ATU-12 BLOCKED |
| Dl | 深链接：两条集成会话问询，一条关联键为 `lucy_`、一条为 `lucy_rec_`，每条各备关联键与数字问询 ID 两种 `turnId` 链接；所属调用的 `eventId` 链接（另有 ID 前缀相同的其他事件）；一条未归属问询调用的 `eventId` 链接；一条 `inf_` 链接；带冲突 `tab` 与不含目标时间范围的链接；指向已删除记录的链接 | ATU-13 BLOCKED |
| Sc | 规模档（基建：种子扩展）：扩展接入类别分布、形态组合、长原话、宽入参与改造前行；选定「截断交付」形态的测程；改前镜像在同档同夹具上的首屏测程（v1.3.2 起仅 v0.44／独立任务使用） | ATU-10（已移出 0.43 本版） |
| Wm | 水位竞态夹具（**待实现**）：独立发送清单固定“列表响应→facets请求”屏障；A：向已列出的交互问询追加真实probe；B：追加普通调用／新问询；C：暂停投影后恢复迟到delivered；D：真实受控retention清理命中行；E：修改旧归属／重建inferred关联；F：连续两轮实际成员变更；G：无关联调用immutable base的reported／legacy null；H：同SOP cursor下正常关闭／无终态关闭（含重复close幂等）；I：跨小时末+15m及365天cutoff、wall clock跳变；J：水位后新live／账本事件与签发跨界operation；K：32768关闭历史容量overflow／单调TTL驱逐，长SSE active不被TTL删除；L：同boot单调120s／boot变更；M：当前SOP被较新seq覆盖时恢复旧状态、未投影尾段与reader预算不足；N：默认组合owner adapter正控、adapter缺失503／首读无旧列表／连续409回原列表负控。脚本预记录id／上界／live序号／floor／代次与期待集合，不用facet返回值算期望；隔离栈协调真实写入口，产品GET无写副作用 | ATU-02／03竞态、ATU-D水位部分 BLOCKED |
| Dto | 契约工件（**待实现**）：共享类型／JSON schema、同源mapper、请求/响应成功与错误fixture、旧客户端与legacy样本、token签名/主体/boot/filter/TTL/2048B边界fixture；四值evidence_tasks.status与结果哨兵；预期API路由来自Spec附录A，现有调用eventId精确读取与turns详情复用，不造第二条步骤路径 | ATU-D；ATU-05／09契约部分 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| ATU-R0 | 前置 | 记录镜像ID、候选gitSha、WebUI／MCP地址、Chrome版本、视口；Docker healthy且真实ready；规模档断言退出0；夹具期望清单已落附件。traceSchema=1、附录A新增DTO／facets／成员代次具备真实产品实现；只见旧路由／旧字段不能当增强面ready，不具备则相关用例BLOCKED |
| ATU-01 | SC-01 | 首访问询记录只显示交互式，未显示条数与 Src 清单一致；切到全部后总数等于各类之和；调用流水默认全部；混合问询在问询记录按问询级、调用流水按调用级出现；现有来源类型、问询种类、调用来源筛选结果与改前一致；地址在新标签页打开筛选一致 |
| ATU-02 | SC-02 | 有限取值／组合筛选计数与独立清单一致，列表先可操作；page/total/hiddenCounts/facets同水位。Wm-A/B：追加probe／普通调用／新问询，原token不失效／不混入新id，类别不变；刷新后probe升级及各类hidden/total同步。Wm-G无调用reported只读base、legacy未分类。Wm-J未来live／账本不倒灌，跨界received seq>L的新operation排除而非误标legacy。Wm-K历史覆盖内稳定，overflow使seq<floor明确409、不假空live、不频繁全局bump；长SSE不因120s被删。Wm-L单调TTL120s／boot409，wall跳变不延寿。Wm-N默认组合adapter正控、缺失503局部回无traceSchema原列表；首次无旧列表／连续409也能回退、合法MCP仍成交。原超时／恢复／旧响应丢弃保留；unavailable=null非0。Wm-D/E成员变更409，多项409合并一次刷新；F第二次冲突停止自动刷新并保留已有列表／筛选／手动刷新 |
| ATU-03 | SC-03 | Sh原十一形态集合与清单逐一相等；跨页成员／total／hidden／facets同水位。Wm-C较新delivered投影旧token不纳入／不失效，刷新收敛，delivered不逆转。Wm-H同SOP cursor正常或无终态close后，旧交付终态／形态／各计数不默变；重复close不改endSeq。Wm-I跨小时末+15m或365天cutoff旧轮不默变；J新账本／live不倒灌。Wm-M从≤min(L,C)事件按原merge恢复被较新SOP覆盖的旧状态、last-seq≤L、尾段有界补齐，缺SOP不能当无入口，预算不足局部unavailable／原列表；不宽扫JSON。Wm-K/L覆盖丢失／期限／boot只能显式409；新轮按新事实解释。Wm-D/E清理／旧inferred变更409，不得缺行page配旧total；一次刷新一致、连续冲突按ATU-02停。健康／历史／淘汰各自observedAt，不冒充水位实时数 |
| ATU-04 | SC-04 | Fu：原文全文（含换行与连续空格）、未上报、未存储、截断分别如实标注；追问与关系未声明显示问询 ID，前序在库时可跳转；前序已过期只显示文字、无跳转入口；前序已过期时显示写入时的前序问询 ID 快照 |
| ATU-05 | SC-05 | Sql：各步骤执行参数、尝试、SQL三项与输出摘要与清单一致，drawer／调用展开共用附录A精确eventId StepDTO；新行外部文本占位，旧行原文按现状标注改造前；SQL可复制，页面／网络响应结果哨兵0命中。Ff单步失败只该步提示；超限改发错误、发送中断、pending、准入直接写出与legacy分别符合D7提示。验证nullable／缺失原因，timeout_diagnostics按IOR schema读回，evidence_tasks.status仅四值且not_observed不被显示成已检索no_match |
| ATU-06 | SC-06 | 调用流水行展开与抽屉同一步骤一致；可跳到所属问询并打开抽屉 |
| ATU-07 | SC-07 | Gap 各副本：当前健康提示随故障出现、恢复后 15 分钟内消失；历史漏记在恢复后仍显示，补记后漏记清零、「仅补元数据」显示补记条数；未结算窗口逐段列出时段与原因，提示中的小时起止与清单一致；无淘汰记录的副本不出现淘汰提示；淘汰副本（含启用不足一年即触顶）显示区间与条数；各数值与清单一致 |
| ATU-08 | SC-08 | Exp：N+1 条时页内点击导出出现提示（条数与清单一致）与下载下一页，下一页只含第 N+1 条；N 条时不提示；提示出现后改变筛选，提示消失；点击后、响应返回前改变筛选，旧响应不出现提示；超过阈值且有后续页时续页提示与「文件较大」同时出现，下一页只含后续行；超过阈值而无后续页时只出现「文件较大」；同一时刻超过 N 条的一组逐页导完、无重无漏；冻结旧行的文件名模式与文件体与改前一致；大文件首次与二次请求之间写入时间早于 `until` 的迟到行，不进入本次文件与续页 |
| ATU-09 | SC-09 | Leg：缺字段显示「改造前记录，未采集」，接入类别为未分类，无空白、无报错；无孤儿推断问询 |
| ATU-10 | SC-10 | 【v1.3.2 起移出 0.43 本版，延至 v0.44／独立任务，不计入 0.43 出口】Sc：同工作量（接入类别选全部）改前／改后首屏与新默认首访各至少 5 次，浏览器进页与 API 分列；筛选计数、抽屉、单步展开各至少 5 次；选定「截断交付」形态的首屏与计数各至少 5 次；均满足 Spec D14 |
| ATU-11 | SC-11 | 网络面板核对无写请求；列表加载、筛选计数、抽屉展开、导出与 REQ-0219 清理并发时，并行纯 MCP 问数全部成交 |
| ATU-12 | SC-12 | 先确认 Tr 已被 Chrome 整页翻译译成英文，再核对 SQL、入参 JSON、表名、字段名、工具名、问询 ID、关联键、调用链路 ID 保持原文 |
| ATU-13 | SC-13 | Dl：每条问询的关联键链接、数字 ID 链接与 `inf_` 链接都切到问询记录并打开抽屉，提示已临时显示全部接入类别；带冲突 `tab` 与不含目标时间范围的链接仍直达，并写明「当前筛选未包含该记录」；`eventId` 链接切到调用流水、按精确 ID 展开目标行（前缀相同的其他事件不展开），可跳到所属问询；未归属事件写明「未归属问询」；已删除目标写明「记录已过期或不存在」 |
| ATU-E | 元素清单 | 证据文件按 Spec 元素清单 E1–E20 逐条记「通过／失败」，路由与视口与 Plan 浏览器验证一致；E2 用 Em 空范围、E5 用 Em 零匹配组合（两者文案不同），E3 用 Ff 延迟、E4 用 Ff 列表失败（筛选保留）与单项失败 |
| ATU-D | SC-02／03／05／09／11工程交付核对 | Dto工件、route/API/DTO映射与契约测试齐全；schema_version=1、旧请求兼容；新增asOfNow／maxLedgerSeq／liveReadSeq必填且JSON例／类型同源；同owner adapter与权威as-of reader／快路／有界尾段、32768条／120s共享tombstone和floor交付。token超长／伪造／参数非法400、主体403、单调期限／boot409、成员代次／历史floor409；先原鉴权，token非权限；独立单调时钟／wall跳变／字节oracle。默认组合正控与adapter缺失503原列表负控必做；不新增IPC／安全库DDL写／逐token缓存／无界扫描。共享mapper、结果不泄露、D14与facet2s预算不变；不代替前台ATU-01–13 |

## 执行与 oracle

1. 先 R0，再以 ATU-01、ATU-04、ATU-05 作 Day-0 子集；Day-0 通过不代表整套 PASS。
2. 列表命中、计数、形态集合与提示数值以夹具清单为准，不从页面或被测接口复制。
3. 浏览器必须是真实前台 Chrome；页面耗时以页面可用时刻计时，API 耗时取网络面板，两列分开记录。
4. 故障点只在隔离栈启用，结束后关闭并重跑 ATU-01。
5. Wm每臂保存客户端时序、候选SHA／digest、夹具身份、asOfNow／maxLedgerSeq／sopCursor／liveReadSeq／floor／成员代次摘要及独立DB／registry动作清单，不保存完整readToken；旧期望按记录的上界、原merge与预写场景计算，不用被测列表／facets倒算。迟到投影只恢复真实调度；单调时钟／关闭历史／overflow故障点只在隔离栈，不能写成产品已支持。
6. 独立日志验证同轮多个409最多一次“重取列表＋重发facets”；第二次冲突后无自动新轮／轮询／MCP重放。正常append／close／迟到终态在历史覆盖内不bump／不409；容量例外旧token稳定或显式409，不默变、不循环。首次无列表／连续409／adapter缺失时实际验证无traceSchema原列表可达，不能只断言保留旧列表。
7. 未来唯一执行入口与夹具命令见下节。当前文件尚未交付，不能现在执行或将路径登记当作验证；接口探针不能替代真实前台浏览器。

## 判定纪律

- 只验接口、不开浏览器，不得主张页面通过。
- ATU-05 哨兵串任一命中即 FAIL。
- 规模档前置：`uat:scale-baseline` 退出 0 且默认 7 天 `inferred_turns ≥ 10,000`（不抬 target-10k）；未过时依赖规模档的用例记 BLOCKED，不得改默认时间范围凑数。ATU-10 已移出本版（v0.44／独立任务）。
- 基建夹具未获授权或未就绪时，对应用例记 BLOCKED，不得改为可选。
- Code Review 或单测不得写成 PASS；任一必做 FAIL／BLOCKED 保留，整套不得 PASS／PASS WITH GAP。
- 原SC-01–SC-13与本次补件的ATU-D为0.43分母；0.43 必做 15 项＝ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E；ATU-10 移出本版（v0.44／独立任务）；0.45后继SC-14–SC-17不进入本轮，不能借本次文档授权启用职责分授／敏感读。
- 200返回混合水位、将unavailable当0、用较新计数补旧列表、自动刷新超过一次、token绕过原鉴权或新增结果值泄露，任一即FAIL；失效可正确409并按有界恢复完成不是功能失败。

## 开发交付附录：0.43 执行器与夹具（基础层已交付）

下列两个脚本的唯一入口**已实现**：`scripts/uat/atu-fixtures.mjs`（manifest 校验 + 真实写库，见 `scripts/uat/atu-seed.mjs`）、`scripts/uat/atu-suite-runner.mjs`（严格判定），浏览器证据由 `scripts/uat/atu-browser-evidence.mjs` 生成；单测见 `scripts/uat/__tests__/atu-seed.test.mjs`。**真实矩阵执行仍需起隔离 compose 栈并在 scale 档（`uat:scale-baseline` 退出 0 且默认 7 天 `inferred_turns ≥ 10,000`，不抬 target-10k）上执行**，未跑绿前不产生测试授权或 PASS 结论。执行器已按 v1.3.2 同步为 15 项：ATU-10 列入 `excludedCases`／`deferredCases` 并在 `--case all` 与显式选择中拒绝；PERF-* 场景保留为非出口调试夹具（不计入 0.43 必做 113 项）。

```bash
node scripts/uat/atu-fixtures.mjs check --phase prepare --manifest <prepare-manifest.json> --out <prepare-check-dir>
node scripts/uat/atu-fixtures.mjs seed --manifest <prepare-manifest.json> --expected <expected.json> --out <fixture-dir>
node scripts/uat/atu-fixtures.mjs oracle --manifest <prepare-manifest.json> --expected <expected.json> --out <oracle-dir>
node scripts/uat/atu-fixtures.mjs check --phase resolved --manifest <resolved-manifest.json> --expected <expected.json> --out <preflight-dir>
node scripts/uat/atu-suite-runner.mjs --profile v043 --manifest <resolved-manifest.json> --expected <expected.json> --case all --strict --out <run-dir>
node scripts/uat/atu-fixtures.mjs cleanup --manifest <resolved-manifest.json> --expected <expected.json> --out <cleanup-dir>
```

采用两阶段manifest，避免准备环：`phase=prepare` 先冻结声明输入、namespace、权限、候选源码与Base来源，不要求尚未构建的actual digest或尚未播种的expected／对象ID。按声明完成候选构建、seed、oracle及Base采样后，`oracle` 在 `<oracle-dir>/resolved-manifest.json` 生成 `phase=resolved` 文件，冻结actual digest／fixture／expected／Base附件和准备manifest哈希；缺必填材料则退出2、不伪造resolved。正式run只接受resolved；候选性能、前台浏览器实际操作与用例结果是**运行输出**，只在evidence-index中引用冻结resolved哈希，不要求运行前已有候选样本，不回写已冻结manifest。

- `seed` 只在manifest声明、经容器compose标签与卷身份双重核实的独立项目／卷写入；拒绝demo、0.42活动项目、共享可写卷或身份无法证明的目标。先持久化场景计划和独立expected，再做第一笔写入；输出对象ID映射与播种回执，不能用产品筛选／计数返回改写expected。
- `check --phase prepare` 只读核实声明输入／namespace／权限与候选、Base来源是否可执行，不要求未来actual材料；`check --phase resolved` 核实实际端口／候选／镜像／schema／DTO／代次、夹具覆盖、Base实际采样附件、浏览器连接与证据槽、可开启且可关闭的隔离故障点和独立oracle。对应阶段文件为空、已应交付材料缺项／样本为0、场景不完整、真实前台浏览器未连接或字段仍是旧DTO，均退出2；成功只记 **READY**，不生成SUITE_PASS／用例PASS，不自动播种、修库或豁免。不得要求resolved预先包含尚未执行的候选性能／用例证据。
- `oracle` 从预写的场景计划、客户端发送/接收清单、隔离DB原始事实及独立哈希得出／比对期望，输出独立核对件。不得从被测列表／facets／对账API复制真值，不覆盖预写expected来追随实现。
- `cleanup` 仅清除本runId拥有的合成记录／还原故障点与临时改动，并由manifest的显式compose命令down专属项目、保留named volume；不可用模糊名称停其他列车。对象ID映射不匹配或有未清理写副作用时退出2，保留证据；不默认删卷。
- runner的 `--profile` 只接受本槽 `v043`；`--manifest/--expected/--out` 必填，manifest必须为resolved，prepare或缺actual字段退出2。0.43 出口 `--case all` 精确输出 **15 个**唯一结果：**ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E**（ATU-10 已移出本版，延至 v0.44／独立任务）。ATU-E是E1–E20元素证据的**派生汇总**，不重复计算为新用户故事，但15项结果和20条元素记录缺一不可。后继SC-14–SC-17不得混入all。
- 可用 `--case ATU-02,ATU-03` 作调试子集，但必须标SUBSET、不得输出本槽通过。正式出口固定上例 `--case all --strict`；即使漏传strict，v043也不得把BLOCKED／SKIPPED当成功。任一FAIL退出 **1**；无FAIL但必填项／case／场景／oracle／附件缺失或任一BLOCKED／SKIPPED退出 **2**；仅全部必做通过且附件完整退出 **0**。非法参数、空case集合、未知case、输出目录不可持久化也为2。失败不因cleanup成功而变绿。
- `<run-dir>` 输出 `result.json`、`report.md`、`case-results/`、`evidence-index.json` 与指纹化manifest／expected副本；结果标记槽 `ATU-v043`，候选与环境指纹和实际执行时序必须相符。真实Chrome **1920×1080前台可视**并保存导航→主要内容／步骤可见的即时计时，API耗时分列；后台标签／只HTTP不能补出浏览器PASS。

### manifest 必填合同（schema_version=1）

prepare必填：`phase=prepare,schema_version=1,slot=ATU-v043,runId,profile=v043`，执行者标签、候选源码／Base来源（commit或已知digest、构建入口／输入指纹）、声明compose项目与卷namespace、端口、身份权限标签、场景计划／预期规则、基线采样计划及输出证据槽。prepare自身在首次准备动作前持久化并hash；不将未来产物的占位路径当存在证明。下表是resolved必填合同；resolved增加 `phase=resolved,prepareManifestSha256` 和生成时间，引用prepare及准备回执，冻结后不修改。

| 字段 | 必填内容 |
|---|---|
| `schema_version/slot/runId/profile/phase` | 固定1／ATU-v043／本次唯一非空ID／v043／resolved；生成时间、执行者标签、prepareManifestSha256。实际运行开始／结束时间写result，不倒填manifest |
| `candidate` | gitSha、imageDigest、gitDirty及脏差集哈希（clean时null）、Lucy版本、KTX版本；不可只填image tag |
| `environment` | composeProject、composeFiles及hash、服务→容器ID、逻辑→实际volume名、WebUI／MCP URL、fixtureTier=scale、规模check产物与hash、独立库身份；不得记录密码／Token |
| `browser` | Chrome版本、1920×1080、foreground=true、实际前台会话引用／即时计时证据槽；静态写true不构成已连接证明 |
| `identities` | 正常审计读、无审计读、交互／集成／探针MCP身份的非秘密标签与权限夹具指纹；凭据从私有环境／文件读取，不进入JSON |
| `baseline` | 改前镜像digest、同规模数据快照指纹、首屏浏览器／API原始样本、两种CSV Base文件体哈希与固定导出时间、已接受首屏套件背景跑次引用 |
| `contract` | 0220 Spec/Plan版本及文件hash、原SC-01–13范围、trace schema_version=1、IOR诊断schema版本、0.43 必做15项caseIds（ATU-10 单列excluded，v0.44／独立任务）、E1–20列表；后继SC清单单列excluded |
| `fixtures` | 场景计划路径/hash、seed prefix/runId、预写时间、expected路径/hash、对象ID映射路径/hash、seed/check/oracle回执、夹具就绪与故障开关关闭验证槽 |
| `preparedArtifacts/outputSlots` | preparedArtifacts引用准备期已完成的seed／oracle、DTO契约测试、Base浏览器/API样本与CSV/hash的路径／sha256；缺失不能伪造。outputSlots只声明未来case证据、候选浏览器/API计时、独立客户端清单、SQL oracle与cleanup回执的输出路径，不预填未来PASS或样本hash；run后只由evidence-index记录actual并引用本resolved哈希 |

### expected.json 必填合同与预写场景

expected固定 `schema_version=1,slot=ATU-v043,runId,seedPlanSha256,candidateImageDigest,dataSnapshotFingerprint`，含16项 `caseIds` 与下表全部 `scenarioIds`。每场景至少有 `scenarioId,caseIds,setupInputs,identityLabel,plannedTimeRange,expectedMembership,expectedCounts,expectedFields,expectedError,oracleMethod,evidenceSlots`；不适用字段明确null并写原因，不能整行省略。竞态另记before／after调用／账本／SOP上界、asOfNow／liveReadSeq／historyFloorSeq／单调期限、预期generation是否改变、旧轮／刷新轮各自期望集合与请求次数上限；关闭动作记录startSeq／endSeq及重复close期望，token本体不落盘。

业务期待在写入前生成。数据库分配的事件ID／数字问询ID只在播种回执的 `objectBindings` 映射到场景ID，使用隔离DB原始事实独立核实；这种ID映射不能拿来改写类别、计数、形态或API期望。

| 预写场景ID组（固定前缀，序号按组展开） | 最低覆盖与映射 |
|---|---|
| `SRC-I-01…06/SRC-G-01/SRC-P-01…05/SRC-MIX-01…02/SRC-LEGACY-01` | 原Src的交互／集成30调用／探针／混合／未分类，→ATU-01／02 |
| `FU-CHAIN-01…03/FU-SUPPRESSED/FU-TRUNCATED/FU-EXPIRED` | 显式追问／未声明／原文空白换行／隐私关闭／截断／前序过期，→ATU-04／06 |
| `SH-01-A…SH-11-B/SH-NOQUERY-01…02` | 按Spec SC-03十一种组合每种A/B两条与无查数负控；场景计划逐项写形态，不只写编号，→ATU-03 |
| `STEP-OK/STEP-DBFAIL/STEP-DENIED/STEP-RECOVER/STEP-PRESEND/STEP-MIDSEND/STEP-PENDING/STEP-DIRECT/STEP-LEGACY` | 四类步骤与D7交付提示、独立结果哨兵，→ATU-05／06／09 |
| `GAP-CURRENT/GAP-HISTORICAL/GAP-METADATA/GAP-PENDING/GAP-NOEVICTION/GAP-EVICTION` | 写入健康／历史漏记／补记／跨小时在途／无淘汰／触顶淘汰与区间，→ATU-07 |
| `EXP-N/EXP-N1/EXP-LARGE-MORE/EXP-LARGE-END/EXP-SAME-TIME/EXP-LATE/EXP-FILTER-CHANGE` | 原Exp各边界与独立Base哈希，→ATU-08 |
| `READ-PROBE/READ-APPEND/READ-LATE-SOP/READ-PURGE/READ-REBIND/READ-REBUILD/READ-TWO-CONFLICTS/READ-BASE/READ-LEGACY-BASE` | Wm各臂：旧水位／刷新水位集合、total／hidden／facets、代次和最多一次自动刷新，→ATU-02／03／D |
| `READ-CLOSE-NORMAL/READ-CLOSE-NO-TERMINAL/READ-CLOSE-IDEMPOTENT/READ-SETTLE-15M/READ-CUTOFF-365D/READ-FUTURE-LIVE/READ-FUTURE-LEDGER/READ-CROSS-BOUND/READ-HISTORY-OVERFLOW/READ-LONG-SSE/READ-SOP-OLD-STATE/READ-TAIL/READ-BUDGET/READ-ADAPTER-COMBINED/READ-ADAPTER-MISSING/READ-FIRST-FALLBACK` | Wm-H～N：同cursor关闭／跨时间／未来事件、严格L与历史SOP、有界canonical补全、32768容量与active生命周期、adapter正反和首次／连续冲突回原列表；旧水位稳定或明确409，→ATU-02／03／D；原SC分母不变 |
| `TOKEN-LENGTH/TOKEN-FORGE/TOKEN-EXPIRE/TOKEN-WALL-JUMP/TOKEN-HISTORY-TTL/TOKEN-BOOT/TOKEN-SUBJECT/TOKEN-FILTER/TOKEN-AUTH` | 2048B边界、签名、同boot单调120s期限／wall跳变不延寿、关闭历史单调TTL／floor、boot／主体／过滤／原鉴权；oracle含独立单调及UTC时钟、请求字节数，→ATU-D |
| `PERF-BASE/PERF-CANDIDATE/PERF-DEFAULT/PERF-SHAPE` | 同档每臂至少5次；浏览器/API分列，→ATU-10（v1.3.2 起移出 0.43 出口，仅 v0.44／独立任务参考） |
| `READONLY-MCP/TRANSLATE-POSITIVE/DEEPLINK-KEY/DEEPLINK-NO/DEEPLINK-EVENT/DEEPLINK-CONFLICT/DEEPLINK-MISSING/EMPTY/ZERO-MATCH/FAULT-LIST/FAULT-FACET/FAULT-STEP` | 合法MCP并发、翻译正控、全部深链接和错误／空态，→ATU-11／12／13及E1–20汇总 |

所有场景计划都必须是将来可实际构造的输入／动作，不是直接写产品输出期待的JSON。`check` 对要求真实入口的场景核实相应真实入口／故障钩子可达；只存在manifest、只把不可达写成“未配置”或静态伪数据，相关case必须BLOCKED／退出2。

## 跑次

- 2026-12-18 [第三轮隔离栈执行 BLOCKED](runs/2026-12-18-lucy-atu-v043-third-round/report.md)：候选 `v0.43.0` @ `f55b9b68`、Q5 冻结镜像与 scale 档隔离栈（`check-uat-scale-baseline` 退出 0、7 天 `inferred_turns`=18,394）；补齐并独立审计 `expected.json`（117 场景＝113 必做＋4 非出口 PERF；15 必做用例）与 resolved manifest（prepare／resolved 均 READY、AUDIT_PASS 46/46≠UAT PASS；G1–G11 夹具缺口披露）；官方 seed 实写 185 行（60 turns／101 access_log／9 spans／9 trace_events／6 maintenance）；15 项必做 runner verdict=BLOCKED（exit 2，15 项与 E1–E20 全 BLOCKED，缺 case-level 驱动证据）；已实际清理 185 行播种记录并 down 保留卷（官方 cleanup CLI 仅写回执，G11 已披露）；不构成验收证据。
- 2026-12-18 [第二轮隔离栈执行 BLOCKED](runs/2026-12-18-lucy-atu-v043-second-round/report.md)：候选 `v0.43.0` @ `f55b9b68` 真实镜像 digest、scale 档隔离栈（`check-uat-scale-baseline` 退出 0、7 天 `inferred_turns`=19,586）与前台 Chrome 实测；执行器已同步 v1.3.2 15 项；官方 prepare 校验 READY，oracle／seed／runner 仍因 `expected.json` 未交付退出 2；0.43 必做 15 项全部 BLOCKED，不构成验收证据。
- 2026-12-18 [首轮隔离栈执行 BLOCKED](runs/2026-12-18-lucy-atu-v043-first-round/report.md)：候选 `v0.43.0` @ `f55b9b68` 真实镜像 digest、scale 档隔离栈（`check-uat-scale-baseline` 退出 0、7 天 `inferred_turns`=19,773）与前台 Chrome 实测；官方 prepare 校验 READY，oracle／seed／runner 因 `expected.json` 未交付退出 2；0.43 必做 15 项全部 BLOCKED，不构成验收证据。
- 2026-12-17 [功能子集真实跑通记录（非验收参考）](runs/2026-12-17-v043-atu-subset-real/README.md) 与 [Wave 3 Checkpoint（非验收参考）](runs/2026-12-17-v043-wave3-day0-and-atu-checkpoint/README.md)：历史记录，不构成验收证据。

## REQ-0136 联验

[持久化隔离用例](../req0136-async-persistence-isolation/cases.md)由新候选独立取证。AP-04/07 联查登记幂等、归因快照、追踪父子关系、跨线程写入健康和缺口。不得通过换代清零失败计数。本引用不改变本套件的原合同、历史判定或阶段。
