# 访问日志问询追踪升级 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 访问日志问询追踪升级 Plan |
| 文档类型 | Plan |
| 版本 | v1.3.2 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Grok Build Agent） |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md) v1.3.2；[Codex 对抗评审记录](../reviews/2026-12-09-inquiry-trace-suite-codex-review.md) |
| 适用范围 | 配对 Spec（REQ-0220）的实施与取证计划 |
| 输出位置 | `docs/plans/lucy-20261209-audit-inquiry-trace-upgrade-plan.md` |
| 稳定 ID | REQ-0220 |
| 状态 | S4.1｜开发授权已获得（委托人 2026-12-09；交互评审 Q1–Q6 同次通过）；后端读模型／水位／facets／时间线与 `Audit.tsx` 主列表增强 UI（接入类别、形态快捷筛选、筛选计数、完整性提示、深链接提示）、`atu-fixtures.mjs`／`atu-suite-runner.mjs` 及前后端单测均已落地；2026-12-18 委托人确认 Q1–Q6 裁决（v1.3.2）：0.43 必做 15 项＝ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E，ATU-10 移出本版延至 v0.44／独立任务，夹具用 scale 档（不抬 target-10k）；2026-12-17 两个 run 记录仅作非验收参考记录，测试台 `ATU-v043` 2026-12-18 第三轮隔离栈执行：`expected.json`（117 场景＝113 必做＋4 非出口 PERF；15 必做用例，ATU-10 延至 v0.44／独立任务）与 resolved manifest 已补齐并独立审计 46/46 AUDIT_PASS（**AUDIT_PASS≠UAT PASS**；G1–G11 夹具缺口如实披露）；官方 seed 实写 185 行（60 turns／101 access_log／9 spans／9 trace_events／6 maintenance）；15 项必做 runner `--case all --strict` verdict=**BLOCKED**（exit 2：15 项全 BLOCKED、E1–E20 全 BLOCKED，缺 case-level 驱动证据）；scale 档 `uat:scale-baseline` 退出 0、7 天 `inferred_turns`=18,394、未抬 target-10k；不得 PASS，待补齐 case-level 驱动后严格重跑。（[第三轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-third-round/report.md)；第二轮（19,586）与首轮（19,773）同样全 BLOCKED，[第二轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-second-round/report.md)、[首轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-first-round/report.md)）导航提案仍须另确认；≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 原 v1.2 SC-01–SC-13 开发授权已获得（委托人 2026-12-09）；2026-12-12 迁车与 v1.3.1 补件不扩大运行开发／测试基建授权。2026-12-18 委托人确认 Q1–Q6 裁决（[裁决记录](../reviews/2026-12-18-req0218-req0220-closure-decisions.md)）：测试基建按 Q3 清单一次性批量授权（仅隔离 compose 项目／卷、故障默认关闭并回合法正控），候选统一 `v0.43.0` @ `f55b9b68`（`sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`）、改前 Base 已冻结（`v0.42.3` @ `cdca3651`，`sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3`，见[Q5 镜像冻结记录](../reviews/2026-12-18-req0218-req0220-image-freeze.md)），夹具 scale 档不抬 target-10k，IQC-12 真实宿主固定 mcode cli 0.8.8；该授权不扩大产品运行代码或导航范围。PR #125 已合入后端读模型、水位、facets 路由、抽屉/步骤详情与单测，后续已合入主列表增强 UI 与 UAT 执行器；不改导航 IA（Spec §7 提案须独立确认）；不修改 KTX 上游源码。0.45 后继 SC-14–SC-17 不纳入本批 |
| 验收 | SC-01–SC-13；[UAT-SUITE-AUDIT-INQUIRY-TRACE-UPGRADE](../qa/uat/suites/audit-inquiry-trace-upgrade/suite.md)（0.43 必做 15 项：ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E；ATU-10 移出本版） |
| 本次优化计划版本 | v0.45.0（仅本次新增后继设计；既有基础范围保留 v0.43.0） |
| 后继设计增量计划版本 | v0.45.0（仅 SC-14–SC-17 未授权后继提案；不随本批迁车） |
| 后继设计增量批次 | P1-C |
| 本次文档授权 | 2026-12-12 委托人批准 P0／P1 Spec 套件优化；仅设计与 CR，不实现、不构建镜像、不执行 UAT；原阶段、历史证据与独立授权保持 |

## 目标

