# 企业 Agent 数据消费采集底座 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 企业 Agent 数据消费采集底座 Plan（含问询成本） |
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 日期 / 目标版本 | 2026-12-16 / v0.43.0（仅采集与轻加工底座） |
| 稳定 ID | REQ-0257 |
| 基于材料 | [Spec](../specs/lucy-20261212-question-cost-capture-foundation-spec.md) v1.0；[REQ-0257](../backlog/entries/REQ-0257-question-efficiency-and-model-usage-cost.md)；[未来报告问题映射](../design/2026-12-12-enterprise-agent-data-consumption-report-foundation.md)；规范字段／SC仅以Spec为准 |
| 阶段 | S5 |
| 状态 | S5｜v1.0 终稿确权且采集、内部 typed model port、轻加工读口与保留清理已实现；SC-01–SC-13 本地单测与独立隔离 Docker lean QCF-v043（14/14 PASS，exit 0）已全部通过并归档 |
| 授权边界 | 2026-12-16 委托人确认终稿确权并授予运行开发与 S5 推进授权；已完成候选镜像构建、独立隔离 Docker lean Compose 验收与报告归档。不改0218／0219／0220原版本、SC、授权或历史证据；不新建HTTP／MCP／宿主适配器／看板 |
| 验收 | 本Spec SC-01–SC-13；原SC01–10四修保留、新增11–13；[UAT-SUITE-QUESTION-COST-CAPTURE-FOUNDATION](../qa/uat/suites/question-cost-capture-foundation/suite.md) QCF-v043 PASS（[2026-12-16-qcf-v043-s5.md](../qa/uat/suites/question-cost-capture-foundation/runs/2026-12-16-qcf-v043-s5.md)，14/14 PASS）；QCF-R0 已同步通过 |
| 容量 | v0.43.0独立第六Spec，软提醒；不为凑五条合入旧合同／旧SC |

## 目标

在既有审计路径捕获本期可控的调用／尝试与三类指定UTF-8字节、本地handler耗时、事件时可信问询／项目关联；以nullable成本JSON和可选内部最终model usage表持久化，支持同来源／同集合的count／sum／min／max及valid／missing。无可得模型来源保持unknown，合法纯MCP不依赖usage或问答结束信号。

v0.2另保留未来企业Agent数据消费报告所需的可信consumer／可得app与purpose、typed资产引用／真实动作／可得版本及事件时runtime／决定来源。外部报告仅方法借鉴，不照搬数字／Agent行为分类；所有新增metadata与原字段共享8192B，不构建模型router或报告产品。

不实现WebUI／看板／排行／告警、价格／费用、分位数、完整问答分母、模型网关或宿主采集；不修改KTX源码。本条不是原0.43五份Spec补件，新增行为与验收独立登记。

## 开工前置

1. 需求台／0.43范围／开发台／测试台已完成本条独立登记；2026-12-16 终稿确权、开发实现与独立隔离 Docker lean QCF-v043（14/14 PASS）均已收口，三台同步推进至 S5。
2. 与REQ-0219审计schema／writer／retention owner串行排改动顺序；0218身份与归属、0219attempt上下文、现usage-classification只引用复用，不复制第二套分类，不改它们SC。
3. 固定源码候选、Docker lean项目／卷身份、原接口／工具清单与局部采集开销基线；不得在0.42活动项目或共享写卷播种。本期无真实模型producer也须能完成内部port正反夹具，不能等宿主适配器。
4. 本地受信context工厂、schema白名单、采集故障与计时测点、内部读取权限映射随本条实现评审；无对外接入／新角色发权。若既有安全／审计自身故障，不借本条更改原失败语义。

## 工作包与顺序（已交付且 QCF-v043 14/14 PASS）

下列文件／测试／脚本是拟交付位置，不是已存在或已通过的声明；实现者可按现模块边界拆分，但SC→字段→producer／writer→oracle映射不可失联。

