# Batch 2／TB-D3 独立文档审阅

| 字段 | 内容 |
|---|---|
| 日期／审阅人 | 2026-12-03／Codex CLI |
| 结论 | **有条件通过** |
| 审阅对象 | 当前工作树中的 TB-D3 文档合同与映射，包含未提交修改及未跟踪文档 |
| 基线 | `lucy-v0.40`，HEAD `f7ab54edcf5ab1485d0acf4b7f6fb3d942627e7a` |
| 权威对照 | REQ-0161 Spec **v0.5 §5.2.1**；本轮已比较文件字节与 `git show HEAD:<path>`，一致 |
| 修改范围 | 本轮仅写入本审阅文件；不修订被审文件，不改运行代码，不执行 commit／push |

## 结论

三组预期在规范正文及其引用关系中核心一致：首次获写须持久吊销后重签；已有写权的双向扩权须所有者复核，原有效单钥继续可用且不重复整钥吊销；失权重授、并发及失败恢复消费同一通用谓词。**本轮未找到同一授权前提、同一请求同时“必须吊销／不得重复吊销”的阻塞反例。**

但 TB-D3 自交付的“逐场景对照”存在漏映射与错映射，进度板有悬空证据链接，另有版本及现值残留。发现共 **高 2 项、中 2 项、低 3 项，阻塞 0 项**。完成下述最小修订并定向复核后，才可将 TB-D3 登记为文档出口已核；本结论不自动升级进度板。

**本审阅不是 TB-D4，不放行 G-DOC-B1，不授予 REQ-0170／概念增补开发授权，不宣称 UAT PASS、功能合同收口或可上线。** TB-D2／0171、demo split、REQ-0175–0179 卫星稿不在本轮。

## 审阅基线与限制

- 已打开用户指定的 16 份文件正文，按 Spec → Plan → UAT → 术语／架构 → 对照与进度逐项核对；未以“已定稿／已对齐”自述作为闭合证据。
- 补读 Taskboard Lane D、LCR 套件、测试台及 REQ-0170 镜像行，仅用于核验本批要求及其引用的现值；未审 TB-D2 实施内容。
- 这是静态文档审阅。未开展运行代码正确性审阅，未执行构建、单元测试、服务、Docker、真实 MCP、浏览器、性能、故障注入或 UAT；本文中的“有用例／有判据”均不表示已运行。
- 保留进入本轮前所有工作树改动。`test-layers-and-release-gates.md` 当前差分为 REQ-0180 作者工具计划登记（106–116 行），不计作 TB-D3 功能交付，也未扩展审阅该作者工具实现。

## 发现列表

### H-01｜高：TB-D3 对照表没有交付 Taskboard 要求的完整逐场景映射

证据：`docs/plans/lucy-20261203-s2-s3-s4-dependency-taskboard-plan.md:82–89` 点名各配对 Plan、LCR-07A／B／C、AOC-18，并列出三组内具体场景；`docs/reviews/2026-12-03-tb-d3-write-right-alignment.md:14–18` 实际只有三行归组。

具体缺口：

1. 表中没有任何 Plan 列／任务出口，也没有 LCR-07A。不能追溯 0170 Plan 步骤 4b、W-B 首次／W-C 复核与概念 Plan S8 的归属。正文其实已有对应任务：`docs/plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md:42,55–56`、`docs/plans/lucy-20261109-concept-registry-lucy-ops-control-plane-plan.md:75,93`。
2. 第 1 行将 OPS-CONCEPT-08 映射给“无写权／仅概念只读 → 任一写”，但该用例前置是**已有有效 Wave-1 写权**（`docs/qa/uat/suites/ops-concepts/cases.md:194–199`）。首次概念获写对应 06（178–180 行），08 对应第 2 组扩权，不能作为首次转换证据。
3. 第 3 行没有映射承担概念侧并发／终态失败／重启的概念 06（`docs/qa/uat/suites/ops-concepts/cases.md:180–185`），只列 AOC-18 与 LCR-07B／C；LCR-07C 并不定义这些故障步骤。Wave-1 两顺序、失权重授及共享 Role 的具体映射是 LCR-07A，故障与终态恢复是 LCR-07B（`docs/qa/uat/suites/lucy-config-control-plane-role/suite.md:37–39`）。

影响是**交付对照漏项／证据归属错误**；不是声称上述正文完全没有覆盖。应修对照表后再供 D4 消费，不能凭三组标题齐全认定已逐场景闭合。

### H-02｜高：进度板 8 处 Markdown 链接没有仓库目标