按 Spec D1–D14，在 `/admin/audit` 提供接入类别筛选、有限取值筛选计数、结果形态快捷筛选、问询原话与追问链、步骤级入参／尝试／SQL 留痕／输出摘要、记录完整性三类提示与导出后续页；不改导航 IA，不展示任何数据值，不改用量页。

## 开工前置

1. Spec v1.2 终稿已确权；开发授权已获得（S3，委托人 2026-12-09）；§8 O1–O4 已闭合；交互评审 Q1–Q6 全部「通过」。
2. 当前按 2026-12-12 委托人计划迁入 `v0.43.0`；原终稿、开发授权与 Q1–Q6 交互评审保持有效，本次登记不新增功能／导航授权，不改变阶段与 UAT 结论。`v0.42.0` 范围尚未定稿；版本列车容量水位只作提醒。
3. 按 Spec v1.3.1 附录 A 冻结同源 DTO：REQ-0218 提供不可变 inquiry_base_access_class、原话／关系／调用级类别；REQ-0219 提供参数／SQL／尝试／交付终态／诊断／完整性。字段落地或同批合入后本条才接线，缺失保留 nullable／legacy 原因，不用页面推断补齐；0220 不另建诊断状态机。
4. 与 REQ-0214 约定 `Audit.tsx` 的合入顺序。
5. 记录改前基线：在同一规模档与夹具上用改前镜像跑一次首屏（接入类别不存在，即全量工作量），作为同工作量对比的改前侧；同时引用 `UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE` 已接受跑次作背景；两种 CSV 导出文件体哈希。
6. 需测试基建授权的项（与运行代码授权分开申请）：列表接口失败、列表与抽屉延迟、筛选计数延迟成功、筛选计数单项超时与单步详情失败故障点；规模夹具扩展与期望清单生成脚本。对账、补记与投影故障点复用 REQ-0219 同一授权入口。2026-12-18 已按 Q3 一次性批量授权 REQ-0218＋REQ-0220 隔离测试基建清单；执行仍限隔离 compose 项目／卷、故障默认关闭并有合法查询正控、结束 `down` 保卷。
7. 2026-12-18 Q1–Q6 裁决已确认（[裁决记录](../reviews/2026-12-18-req0218-req0220-closure-decisions.md)）：0.43 必做 15 项，ATU-10 移出本版延至 v0.44／独立任务；夹具 scale 档（`uat:scale-baseline`=0 且默认 7 天 `inferred_turns ≥ 10,000`）、不抬 target-10k；候选统一 `v0.43.0` @ `f55b9b68` 真实镜像 digest（`sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`）、改前 Base 已冻结（`v0.42.3` @ `cdca3651`，`sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3`，见[Q5 镜像冻结记录](../reviews/2026-12-18-req0218-req0220-image-freeze.md)）；12-17 两个 run 记录为非验收参考记录，正式跑次须真实 resolved manifest（真实 imageDigest、oracle/expected、逐案证据）。

## 实施步骤

