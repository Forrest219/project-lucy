# Batch 3／配置助手卫星文档定向复审（Codex CLI）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 审阅者 | Codex CLI |
| 结论 | **有条件通过** |
| 基线 | 分支 `lucy-v0.40`；HEAD `931770adbc8efdea8902f7bea8b9329db1c10211`，叠加本轮读取的当前未提交工作树（含未跟踪草稿） |
| 复审范围 | 仅上轮 H-01／H-02／H-03／M-01–M-04；不新增功能范围 |
| 写入边界 | 仅本复审文件；不修订被审文档，不改运行代码，不执行 git commit／push |

## 1. 结论

**有条件通过。** H-01–H-03 的高风险缺口已闭合，M-04 已闭合；M-01、M-02、M-03 为部分闭合，仍有下述中低文档措辞、引用和验收说明残留。不能登记为「七项全部关闭」或无条件「Codex 通过」。完成 §5 最小清单后，才能将这些残项记为闭合。

本轮只确认合同文字的修订情况。**本结论 ≠ 终稿确权 ≠ 开发授权 ≠ UAT PASS ≠ G-DOC-B1**，亦不表示可上线。六份 Spec 保持 S1／草稿，五套 UAT 保持 NOT RUN；C1b 开发前置仍未满足。本结论不批准实现，也不要求本轮执行运行验收。

## 2. 审阅基线与限制