`docs/plans/lucy-20261203-s2-s3-s4-dependency-progress-plan.md:51,121` 将 TB-D1 来源写成相对链接 `(aebdaba7-a30b-4777-bc88-4e492bcd33e5)`，实际解析至 `docs/plans/aebdaba7-a30b-4777-bc88-4e492bcd33e5`，目标不存在。

同文件 60、61、122 行的 `78bfc030-d95e-4b44-931b-faa164c0f013`，以及 69、90、123 行的 `af983906-5b99-4b16-a9e2-7808c3debb53` 也均不存在相对文件目标。这些是裸 UUID，不是可解析的仓库证据链接。后六处仅核验链接存在性，不评价其批次外工作结论。

TB-D1 的权威正文可直接引用，不必以不可打开的会话标识承接已完成来源。依据 Taskboard `docs/plans/lucy-20261203-s2-s3-s4-dependency-taskboard-plan.md:51`，文档门禁需要正文锚点、实际差分及复审记录；UUID 可以保留为普通标识，不能冒充可打开的文件证据。

### M-01｜中：0170 Plan／UAT 把已有 LCR 跑次写成“NOT RUN／尚无”

- `docs/plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md:32` 写 LCR 当前 NOT RUN／尚无。
- `docs/qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md:79` 写“当前该套件 NOT RUN，尚无 LCR 跑次”。

但 `docs/qa/uat/suites/lucy-config-control-plane-role/suite.md:16,50–52` 已登记 2026-12-03 Docker 集成跑次、整套 **BLOCKED**；`docs/qa/uat/INDEX.md:19` 一致。LCR-07C 自身仍明确 NOT RUN（LCR suite 39 行）。应区分“已有局部跑次”与“本批依赖分项尚无齐全证据”，不能整套抹为尚无执行。

这没有把失败写成通过，故不列阻塞；但会误导后续执行方重复建立基线或错误判断依赖状态。

### M-02｜中：0170 现值镜像仍停在 v1.8，不能支持“镜像已同步”的自检结论

SOT 为 `docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md:7,18–19` 的 v1.10／S2／待开发授权／UAT NOT RUN。被审需求正文、Plan、套件分别在 13、17、15 行已同步。

但补读到的 `docs/backlog/README.md:28`、`docs/governance/e2e-ledger.md:35`、`docs/qa/uat/INDEX.md:14` 仍展示 v1.8 现值；不是历史记录栏目。`docs/reviews/2026-12-03-permission-and-mcp-grant-final-review.md:48` 的“8 处现值镜像匹配 SOT”因此不能作为当前工作树的核验结论。

三处仍保留未授权／NOT RUN，未发现授权越界；问题是现值未同步。修订时只更新现值行，保留历史跑次与历史确权记录。

### L-01｜低：REQ-0161 Spec 被误写为 v0.6，共 3 处

权威 Spec 头部为 **v0.5**（`docs/specs/lucy-20261202-lucy-config-control-plane-role-spec.md:7,18`），以下均错：

- `docs/design/design-2026-12-03-permission-and-mcp-grant-architecture.md:12` 的基于材料“REQ-0161 v0.6”。
- 同文件 `:344` 的 SYNC-02“REQ-0161 v0.6 §5.2／§5.2.1”。
- `docs/reviews/2026-12-03-req0170-v19-sync-01-02.md:46` 的优化回填“v0.6 §5.2／§5.2.1”。

`docs/reviews/2026-12-03-permission-and-mcp-grant-final-review.md:9` 与 TB-D3 对照 8 行已正确写 v0.5。注意 **LCR Suite 自身版本 v0.6**（LCR suite 7 行）不是笔误，不应全局替换；概念 Spec 的历史 v0.6 也应保留。

### L-02｜低：配套四场景的依据表仍把 0170 v1.9 待复核当现值

`docs/design/design-2026-12-03-permission-configuration-scenarios.md:167` 写“REQ-0170 v1.9；该修订当前待复核、待开发授权”，与当前 Spec v1.10 及其 19 行状态不一致。该文件 9、13 行已经区分文档定稿与待实现目标，故这是局部旧依据残留，应更新版本及文档复核状态，继续保留待开发授权／NOT RUN。

### L-03｜低：“同文”自述实际是缩写摘要；若继续维护副本，应避免降低约束语气

`docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md:128–132` 的三条不是 REQ-0161 `:128–130` 的逐字同文，而是摘要。概念正文则分散在 D24、§4.1.1 与 SC-23，`docs/reviews/2026-12-03-tb-d3-write-right-alignment.md:10` 仍统称“映射同文”。