| 步骤 | 范围 | 预计改动文件 | 验证 |
|---|---|---|---|
| 1 | 服务端：接入类别筛选（问询级与调用级）与未显示计数；结果形态口径（D4，读取时按交付终态判定，`access_log.id` 排序；列表在一个审计库只读事务内算分页／总数／hidden并返回读水位，计数随后携带同水位；列表行与形态聚合读审计投影，必要账本／SOP as-of事实经既有SecurityStore operation索引／seq主键短snapshot有界补全，禁止安全库写入与全窗JSON扫描；形态筛选走 SQL 聚合与索引）；完整性按整点小时汇总、逐段列出未结算时段与原因；有限取值筛选计数（异步、单项限时、测试专用超时故障点）；`turnId` 按 ID 直读问询、`eventId` 按精确 ID 定位，放开默认筛选；调用导出新增可选 `maxId` 参数与 `X-Export-Max-Id` 响应头（按 codename-freeze 门禁定名；文件格式不变） | `webui/server/admin/audit.ts` | 单测：形态夹具全组合；同一水位下列表与计数一致；旧一轮计数响应丢弃；计数超时降级；`maxId` 排除迟到行 |
| 2 | 服务端：问询详情返回原话与标注、追问链（问询 ID、前序已过期）、步骤参数／尝试／SQL 留痕／输出摘要；改造前记录标注；完整性三类（含待结算、仅补元数据、淘汰区间） | `webui/server/admin/audit.ts`、`webui/server/admin/audit-inquiry-serial.ts`（只读） | 单测：新旧行混合；不返回单元格值 |
| 3 | 前端：接入类别筛选与结果形态、筛选计数、地址参数；现有筛选不改义 | `webui/src/pages/admin/Audit.tsx` | 组件单测；`lint:design-system` |
| 4 | 前端：抽屉原话与追问链（显示问询 ID）、步骤展开详情、调用流水行展开复用、复制 SQL | `webui/src/pages/admin/Audit.tsx`（必要时拆出步骤详情组件） | 组件单测；翻译防御断言 |
| 5 | 前端：完整性三类提示；调用导出后续页提示与下载下一页（`downloadApiFile` 返回续页游标、行数与 `maxId` 响应头，大文件分支在取消正文前读取，二次请求地址带 `maxId`；筛选冻结为绝对时间快照并绑定请求代次，过期响应丢弃）；深链接页签切换、冲突筛选与过期目标提示；旧行错误文本标注；输出摘要按交付终态分四类提示（D7；原因码分组按 `webui/server/security/` 源码锁定，未列入的原因码归「交付未确认完成」） | `webui/src/pages/admin/Audit.tsx`、`webui/src/components/ApiDownloadLink.tsx`、`webui/src/lib/downloadApiFile.ts` | 组件单测（有／无两态；交付提示四类各一例）；既有下载用例回归 |
| 6 | 规模夹具扩展：接入类别分布、形态组合（含跨页与迟到终态）、长原话、宽入参、改造前行、空时间范围与零匹配筛选、同一时刻超过每页上限的调用；预先生成各筛选成员与预期问询 ID 清单 | `scripts/uat/seed-scale-audit-rows.mjs` 或测试台夹具脚本 | 夹具清单可复算 |
| 7 | 术语标准同批登记；静态门禁（`lint:design-system`、`lint:terminology`、`lint:ia-boundary`、`typecheck`） | `webui/docs/00-product-terminology-standard.md` | 门禁全绿 |
| 8 | 本机 Docker 规模档上，真实前台 Chrome 1920×1080 覆盖 E1–E20，浏览器与 API 耗时分列；证据写入 `docs/reviews/`；测试台跑次落盘 | `docs/reviews/` 证据文件、测试台 `runs/` | SC-01–SC-13 |

### v1.3.1 共享接口与水位交付顺序（待实现）

本轮只冻结以下开发交付清单；表中路径、路由和故障点均未实现、未测试，不把未来路径写成已交付。