- 修订核对清单为[上轮审阅 §5](2026-12-03-batch3-ops-satellite-docs-codex-review.md#5-最小修订清单)，具体条目位于 `docs/reviews/2026-12-03-batch3-ops-satellite-docs-codex-review.md:122-133`。
- 写权权威为 [REQ-0161 §5.2.1](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界)，同时核对其 §5.2：`docs/specs/lucy-20261202-lucy-config-control-plane-role-spec.md:100-130`。未用 Program／0170 摘要替代完整有效写权谓词或恢复协议。
- 已读取 Program、C1a、C1b、C2、C3、0179 的六份 Spec／六份 Plan，以及五份 suite；核对 `suite-faces.json`、`docs/README.md`、`docs/plans/README.md`、backlog 草稿区、UAT INDEX、landing 与进度板。设计／entries 仅定向核对相关权威引用、宣称和授权边界。
- 画像对照 `docs/governance/user-personas.md:50-57,99-112,178-203`；流程／豁免对照 `docs/governance/DEVELOPMENT.md:389-423`；验收证据对照 `docs/qa/uat/CONVENTIONS.md:13-34`。
- 本轮为静态文档复审；没有重新审计运行实现，没有运行构建、单测、Docker、服务、MCP 调用、前台浏览器或 UAT。没有验证 demo split、TB-D2 或主列车实现。原有 `package.json`、demo split compose／脚本改动保留原状。

## 3. 七项逐项复核

| 上轮 ID | 本轮判定 | 当前正文证据与理由 |
|---|---|---|
| H-01 | **闭合** | `docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md:31` 已改成四波各自功能合同收口且四套 PASS；明确 C1b 阻塞时不得宣称、不得他波替代。与 Program Spec `docs/specs/lucy-20261203-ops-full-config-assistant-program-spec.md:28-32,55`、Program Plan `docs/plans/lucy-20261203-ops-full-config-assistant-program-plan.md:58` 一致。原「披露即可例外」已移除。 |
| H-02 | **高项闭合；留一处低项措辞** | C1a Spec `docs/specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md:63,100` 已按 Agent 完整有效写权集合区分首次／扩权／失权重授，明确扩权所有者复核、原单钥继续可用且不重复整钥吊销。C3 Spec `docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md:63-65,76-81` 及 suite `docs/qa/uat/suites/ops-config-assistant-credentials/suite.md:18-20` 已分别列出首次与失权重授、扩权原单钥、共享 Role 多 Agent、两种签发顺序、失败／重启与共同恢复围栏；核心流程另明确未确认写权与受影响概念写同围栏、已吊销不复活，并以 0161 为唯一权威。配对 Plan `docs/plans/lucy-20261203-ops-config-assistant-credentials-plan.md:18,25,34` 承接这些项。C3 SC-06／07 的「三组均无／至少一组」措辞仍宜改正，见 §5；不据此重开原高项。 |
| H-03 | **闭合** | 0179 Plan `docs/plans/lucy-20261203-mcp-initialize-current-identity-plan.md:27,36` 与 suite `docs/qa/uat/suites/mcp-initialize-current-identity/suite.md:8,20` 均已明确 integration 夹具必备、SC-05／MII-05 必做，夹具不可得为 BLOCKED 且整套不得 PASS；与 Spec `docs/specs/lucy-20261203-mcp-initialize-current-identity-spec.md:81,119` 一致。suite `:9,27-29` 仍为 NOT RUN／尚无跑次。 |
| M-01 | **部分闭合** | 五套均已注册正确目录、strict 与验收面：`docs/qa/uat/suite-faces.json:6-49`。C1a／C2／C3 分别含 webui＋mcp，C1b／0179 含 mcp。三套 WebUI Plan 与 suite 已补前台浏览器即时计时、页面与 API 分列要求；但五个 MIP 豁免理由均只是草稿／尚无基线，尚未形成有依据的性能豁免或未来验收门槛，详见下文。 |
| M-02 | **部分闭合** | 六套索引已补齐：`docs/README.md:48-53`、`docs/plans/README.md:7-12`。Program Spec `:28-32,67-70,83-87` 已修闭口层级、聚合出口、豁免及术语模板；四子 Spec 的上线关系与三套既有 WebUI 页回归豁免已补；五份原缺项 Plan 已补头部与目标／前置／验收／风险／完成定义。六套 Spec／Plan 本次无机检形态违规。仍有复用流程只泛指服务／Spec、未精确交代 commit 复核至失败恢复的引用残留，详见下文。 |
| M-03 | **部分闭合** | Program 与四子条已各有 P1–P4 四行及变更前后列；但 P3 仍把 Wiki 上传／语义发布／Role 修改／绑 Agent 发钥归为交付运维，部分 P4 行无可核对锚点，Program／C1b 混用交付前状态与功能变更后判定，详见下文。不能仅因四行齐全就判画像合同完整。 |
| M-04 | **闭合** | `docs/plans/lucy-20261203-ops-config-assistant-semantic-publish-plan.md:28` 已加入「授权 tools/list 可见性及无 grant 直调拒绝」，验证列为 SC-01、SC-02、SC-05。五条卫星实施表与 SC 双向编号核对均无漏项／越界；C1b 前置未满足与另需开发授权仍保留于该 Plan `:7-9,16-18`。 |

### M-01 残留：MIP 草稿状态被写作豁免理由

**已完成部分。** C1a／C2／C3 Plan 分别在 `docs/plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md:33`、`docs/plans/lucy-20261203-ops-config-assistant-access-governance-plan.md:31`、`docs/plans/lucy-20261203-ops-config-assistant-credentials-plan.md:30` 写明 WebUI 回归须前台浏览器＋即时计时、页面与 API 分列、缺证不得 PASS。对应 suite 的环境行均已承接；交互合同豁免没有删除原回归 SC。

**未闭合部分。** `docs/qa/uat/suite-faces.json:10-12,19-21,28-30,37-39,46-48` 五套均登记 `mip.status=exempt`，理由同为 `S1 draft NOT RUN no MIP baseline yet`。四子 suite 也复述该句，0179 suite 则没有补适用 MIP 的验收说明。

「目前尚无基线」解释的是尚未执行，不能说明这些 MCP 改动为何可以免做性能对照；合同没有规定该豁免在主张 PASS 前失效。`docs/qa/uat/CONVENTIONS.md:24,32` 要求 MCP 性能对照或有理由的显式豁免。机检对 exempt 仅检查理由长度，见 `scripts/lint/uat-verdict-gate.mjs:179-191`；所以本次 strict 违规 0 不能证明该理由成立。此处仍是上轮 M-01 的验收说明残留，不是要求草稿阶段补跑性能或伪造基线。

### M-02 残留：流程复用引用仍不够精确

当前 C1a Spec `docs/specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md:77-85` 只列 grant→preview／commit／复读，并以「既有 WebUI 服务合同」豁免；C1b Spec `docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md:75-82` 泛指 L25-16 W-B、REQ-0148 及 D8；C2 Spec `docs/specs/lucy-20261203-ops-config-assistant-access-governance-spec.md:82-89` 泛指 REQ-0170 与既有 Admin API。它们尚未在该流程中完整写出提交时复核、持久化、运行确认、失败恢复的顺序，也没有为这些省略段提供精确权威小节链接。上轮 §5 明确要求的「精确豁免」尚未全部完成；治理依据为 `docs/governance/DEVELOPMENT.md:400,420-423`。

C3 的恢复段已有 `docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md:76-81` 的明确顺序与 0161 §5.2／§5.2.1 权威链接，本轮不要求重写它，也不要求新增恢复协议。本项保持中等文档残留，不推定现有服务缺少这些机制。

### M-03 残留：画像归属及依据仍需校准

- **P3 归属。** Program Spec `docs/specs/lucy-20261203-ops-full-config-assistant-program-spec.md:80`、C1a Spec `docs/specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md:112`、C1b Spec `docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md:92`、C2 Spec `docs/specs/lucy-20261203-ops-config-assistant-access-governance-spec.md:99`、C3 Spec `docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md:91`，仍将回 WebUI 上传／发布／改读范围／绑 Agent 发钥写成「交付运维面」。这些是治理操作；画像按任务而非操作者岗位划分，P2 与 P3 定义见 `docs/governance/user-personas.md:50-57,99-112`。MCP 审计可观察性可以单列为 P3 运行观察面的承诺，但不能因此将治理任务整体归入 P3。
- **依据。** Program／C1a／C1b／C3 的 P4 行分别只写「不改报表聚合／不改指标定义／不改定义／不改报表口径」，C2 P4 依据直接为「—」：对应 Spec 分别 `:81`、`:113`、`:93`、`:92`、`:100`。仍缺未触碰路径的归属引用或可核对锚点，未满足画像模板。Program P1／P2／P3 依据中的「子条 SC／各子 Spec SC」也应点名实际编号（Program Spec `:78-80`）。
- **判定时间。** Program Spec `:79-80` 与 C1b Spec `:91-92` 使用「交付前＝／阻塞前＝」作判定。S1／依赖阻塞是交付状态；画像表须说明该功能合同实施后的目标可观察行为。保留草稿状态，不用尚未开发来替代变更后判定。

本轮未据这些文字替作者预填全部 ↑／＝，也未把缺少运行证据当成画像必然下降。这里只保留上轮 M-03 尚未完成的分类与依据修订。

## 4. 未发现问题／保护项核对

| 项 | 定向核对结果 |
|---|---|
| 授权与 UAT 状态分离 | 六份 Spec 头部均仍为 S1／未终稿／未开发授权；五套 INDEX 均 NOT RUN，见 `docs/qa/uat/INDEX.md:11-15`；没有因登记或修订冒充运行 PASS。 |
| C1b 与 Program 出口 | C1b Spec `docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md:47-56` 仍要求 L25-11、G30／G31、D8、终稿与开发授权全部满足。关闭依赖不自动获开发授权；其他波不得代替 C1b 宣称完整助手。 |
| 0179 正交 | Program 子条仍仅四波（Program Spec `:23`）；INDEX `:15` 明确 0179 非 0182 子波，没有新增第五波出口。 |
| 草稿登记边界 | `docs/backlog/README.md:186-197` 保留草稿区与不计活跃完成率分母说明；本次未将其改作活跃功能交付。 |
| landing／进度板未提前放行 | landing `docs/reviews/2026-12-03-batch3-ops-satellite-docs-landing.md:20,24-26` 仍写退回→修订中；进度板 `docs/plans/lucy-20261203-s2-s3-s4-dependency-progress-plan.md:7-9,20,52-54,111-112,128` 保留 Batch 3 修订／REVIEW、D2 与 D4 TODO、G-DOC-B1 未放行。没有把尚未产生的本复审结论先记成无条件通过。 |

## 5. 最小剩余修订清单

仅修下列既有发现的文档残留；不涉及新增功能、运行实现、demo split 或门禁放行。

| 对应项 | 文件／位置 | 最小修订 |
|---|---|---|
| H-02 低项措辞 | C3 Spec SC-06／07（`:63-64`） | 将「对 §5.2.1 三组均无完整有效控制面写／至少一组完整有效控制面写」改为「按 §5.2.1 通用谓词，Agent 完整授权集中无任何有效控制面写能力／已有至少一项有效控制面写能力」。三组是测试预期分组，不是三份授权集合；保留现有首次／扩权／失权重授与恢复判据。 |
| M-01 | `suite-faces.json` 五项 mip；五套 suite 与配对 Plan 的验收说明 | 删除以「S1／无基线」为由的性能豁免。登记适用的已有 [MIP 套件](../qa/uat/suites/mcp-inquiry-performance/suite.md)、用例／场景和[基线规则](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)，写明相关 MIP 未执行或缺可比基线时不得主张本 MCP 面收口。若确有功能边界上的豁免，写清具体不适用原因及性能由何套件承接；不得用时间状态充当原因。当前五套仍保持 NOT RUN，不新增虚构跑次。 |
| M-02 | C1a Spec §5、C1b Spec §5、C2 Spec §4 | 对每个省略的 commit 复核→持久化→运行确认→失败／重启恢复段，补可点击的精确权威章节及不改变语义的复用声明；不能完整复用的部分只补对应规范步骤与 SC 对照。无需重写 C3 的 0161 恢复协议或设计第二套协议。 |
| M-02 低项措辞 | C1a／C2／C3 Plan「浏览器验证」 | 将开头「不适用：交互合同豁免」改为「交互合同豁免仅指不改现有页面；既定 SC 的浏览器回归仍必做」，保留前台、即时计时、API 分列及缺证不得 PASS。 |
| M-03 | Program 与 C1a–C3 Spec「受影响画像」 | Wiki／发布／Role／Agent／Token 的治理操作放回 P2；P3 交付运维写实际部署／升级／恢复路径是否变化，运行观察按已有审计 SC 单独判定并给锚点。P4 未触碰面补具体路径归属引用；Program 逐项列子条 SC（如 C1a SC-09、C1b SC-08、C2 SC-11），消除泛称。把交付状态移回状态栏，画像按实施后的合同承诺判定；若出现 ↓，按原治理补可达补偿与验收编号。 |

主会话如同步 landing／进度板，应准确写「本次复审有条件通过；H 高项闭合，M-01–M-03 残项待修」并链接本文，继续保留 S1／NOT RUN／未开发授权／G-DOC-B1 未过，不升级为终稿或无条件通过。本轮未代改这些文件。

## 6. 补充验证与证据限度

| 实际执行 | 结果 | 限度 |
|---|---|---|
| 六个 Spec／六个 Plan 的对应索引检查 | 12／12 已登记 | 只核对本轮六套，不代查其他条目。 |
| 五条卫星 SC 与 Plan 实施表双向编号检查 | 0175＝12、0176＝10、0177＝14、0178＝12、0179＝10；无重复 SC、无 Plan 漏项／越界 | 编号覆盖不代替语义验收。 |
| 六套 Spec／Plan＋五份 suite 的本地 Markdown 文件链接检查 | 88 个本地文件链接，目标均存在 | 未全量校验 URL、Markdown fragment 或页面渲染；0161 §5.2.1 已另读正文核对。 |
| `node scripts/lint-spec-docs.mjs` | exit 1；本轮六套 Spec／Plan 无违规；全仓输出 10 项 | 输出涉及作者包索引 2 项、进度板形态 7 项、taskboard 文件名 1 项；不据此扩展本轮修订范围，也不声称全仓通过。语义残留 M-02／M-03 不由标题存在性机检证明。 |
| `node scripts/lint/uat-verdict-gate.mjs` | exit 0；101 套，strict 违规 0，legacy 告警 37 | 本批五项缺 faces 已消除；当前 NOT RUN 不触发 PASS 证据检查，MIP 理由的适当性仍须人工核对。 |
| `git diff --check` | exit 2 | Program Plan `docs/plans/lucy-20261203-ops-full-config-assistant-program-plan.md:28-30` 有三处行尾双空格；属低项格式残留，可在文档修订时清理。本轮未代改。 |
| 写入边界核对 | 原有 35 份 dirty／未跟踪文件内容 SHA-256 保持一致；只新增本复审文件 | 不改运行代码、被审正文或 Git 索引；未执行 commit／push。 |

未运行 `lint:spec`、`lint:terminology`、`lint:ia-boundary` 或完整 `lint:spec-suite`；没有任何新增运行或 UAT 通过主张。