| 工作包 | 范围与拟改动位置 | 必须交付的核对与SC |
|---|---|---|
| QCF-WP01 同源合同与ctx | 新内部类型模块拟 `webui/server/proxy/question-cost-contract.ts`：cost schema=1、8192B／16attempt、model4096B／batch32、固定missing枚举；VerifiedCostContext／ReadContext私有品牌与运行时producer capability。工厂在实际模型调用开始固定captureAnchorMs与完整qcfm1键，ctx／anchor／key绑定不可由body改。复用身份／主体／会话／窗口校验，首次有效model关联同事务规范化后冻结 | SC-01／05／06／10；字段金样、伪造ctx／畸形key／anchor不符负控，旧字段与工具／路由清单基线 |
| QCF-WP02 只读边界埋点 | `mcp-proxy.ts`／`audit-privacy.ts`／`audit-trace-context.ts`／`security/response-commit.ts`：保留已有admitted.body.byteLength、同次encode.originalBytes和summary.bytes。新cost独立保留同源originMono，在真实handler_response_end_return／connection_close／safety_settle首次同步锁firstEndMono+boundary（first-wins）；不复制旧finished.durationMs或recordAudit时才读now，旧trace／duration不改。preparedBoundary=handler_buffer，不称prepare持久化／发送完成；复用IOR attempt有界摘要 | SC-01–04／09；end后延迟observation／auditMeta／recordAudit不拉长新值，后续settle不改首次边界；无重复序列化／全payload buffer／新网络或await，直接写出缺观察点null；rpcMethod／ingressKind与现usage分类两轴，不用event_type猜工具 |
| QCF-WP03 schema与审计writer | `proxy/audit.ts`／admin审计schema owner：access_log additive cost_capture_json NULL，与原审计行同幂等写入；校验失败降null而不是拖失败审计整行；同operation重放不增计数。新model_usage_facts只在getAuditDatabase既有已迁移连接建表／指定索引，6token列及固定元数据，不写security.sqlite | SC-02／03／06／08／10；旧库无需回填、无生产producer表空，ledger重建cost=NULL／duration0按missing；不得承诺崩溃重建成本事实 |
| QCF-WP04 可选内部model最终snapshot | 拟 `webui/server/proxy/model-usage-facts.ts`：工厂qcfm1完整键／captureAnchor／ctx校验，按producer+scope+完整key唯一；同短事务先anchor≤now-365d→expired，即使PK已删；已有confirmed父不存活→expired_parent。只有ctx确认且同事务证明可见存活inquiry才confirmed，可先于access落库；仅op／candidate／无父都unassigned/null inquiry，op仅安全ref。首次规范化冻结，后续不自动升级；CAS按Spec同rev重放／冲突、低rev stale、高rev替换不相加，key／anchor／scope／model不可改 | SC-06／08／09／10；typed内部正反必做，purge后过期旧key不复活、未过期缺父最多unassigned／无永久去重承诺；无FK先父要求／轮询／虚假父／永久tombstone／新网络队列。忙／invalid／expired返回安全结果，不影响原业务；无真实producer不造生产记录 |
| QCF-WP05 内部轻加工 | 拟 `webui/server/admin/question-cost-summary.ts`：受信内部读，无新HTTP／MCP。source必填；cohortRef由规范query／scope／source／schema／boundary／snapshot与上界派生，不收自由cohort／cursor。UTC半开最大365天，Lucy只用access_log.ts、model只用finished_at，旧／重建同窗但cost missing；observedAt／anchor不作窗口。model修订只影响下次snapshot。精确整数SQL count／sum／min／max及valid／missing，父子分层／模型语义不混；任一超JS安全域或SQLite整数overflow整结果unavailable/numeric_overflow、所有数值null，禁止REAL／截断／部分成功 | SC-05／07／10；两MAX_SAFE／1025个MAX_SAFE金样；固定BINARY/null排序，取101探限仅返100，partial/group_limit/coverageComplete=false无继续键，不冒充query全量；单可信inquiry／缩窗新cohortRef不自动取全；2秒unavailable，不无界拉JSON／OLAP／完成分母／价格／p95 |
| QCF-WP06 真实清理接线 | `webui/server/proxy/audit-retention.ts`及矩阵：model confirmed子事实在同owner事务先于问询父删除，父最后活动365天整组清理；所有model最多保留固定qcfm1 captureAnchor365天，unassigned仅按anchor，op不当父。writer／purge同事务重检，revision／本次接收now不延寿；expired旧key在PK已删后仍拒，已有confirmed父删→expired_parent，无可证父最多unassigned/null且以后不升级；每批≤1000、断点可续 | SC-08／09；364／365／366、清理前后首次写／重投／高rev／PK消失与父先存活access未落、父后出现等独立序列；无confirmed孤儿／误删／永久tombstone，security无写删；cost随原父 |
| QCF-WP07 契约测试与执行器 | 拟契约测试 `webui/server/__tests__/question-cost-capture.test.ts`、`model-usage-facts.test.ts`、`question-cost-summary.test.ts`；拟夹具／执行器以套件附录最终路径为准，全部标待实现。预写metadata expected、消费者／资产／版本来源与正反源／重试／并发／幂等／retention／故障点；JSON仅计量元数据。准备→resolved manifest→执行输出，不要求执行前已有候选证据 | SC-01–13对应QCF-01–13，先QCF-R0；原十项四修不缩减，NOT RUN不补PASS。内部model夹具不因缺生产provider跳过，任一必做FAIL／BLOCKED不整套通过 |
| QCF-WP08 Docker验收与收口 | 授权后独立Docker lean执行同候选API／MCP与内部reader/writer用例；300同形调用基线／候选，专用同步采集钩子单调sum/count，均值新增≤max(1ms,基线5%)，保留所有样本。并行合法纯MCP，故障限隔离且可关闭。测试注册／门禁登记随真实新增脚本落地 | SC-09及全套；不跑宿主E2E／MIP、不主张浏览器／用户等待／真实生产usage，结果写QCF-v043及证据索引后才申请状态推进 |
| QCF-WP09 消费者／资产只读observer | 在WP01/02同源ctx、原实际producer点生成Spec§2.5 consumption。消费者实例+Agent／principal，actor/client注明来源，app/purpose只已有可信上下文／治理映射，未知null，不新建配置或classifier。source refs复用事件时解析；skill/wiki实际解析／返回／注入时版本；metric/route/template真实producer点typed ID／可得版本。捕获最后实际控制执行／拒绝的decision stage和局部policy／snapshot／sourceMap／config引用；不能auditMeta后查、增加ensure／compile／await或从SQL猜 | SC-11／12／13；伪造身份用途、同名跨namespace、requested/discover/read/injected/query_attempted/denied分层，identity hash非版本；outer v1→执行复验v2→auditMeta v3仅v2真实authority，缺证partial／unknown；原权限／执行不改 |
| QCF-WP10 共享预算／消费轻加工 | consumption固定骨架，typed refs≤16／单项≤1536B，与原cost共享8192B；固定confidence／action／canonical排序，先attempt尾→首裁，再最低优先asset裁，更新coverage／omitted／partial不截key。WP05扩固定groupBy inquiry/consumer/asset/asset_action/asset_version，先operation去重再展开，不做roles×sources×metrics乘法；资产桶仅关系数／distinct调用及valid／missing，cost聚合null+not_applicable | SC-12／13；17refs与8192B竞争、unknown总数、同call×3assets不放大／分摊成本；全部复合组共100上限、101partial／2秒／overflow保留；无排行／趋势UI，多年留存仅后续依赖，legacy／采集前／到期历史不当零消费 |