| 顺序 | 开发交付物／范围 | 必须带的证据映射 |
|---|---|---|
| DTO-1 | `webui/src/lib/audit-inquiry-trace-contract.ts`：Spec 附录 A 的 traceRead／问询／StepDTO／facets 请求响应与错误 schema；保留现有 envelope／旧字段。仅新增 `/api/admin/audit/facets`，单步继续 `/api/admin/audit?eventId=<精确数字>&includeAuthFailures=0&limit=1&traceSchema=1&traceDetail=step`，详情沿用 `/turns/:turnId` | SC-02／05／09／11；旧请求无 traceSchema 的兼容、nullable、legacy、结果哨兵与四值 evidence_tasks.status |
| DTO-2 | `webui/server/admin/audit-inquiry-trace-read.ts`：同源 SQL／mapper；有界 HMAC token新增 `asOfNow/maxLedgerSeq/liveReadSeq`，默认组合进程同 owner 无await捕获，审计上界与page／total／hiddenCounts／summary同一短只读事务，账本另短snapshot；facets／翻页按token重算。绑定主体、filter/view、boot，TTL120s用同boot内部签名单调截止、2048B；UTC只解释业务时间，token不替代原鉴权 | SC-02／03；无调用reported用immutable base类别，追加probe／新调用／未来live与账本不改旧水位；正常或无终态关闭、跨15分钟仍稳定；迟到投影只刷新后进入 |
| DTO-2a | **待实现同owner adapter与共享live历史**：在默认Docker组合进程 `webui/server/index.ts` 的buildProxy接线，复用 `proxy/audit.ts` markIngressLive/Settled registry；active增加startSeq，关闭tombstone `{operationId,receivedAt,startSeq,endSeq,closedMono}`，按startSeq≤liveReadSeq<endSeq还原。既有active长SSE不因120s删除；额外关闭历史最多32768条／120s单调TTL，operation／小时范围共享索引而非逐token缓存。驱逐原子设置floor=max(旧floor,被驱逐endSeq)，读取前／返回前检查liveReadSeq<floor则409；普通start／close不bump。无ID token／结果成员快照／安全库写入／长期事务 | ATU-02／03／D：同cursor关闭、未来live、容量overflow、TTL／boot；旧token稳定或明确409。默认组合正控与adapter缺失503回无traceSchema原列表负控必做；不新增IPC，split增强不宣称PASS |
| DTO-2b | **待实现权威as-of reader／快路与有界补全**：所有账本／last-seq严格≤L=maxLedgerSeq，禁止复用会max(当前,resume.max)的readIngressLedgerWindow。canonical仍security_events；SOP以稳定first_seq/admitted_at定位候选，last_seq≤min(L,C)走状态快路，否则现operation索引批读≤min(L,C)事件按原merge折叠。仅按seq主键有界补齐(C,L]未投影尾段，不能因SOP缺失当无入口；不假定security时间／phase索引、不新增安全库DDL；必要索引只补审计库现表admitted_at/first_seq。windowSettled只用asOfNow≥小时末+15m、≤L账本／last-seq、C与历史live，不读当前结算缓存 | SC-02／03／11；历史SOP被当前行覆盖仍读回旧状态；未来ledger排除、canonical覆盖可证。覆盖不可证／预算不足局部unavailable并可达原列表，不宽Node／全窗JSON扫描、不放宽D14或facet2s |
| DTO-3 | 写入口依赖表：在实际清理、旧归属回填／修订、inferred 关联重建的写事务中更新 membershipGeneration；普通 append／类别缓存／投影推进／no-op 不更新。按 REQ-0219 owner 串行接入所有真实路径，回滚不 bump，不能删完后异步补代次 | SC-02／03／11；清理命中旧行／旧链接改动→409，普通持续 MCP 追加→旧 token 仍可用；无主路径频繁失效 |
| DTO-4 | UI 同轮代次与有界恢复：一轮最多一次列表＋facets自动重取，多项409合并，二次冲突停止自动循环、保留已有列表筛选与手动刷新；首次无旧列表／增强503／连续409时可达无traceSchema原列表入口，不能保留不存在的列表。计数unavailable≠0，详情用自己的observedAt，完整性各自observedAt与水位内计数分列 | SC-02／03；组件断言请求次数上限、旧代次丢弃、原列表真实可达、无写请求／MCP重放 |
| DTO-5 | 待建契约测试 `server/__tests__/audit-inquiry-trace-contract.test.ts`／`audit-inquiry-trace-watermark.test.ts`，并给既有Audit组件测试补同源单步展开；覆盖固定SOP cursor下正常／无终态关闭、跨15分钟、未来live／账本、历史旧SOP恢复、overflow／floor、单调TTL／wall跳变／boot、adapter缺失及首读无列表回退；与共享类型、route mapper一起登记测试注册 | ATU-D（工程交付证据）、ATU-02／03／05／09／11，旧token稳定或显式409，不默变／无循环；不能用契约测试代替前台UAT |
| DTO-6 | 待建 `scripts/uat/atu-fixtures.mjs check\|seed\|oracle\|cleanup` 与 `scripts/uat/atu-suite-runner.mjs --profile v043 --manifest <resolved-manifest.json> --expected <expected.json> --case all --strict --out <run-dir>`。prepare先冻声明输入／namespace／权限／Base来源；seed／oracle接受prepare，构建、播种、oracle与Base采样后生成resolved，check分prepare／resolved阶段。正式run只接受resolved，候选实际样本写evidence-index引用其hash，不回写冻结manifest。按套件附录预写场景ID与独立expected；同步屏障在列表后facets前，真实MCP追加probe、真实retention删除、真实投影恢复迟到终态，连续变更测停止自动刷新 | all精确输出ATU-R0／01–13＋ATU-D＋ATU-E；ATU-E为E1–20派生汇总、不可漏验。0=全部通过，1=失败，2=缺失／BLOCKED／SKIPPED／证据不完整；check只能READY，不能空跑PASS或要求未来候选样本。保存候选SHA／digest／水位摘要（不存token）／时序／独立真值；故障点限隔离，关闭后ATU-01与MCP成交 |

新读模式不得为签发token同步重建inferred或回填问询序号，须复用原预热／维护入口；schema／代次／同owner历史adapter不可用时增强内容局部503，可达无traceSchema既有列表入口。DTO-2a／2b都是本次待交付工作包，不把现helper或未来模块当已具备；普通live关闭不能用全局代次失效代替历史。SQL聚合与有界读取继续满足原D14，不以保持跨请求事务、物化整窗成员、宽Node扫描或频繁失效换取“同水位”。