例如概念 Spec `:80,143`、概念 cases `:198` 采用“不强制／不要求再次整钥吊销”，权威第 2 组采用“不重复整钥吊销、原有效单钥可继续使用”。结合概念 SC-23（275 行）及 cases 198 行“原有效 Token 可完成 preview”的正向断言，当前没有形成必须重吊销的相反合同；但摘要标识与语气应统一，避免后续只摘录弱句。宜直接引用唯一正文，并明确摘要不替代其完整不变量。

## 三组预期的独立逐场景核对

下表记录本次实际核对结果，供 H-01 修订对照表使用；**不是 UAT 结果表**。0170 的共同映射为 Spec §3.4／SC-21（124–136、251 行）、AOC-18（45 行）；实施为 Plan 4b／W-B／W-C（42、55–56 行）。概念实施为 Plan S8（75、93 行）。

| 组／具体场景 | 必须保留的预期 | 已找到的文档落点 | 核对结论 |
|---|---|---|---|
| 1：仅数据面 → Wave-1 写 | 全部转换前旧 Token 持久吊销，确认后所有者重签 | 0161 §5.2.1 组 1；0170 SC-21／AOC-18；LCR-07 | 正文覆盖；D3 应单列该起点 |
| 1：仅概念只读 → Wave-1 写 | 概念只读不算已有写权，仍走首次转换 | 0161 组 1；LCR-07C 的只读对照；0170 SC-21／AOC-18 | 覆盖，不能混用 07C 的“已有概念写”主分支 |
| 1：两种无写起点 → 三项概念写，逐工具 | scan／set_canonical／reject 分别验旧钥持久吊销、新钥合法 preview | 概念 D24／§4.1.1.1–2／SC-23；概念 06 第 1–3 步（178–180 行） | 覆盖；D3 第 1 行应映射 06，不以 08 替代 |
| 2：已有概念写 → Wave-1 写 | 所有者复核；原有效单钥继续可用、不重复整钥吊销；运维拒绝且无写入 | 0161 组 2；LCR-07C；0170 SC-21／AOC-18；概念 08 第 4 步回指 | 覆盖，Wave-1 独立效果归 LCR |
| 2：已有 Wave-1 写 → 概念写 | 同上，另验概念实例级范围和合法 preview | 概念 §4.1.1.3／SC-23；概念 08 第 1–3 步；AOC-18 | 覆盖，概念业务效果不并入 0161 AC |
| 3：完全失权后重授 | 回到首次转换，不套用扩权豁免 | 0161 组 3／§5.2.1；LCR-07A；概念 06 第 3 步、08 第 4 步 | 覆盖；D3 漏 07A |
| 3：共享 Role 影响多个 Agent | 按完整授权逐 Agent 满足不变量，整笔生效或安全拒绝 | LCR-07A；概念 06 第 4 步；0170 §3.4／AOC-18 | 覆盖；D3 漏 07A、概念 06 |
| 3：普通凭据先提交 | 后到首次授予安全拒绝，直到新增普通凭据也已持久吊销 | 0161 §5.2.3；LCR-07A；概念 06 第 4 步引用共同窗口规则 | 通过引用覆盖；D3 应独立成行 |
| 3：授予先提交 | 后到签发／续期按最新控制面权限复核，旧快照无效 | 同上 | 通过引用覆盖；不得与上一顺序合成一次尝试 |
| 3：吊销持久化失败 | 不推进 ACL／授权，不交付未完成的新凭据 | 0161 §5.2.4；LCR-07B；概念 06 第 5 步 | 覆盖；D3 应映射 07B＋概念 06 |
| 3：吊销成功、ACL／运行确认失败 | 吊销不可回滚，未确认写权不得开放 | 同上；概念 §4.1.1.2；概念 Plan 回滚 113 行 | 覆盖 |
| 3：授权已写、终态无法确认 | 持久意图与恢复围栏保护未确认写权，不把效果未知写成无副作用 | 0161 §5.2.4／组 3；LCR-07B；概念 06 第 5 步（182 行） | 覆盖；0170 SC-21 摘要未展开，但复用协议与概念用例有明文 |
| 3：进程重启、恢复、重试 | 同一围栏包含受影响概念写；已吊销 Token 不复活；确认完成前不交付明文 | 0161 组 3／§5.2.4；0170 §3.4；概念 §4.1.1.2、06 第 5–6 步；两 Plan 恢复条款 | 覆盖；D3 第 3 行不能仅列 LCR-07C |

## 未发现问题与必审文件覆盖