WP01先行；WP02与WP04可在共同ctx／schema冻结后并行；WP03／06的共享audit schema与writer／retention变更由同owner串行，不能跨分支各做DDL。WP05在同源类型／writer后接入，WP07同步实现、WP08最后执行。无生产model来源不阻塞Lucy边界采集，port实现与内部fixture仍在本条分母内。

v0.2的WP09依赖WP01/02既有执行点接线，与共享audit writer保持同owner；WP10随WP05/07接入，WP08增加SC11–13但不移除旧十项或改变四修。新consumer／asset分桶仅lucy_boundary，model source混用明确invalid_group_source；不借新增资产关联扩大模型来源或外部权限。

## 失败、回退与主路径

cost是可缺失telemetry，不受security ledger崩溃补全保证。计量编码／字段不可得降null+missing，原审计照常；原审计自身失败仍按原语义报告。模型port失败返回unavailable／invalid，不改变原调用、不无限队列／重试。内部读超时／缺schema返回unavailable，不新建查询拒绝、不以零装成功。

回退运行版本可忽略nullable列／空model表，不删用户数据；涉及数据库schema的回退只采用前后兼容读取，不临时DROP列。关闭新采集保留旧审计、权限和问数原行为；禁止放宽提交门／安全门作为回退。未来变更字段或对外暴露必须重新冻结版本／权限／验收。

## 验收

SC-01–13以配对Spec为唯一产品分母，QCF-R0+QCF-01–13全部必做；原十项四修不改、v0.2新增消费与版本／覆盖负控。API／MCP和typed内部fixture不能互相代替，真实模型生产接入不在出口。先核工具／路由／旧KPI不变，再核元数据／消费者、真实资产动作与版本来源、预算与不重复计数、重试／并发／revision、未知及清理，最后局部性能／故障主路径；全部仍NOT RUN。