## 浏览器验证

- 路由：/admin/audit
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20
- 证据：未执行

## 2026-12-28 浏览器专项复验

[第四批 DTO-4 前台分列计时](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-28-trace-wave1-b4-dto4/report.md) 已覆盖连续冲突、保留列表、手动重取、原列表翻页及返回。E1–E20 整套仍待验收。

## 验收

以 Spec v1.3.2 对原 SC-01–SC-13 的补件为准，先交付 DTO-1～6（含DTO-2a／2b）的接口／类型／同owner接线／历史reader／契约测试／执行器，再在同一候选上执行测试台；0.43 必做 15 项＝ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E，ATU-10 移出本版（延至 v0.44／独立任务）；后继 0.45 SC-14–SC-17 不进入此分母。UAT 在本机 Docker **scale 档**（`uat:scale-baseline` 退出 0 且默认 7 天 `inferred_turns ≥ 10,000`，不抬 target-10k）上执行真实前台浏览器（1920×1080）与分列计时，判据来自夹具预先生成的清单，不用被测接口作真值；并发场景下并行纯 MCP 问数只判成交。元素核对证据落入 `docs/reviews/`。单测通过不代替 UAT PASS。2026-12-17 两个 run 记录仅作非验收参考记录，不作为本验收依据。

## 完成定义

- D1–D14 全部落地，单测与静态门禁全绿。
- 真实前台浏览器覆盖 E1–E20 并在 `docs/reviews/` 留证，测试台必做用例全部 PASS。
- 有收口记录后方可推进 S5；本条收口不表示可上线。

## 风险

| 风险 | 缓解措施 |
|---|---|
| 筛选计数在 365 天大库上慢 | 只覆盖有限取值项；异步、单项限时降级；默认时间范围沿用现状；D14 预算在规模档验收 |
| 默认只显示交互式，运维方漏看集成故障 | 常驻未显示条数与一键切换；深链接与调用流水跳转直达（SC-13） |
| 页面展示完整 SQL 与过滤取值带来敏感信息暴露 | 权限按 O3 收口；页面只读，不展示数据值 |
| 与 REQ-0214 同改页面产生冲突 | 开工前置第 4 条约定合入顺序 |
| 依赖的 REQ-0218、REQ-0219 字段未就绪 | 开工前置第 3 条；改造前记录标注同样覆盖字段缺失 |

## 更新记录

| 日期 | 版本 | 说明 |
|---|---|---|
| 2026-12-12 | v1.2 迁车登记 | 委托人计划将本条由 v0.45.0 迁入 v0.43.0；保留 S3、原开发授权、交互评审与 UAT NOT RUN；导航提案不随迁车纳入授权，不据此推定 0.42 范围。 |
| 2026-12-12 | v1.3.1 开发补件 | 仅文档授权：冻结共享 DTO／现有API复用与单一facets新增、HMAC标量水位与同事务page/total/hidden、成员代次及一次刷新上限；增加DTO-1～6未来交付物与竞态验收。S3、原授权、NOT RUN不变；接口／执行器／故障点均待实现；0.45后继SC不动。 |
| 2026-12-12 | v1.3.1 水位交接补件 | 就地新增DTO-2a同owner接线／32768条120s共享live关闭历史、DTO-2b严格上界账本与SOP as-of快路／补全，冻结asOfNow／maxLedgerSeq／liveReadSeq与单调TTL，增加原SC-02／03竞态和原列表回退负控；仅文档未实现／未UAT，原SC分母、S3、原授权及0.45边界不变。 |
| 2026-12-18 | 首轮隔离栈执行登记 | ATU-v043 0.43 必做 15 项全 BLOCKED（官方 prepare 校验 READY；oracle／seed／runner 因 `expected.json` 未交付退出 2；scale 档实测达标、前台 Chrome `overallPass=false`），[首轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-first-round/report.md)；阶段 S4.1 与原合同不变。 |
| 2026-12-18 | 第二轮隔离栈执行登记 | 执行器按 v1.3.2 同步为 15 项（ATU-10 deferred／excluded）；ATU-v043 0.43 必做 15 项仍全 BLOCKED（官方 prepare 校验 READY；oracle／seed／runner 因 `expected.json` 未交付退出 2；scale 档 7 天 `inferred_turns`=19,586、前台 Chrome `overallPass=false`），[第二轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-second-round/report.md)；阶段 S4.1 与原合同不变。 |
| 2026-12-18 | 第三轮隔离栈执行登记 | 补齐并独立审计 expected.json／resolved manifest（46/46 AUDIT_PASS≠UAT PASS，G1–G11 夹具缺口披露）；官方 seed 实写 185 行；15 项必做 runner verdict=BLOCKED（exit 2，15 项与 E1–E20 全 BLOCKED，缺 case-level 驱动证据）；scale 档 7 天 `inferred_turns`=18,394；[第三轮报告](../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-third-round/report.md)；阶段 S4.1 与原合同不变。 |
| 2026-12-18 | v1.3.2 收口口径裁决 | 按委托人确认的 Q1–Q6 裁决修订：0.43 必做 15 项＝ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E（ATU-10 移出本版延至 v0.44／独立任务）；夹具 scale 档不抬 target-10k；12-17 两个 run 仅非验收参考记录、ATU-v043 改回 NOT RUN／待严格重跑；测试基建按 Q3 批量授权、宿主 mcode cli 0.8.8（Q4）、候选 v0.43.0 @ f55b9b68（Q5；镜像 digest 已于 2026-12-18 冻结，见[Q5 镜像冻结记录](../reviews/2026-12-18-req0218-req0220-image-freeze.md)）。原 SC 分母、S4.1 与原授权不变。 |