| 必审文件（路径均相对仓库根） | 实际核对正文／结论 |
|---|---|
| `docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md` | 19、28–30、105–136、250–255 行：待授权／NOT RUN；通用首次与双向扩权分开；Wave-1 出口未扩；见 L-03 |
| `docs/plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md` | 17–19、42、50–66 行：SC-20／21 首次 W-B、W-C 复核；开发另授权；见 M-01 |
| `docs/backlog/entries/REQ-0170-enterprise-admin-ops-consumer-roles.md` | 11–15、19、28–34 行：S2／v1.10／待开发授权／NOT RUN；概念独立出口 |
| `docs/qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md` | 15–19、40–45、54–85 行：AOC-17／18 未执行；后续架构用例独立；见 M-01 |
| `docs/specs/lucy-20261109-concept-registry-lucy-ops-control-plane-spec.md` | 9–10、22、80、139–144、275 行：历史 SC-01–22 与 SC-23 分列；新增合同待授权，未借历史 R4 开工；见 L-03 |
| `docs/plans/lucy-20261109-concept-registry-lucy-ops-control-plane-plan.md` | 8–10、31、75、93–97、113 行：S8 与恢复／独立证据有出口；不复活已吊销 Token |
| `docs/qa/uat/suites/ops-concepts/suite.md` | 13–22、38–39 行：历史 PASS 有旧跑次范围，06／07／08 NOT RUN，未写 SC-23 PASS |
| `docs/qa/uat/suites/ops-concepts/cases.md` | 174–199 行：首次、只读／实例范围与扩权分用例；包含终态失败及重启；合法 preview 明确要求有效目标 |
| `webui/docs/00-product-terminology-standard.md` | 197、736–737、1064–1104 行：主称、机器 ID 兼容及站点／能力分轴明确；统一首次定义与待开发边界有明文；见 L-03 |
| `docs/design/design-2026-12-03-permission-and-mcp-grant-architecture.md` | 15、232–263、335–347 行：文档定稿与运行分离；全部写权统一判首次；见 L-01 |
| `docs/design/design-2026-12-03-permission-configuration-scenarios.md` | 9–13、85–88、150、167–175 行：区分首次与扩权、当前入口与待实现；见 L-02 |
| `docs/reviews/2026-12-03-req0170-v19-sync-01-02.md` | 9、29、42–51 行：原稿标作历史；优化回填中的版本有误，见 L-01 |
| `docs/reviews/2026-12-03-permission-and-mcp-grant-final-review.md` | 9、15–28、34–35、48–56 行：未把文档检查当运行通过；镜像检查自述不可替代现值，见 M-02 |
| `docs/reviews/2026-12-03-tb-d3-write-right-alignment.md` | 7–24 行：保留 G-DOC-B1 与运行授权边界，但逐场景交付不完整，见 H-01／L-03 |
| `docs/governance/test-layers-and-release-gates.md` | 13–19、44–48、106–116 行：分层与文档检查边界不代替 UAT；当前新增 REQ-0180 登记不属于本批 |
| `docs/plans/lucy-20261203-s2-s3-s4-dependency-progress-plan.md` | 7–12、20、30、51–54、109–110 行：D3 REVIEW、D4 TODO、G-DOC-B1 TODO；0170 仍待开发授权；见 H-02 |

画像核对：0170 Spec 261–272 行覆盖四画像及子面，P2 权限授权面下降有 Admin 代签／单钥装机补偿，挂 AOC-05／06／16；P1 纯 MCP 主路径有 SC-12／AOC-09 与 AOC-16／18 的成功对照。本批只审文档，未证明这些补偿在运行态成立；没有新增导航授权或用户可见路径变更。

## 最小修订清单（文件＋段落＋期望句子）

以下是**待修订内容**，本轮未代改被审文件。可只做这些文档修订，不需修改运行代码或增加运行 UAT。