文档阶段只执行单文件严格lint与有关静态文档门禁。本期没有新增已存在运行命令／CI；未来脚本交付时同步登记 `docs/governance/test-layers-and-release-gates.md` 与测试注册，不能把拟路径当通过证据。

## 浏览器验证

不适用：本条不改变用户可见WebUI表面、文件下载或导航，仅后端采集／内部读写，验收为Docker lean API／MCP及内部集成；不主张浏览器性能或宿主最终答复体验。

## 环境与证据

默认lean，复用Docker／OrbStack named volume并先check身份与schema，不默认scale／target-10k。未来用显式 `docker compose -f deploy/compose/<file>.yml -p <project>` 项目；一次性run --rm，结束down保留卷。当前本轮不启动Compose、不生成数据、不跑UAT。证据仅metadata、散列、时序和即时单调计时；凭据、原文、结果值不进入manifest／expected／run。

## 完成定义

- Spec终稿另确权、运行开发授权另获，工作包实际落地且原三主合同／现有问数路径不被改义。
- 十三项SC都有同候选独立证据；model可选来源缺席与typed port必做严格区分；consumer／资产／authority来源与缺失可打假，所有新字段／表／reader权限／保留／回退齐全。
- 原明细365天内可复算，采集前／迁移前／到期历史只披露partial／unknown；多年趋势所需汇总保留／导出是后续依赖，本期不加rollup、永久存储或报表。
- 测试台正式结果、需求／开发／测试台镜像一致后，才按治理申请功能收口；本Plan或文档lint不构成开发、UAT或上线结论。

## 风险

| 风险 | 缓解与核对 |
|---|---|
| prepared／handler时间被误称送达或完整问答 | 字段与boundary枚举固定，SC-01／04负控；不采宿主最终答复 |
| 为量长重复编码／缓存大payload增加主路径开销 | 只复用既有length／summary与单调读数、8192B／16摘要界限；SC-09的300调用局部均值门 |
| 投影重放／真实重试／父子层重复计数 | 原operation去重、attempt分层、model final CAS；SC-03／06／07 |
| 可选model缺源被说成零成本，或测试fixture被说成生产适配 | unknown/null+覆盖声明，内部正反fixture仍必做；SC-02／06／10 |
| 问询／项目body自报、异步父行尚不存在 | server-bound VerifiedContext＋事件快照，nullable关联无强制父lookup；SC-05／06／10 |
| 新表漏清理或revision给历史续命 | 实际retention分支＋不可变anchor、批次重检；SC-08 |
| 原0.43五份合同被动扩张 | 本条独立第六Spec软提醒，独立十三SC／QCF槽，旧版本与SC不动 |
| 多资源join放大调用成本或版本事后漂移 | operation先去重、资产桶不带调用成本；实际producer／最后控制决定同步只读observer，事后重查值不可当当次版本；SC-12／13 |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-12 | 用new:plan脚手架建立后补齐独立采集底座工作包、schema／ctx／边界、可选model port、轻加工／清理／验收；S1仅文档，未实现／NOT RUN。 |
| v0.1-draft 澄清 | 2026-12-12 | 内部轻加工收敛为最多100组、超限显式partial/group_limit/coverageComplete=false；不承诺通用分页／继续键，cohortRef由规范输入及snapshot派生；同步SC-07，阶段与授权不变。 |
| v0.1-draft 阻断修订 | 2026-12-12 | 新cost首次settle锁定耗时、不复制旧trace最终duration；窗口固定access_log.ts／model finished_at；聚合overflow整结果unavailable；qcfm1固定anchor／过期拒写及同事务存活inquiry验证，其他关联unassigned，不自动升级。SC-04／06–08同步，S1仅文档、NOT RUN，无CLI／运行实现。 |
| v0.2-draft | 2026-12-12 | 增WP09/10与SC11–13：可信消费者／用途、typed资产／动作／版本来源、共享8KiB裁剪、固定消费轻加工分桶及365天覆盖边界；原十SC及四修保留，S1无终稿确权／运行授权／CLI，未实现／NOT RUN。 |
| v1.0 | 2026-12-16 | 终稿确权且开发授权已获得后完成 WP01–WP06／WP09–WP10 实现与本地单测；QCF-v043 与 Docker UAT 仍待统一候选执行，不写成 PASS。 |
| v1.0-s5 | 2026-12-16 | 补齐 revalidation stage 观测与隔离事务回滚故障注入、消除 QCF-09 250ms 观测污染；独立隔离 Docker lean 执行 QCF-v043 全部 14 用例 PASS（exit 0），归档 S5 报告并同步三台至 S5。 |