## v0.45.0 / P1-C：四类核心用户设计增量（仅文档）

> 设计事实源：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5／§3；职责后继 [REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md)。四类是核心读者，不新增站点角色或用户画像。

**增量边界：** 既有已确权 v1.2 合同 SC-01–SC-13 的未完成展示与验收按本文件头部计划迁入 v0.43.0，沿原合同与既有授权执行。仅本节新增职责分授／敏感读取设计 SC-14–SC-17 仍为 v0.45.0 未授权后继提案，不随本批迁车、不进入 v0.43.0 原合同出口。保持 v1.2 的 S3、既有终稿与开发授权、测试台 NOT RUN；既有读权限、导航提案及性能门槛不因本次增补自动改变。

### 目标与开工前置

以 [Spec 的本次增量](../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md) 为唯一行为来源，落实“让获授用户从同一问询定位步骤、尝试与交付状态；技术摘要和敏感全文分别按后继授权显示，不泄露结果单元格。缺原话、缺 SQL 或缺终态明确解释并链接可达下一步。”。本轮完成的是设计、差集与可审阅的验收步骤；不得按下表启动实现或 UAT。原终稿、运行授权、测试状态和失败记录不被本表替换。

后继行为开工前须逐项确认增量终稿、迁移补偿、职责权限表达与运行授权；已授范围沿原合同，不把新规划版本当成已获实施或发布许可。

### 设计与后续实施步骤

| 步骤 | 本轮应形成的可审阅产物 | 执行边界 |
|---|---|---|
| P1-C-1 | 冻结 v1.2 现行行为与后继分授提案的差集，保持已有路由／Tab。 | 本轮只设计；实现／跑次未启动 |
| P1-C-2 | 与 0219、0251 对齐字段可得性、敏感范围和重试信息，设计 API／CSV／深链接同源断言。 | 本轮只设计；实现／跑次未启动 |
| P1-C-3 | 先设计 lean 正反故事，再沿原规模基线设计浏览器与 API 分列性能复验；本轮不运行。 | 本轮只设计；实现／跑次未启动 |

### 验收设计与完成定义

- 对照 Spec SC-14–SC-17，逐条列出请求身份、操作范围、独立真值、失败注入点、拒绝后的合法下一步及证据槽。当前均尚未执行，不生成 PASS、镜像或运行报告。
- 四类用户的 Before／After 记录同任务、同身份、同夹具／制品指纹下的正确性、错误类别、调用数、耗时和人工步骤；无法比较时保留缺口，不以工具总数代替收益。
- 最低充分档为 lean 局部夹具／已有卷复用；原 Spec 规模与性能必做分母不变。浏览器验证仅在未来触及 WebUI 时按前台＋分列计时设计，纯 MCP 保留无后台账号路径。
- 本轮完成定义：Spec／Plan 的增量范围、故事、SC 和步骤互相映射，文档门禁与 CR 完成；不表示功能实现、UAT 或发布取证完成。

### 风险与回退边界

重点防止借增量重开已收口范围、静默收窄合法权限、把缺证写成正常或把历史证据当新候选证据。出现合同冲突先标差集并修设计，不通过修改运行配置、放宽校验或删历史 FAIL 回避。升级／恢复、多副本与新部署支持保持其各自授权边界。