| 对应发现 | 文件与段落 | 最小修订与期望句子 |
|---|---|---|
| H-01 | `docs/reviews/2026-12-03-tb-d3-write-right-alignment.md`「逐场景对照」 | 按上表拆出两种首次起点、两方向扩权、失权重授、共享 Role、并发两顺序、各失败点与重启；增加 Plan 出口列。明确：“0170 Plan 4b／W-B 首次、W-C 复核；概念 Plan S8。首次概念写映射 06，反向扩权映射 08；并发／共享 Role／重授映射 LCR-07A＋概念 06，失败／终态／重启映射 LCR-07B＋概念 06。各项均待独立同候选证据，不放行 G-DOC-B1。” |
| H-02 | `docs/plans/lucy-20261203-s2-s3-s4-dependency-progress-plan.md` 51、121 行；60／61／69／90／122／123 行 | TB-D1 改为可打开的 Spec §5.2.1 链接，并写：“TB-D1 基线为 REQ-0161 Spec v0.5 §5.2.1；G-DOC-B1 仍待 D2／D3／D4。” 其余 UUID 若仅会话标识则改普通代码文本，句式为“会话标识：`<UUID>`；仓库证据见本行实际工件”。不得虚构文件或把不存在的 UUID 继续排成证据链接。 |
| M-01 | `docs/plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md`「开工前置」；`docs/qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md`「REQ-0161 依赖与跑次」 | 将 LCR 尚无执行改为：“LCR 已有 2026-12-03 Docker 集成跑次，整套 BLOCKED；LCR-07C 仍 NOT RUN。已有局部结果不代替 AOC-06／18 所需同候选独立依赖证据；REQ-0170 本套仍 NOT RUN。” 链接现有具名跑次，勿推导其他 LCR 分项已通过。 |
| M-02 | `docs/backlog/README.md` REQ-0170 行；`docs/governance/e2e-ledger.md` REQ-0170 行；`docs/qa/uat/INDEX.md` AOC 行 | 用 Spec 现值更新 v1.8 镜像，期望核心句：“S2｜终稿已确权（v1.10）。待开发授权。UAT：NOT RUN。≠ 可上线。” 确权说明按 SOT 完整复制；需求池 Spec 标签改 v1.10；历史 v1.8 审阅仅作为历史指针保留。 |
| M-02 | `docs/reviews/2026-12-03-permission-and-mcp-grant-final-review.md`「验证记录」48 行 | 保留原检查历史，追加：“该项为当次检查快照；Batch 2 独立复核发现三处 0170 镜像仍为 v1.8，后续修订及复验结果另记，不以本行替代当前工作树核验。” 修复后再附实际复验结论。 |
| L-01 | `docs/design/design-2026-12-03-permission-and-mcp-grant-architecture.md`「基于材料」、SYNC-02；`docs/reviews/2026-12-03-req0170-v19-sync-01-02.md` 优化回填 | 三处 REQ-0161 Spec v0.6 改 v0.5。回填期望句：“REQ-0161 Spec v0.5 §5.2.1 是通用写权转换权威基线；0170 §3.4 与概念 D24 消费同一谓词。” 不改 LCR Suite 自身 v0.6 或概念历史版本。 |
| L-02 | `docs/design/design-2026-12-03-permission-configuration-scenarios.md` §7 依据表第 1 行 | “REQ-0170 v1.10；文档终稿已确权，运行仍待开发授权，新增 UAT NOT RUN。” |
| L-03 | `docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md` §3.4 三组标题及本次修订记录；`docs/reviews/2026-12-03-tb-d3-write-right-alignment.md` 自检结论 | 将“同文”改为：“以下为 REQ-0161 v0.5 §5.2.1 三组统一预期的等价摘要；完整判定、顺序及恢复不变量以该节为准。” 对照结论写“逐场景映射”，不要以概括自述替代实际表格。 |
| L-03 | `docs/specs/lucy-20261109-concept-registry-lucy-ops-control-plane-spec.md` D24／§4.1.1.3；`docs/qa/uat/suites/ops-concepts/cases.md` 08 第 3 步；`webui/docs/00-product-terminology-standard.md` 首次控制面写权行；`docs/design/design-2026-12-03-permission-configuration-scenarios.md` §3 第 6 步 | 统一扩权句为：“已有有效控制面写权后新增工具／范围须所有者复核；本次扩权不重复整钥吊销，原有效单钥在复核生效后继续可用。” 保留失权后重授回到首次转换的条件。 |

## 补充验证

| 本轮实际执行 | 结果与边界 |
|---|---|
| 权威文件与 HEAD 字节比较 | 一致；REQ-0161 v0.5 为已提交基线，不采用架构误写的 v0.6 |
| 16 份指定文件 Markdown 本地链接路径检查 | 检查 170 处路径引用，8 处目标不存在，均为 H-02 列明的进度板 UUID；该检查不验证 URL、Markdown 片段锚点或业务语义 |
| 指定文件 `git diff --check -- <16 paths>` | exit 0；只证明已有跟踪差分无空白错误，不证明未跟踪文档形态或语义正确 |
| 定向正文／版本／授权／跑次交叉核验 | 结果见发现、逐场景表及覆盖表；未照录历史 lint 结果为本轮执行结果 |
| 构建、自动化测试、Docker、MCP、浏览器、性能、故障恢复、UAT | **本轮均未执行**；不影响本次静态文档审阅边界，亦不构成运行就绪证据 |

修订后复核应重查 H-01 的每一场景行、H-02 的链接目标及 M／L 项现值；TB-D2 完成后，再由 TB-D4 按完整 D1–D3 基线独立决定 G-DOC-B1。
