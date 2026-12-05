# Batch 3／配置助手卫星文档残项闭合定向复审（Codex CLI）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 审阅者 | Codex CLI |
| 结论 | **有条件通过** |
| 基线 | 分支 `lucy-v0.40`；HEAD `931770adbc8efdea8902f7bea8b9329db1c10211`，叠加本轮读取的当前未提交工作树（含未跟踪草稿） |
| 复审范围 | [上轮定向复审 §5](2026-12-03-batch3-ops-satellite-docs-codex-rereview.md#5-最小剩余修订清单)：H-02 低项、M-01／M-02／M-03 残项；不新增功能范围 |
| 写入边界 | 仅本文件；不修改其他文件或 Git 索引；不 commit／push |

## 1. 结论

**有条件通过；残项尚未全部闭合。** H-02 的 SC-06／07 低项措辞已闭合；M-02 的流程复用引用与浏览器回归语义已闭合，但按上轮建议改写的三份 Plan 出现低项机检文法冲突。M-01、M-03 仍为部分闭合，不能登记为「残项全部关闭」或无条件「Codex 通过」。本轮没有据此重开上轮已关闭的高项。

**本结论 ≠ 终稿确权 ≠ 开发授权 ≠ UAT PASS ≠ G-DOC-B1**，亦不表示可上线。六份 Spec 仍为 S1，五套 UAT 仍为 NOT RUN；本轮不要求补跑运行验收，也不授权实现。

## 2. 审阅基线与限制

- 闭合标准逐行取自上轮报告 `docs/reviews/2026-12-03-batch3-ops-satellite-docs-codex-rereview.md:76-80`，以当前正文、权威章节、SC、Plan 和 suite 为证据；不以 landing／进度板的「已修」自述代替核对。
- 定向读取 Program 与四子 Spec 的画像、C3 成功标准、C1a／C1b／C2 流程复用段、五份卫星 Plan／suite、验收面注册表，并检查六份 Spec 的现值状态。权威核对涉及 L25-16 §4.1／§6、REQ-0161 §5.2／§5.2.1、REQ-0170 §3.4、MIP 套件与基线规则、画像治理及现行 lint 源码。
- 本轮是静态文档与引用复审；仅执行只读文档检查。没有重新审计运行实现，没有运行构建、单测、Docker、服务、MCP、前台浏览器或 UAT。demo split、TB-D2、主列车实现及全仓其他缺口均不在本轮范围。

## 3. 逐项闭合核对与残留发现

| 上轮残项 | 本轮判定 | 当前证据与理由 |
|---|---|---|
| H-02 低项措辞 | **闭合** | C3 Spec `docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md:63-65` 已分别改成「Agent 完整授权集中无任何有效控制面写能力」与「已有至少一项有效控制面写能力」；SC-08 保留三组测试预期，没有再把三组当成三份授权集合。与 REQ-0161 `docs/specs/lucy-20261202-lucy-config-control-plane-role-spec.md:116,128-130` 一致。首次／扩权／失权重授、原单钥可用及恢复围栏仍保留于 C3 Spec `:63-65,76-81`。 |
| M-01 | **部分闭合** | 五项已删除「S1／无基线」理由，改写为功能边界豁免，并向五份 suite／Plan 补了 MIP 说明；但有效承接及收口条件仍有缺口，且五个 suite 链接全部失效，见下文。 |
| M-02 流程复用 | **闭合（文档引用层）** | C1a／C1b／C2 Spec 分别在 `docs/specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md:85`、`docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md:82`、`docs/specs/lucy-20261203-ops-config-assistant-access-governance-spec.md:89` 明列提交复核、持久化、运行确认、失败／重启恢复，声明语义不变并链接 L25-16 §4.1／§6、0161 §5.2／§5.2.1；C2 另链 0170 §3.4。已核对相关 13 个 fragment 均匹配目标标题。L25-16 的计划再授权、效果前认领、效果确认／恢复分支确实分别位于 `docs/specs/lucy-20261028-v0p25-lucy-ops-control-plane-spec.md:647-672,768-818,958-985`。这是复用合同的闭合，不是其实现已完成的证明。 |
| M-02 浏览器措辞 | **语义闭合；低项形态待修** | 三份 Plan 已明确交互合同豁免不免除既定 SC 浏览器回归，仍要求前台＋即时计时、页面与 API 分列、缺证不得 PASS。对应位置为 C1a Plan `docs/plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md:33`、C2 Plan `docs/plans/lucy-20261203-ops-config-assistant-access-governance-plan.md:31`、C3 Plan `docs/plans/lucy-20261203-ops-config-assistant-credentials-plan.md:30`。但删除「不适用：」前缀后触发现行机检，见下文。 |
| M-03 受影响画像判定（4 画像） | **部分闭合** | Program 与四子条已将 Wiki／发布／Role／Agent／Token 治理归回 P2；P3 已分开交付路径不变与运行观察；Program／C1b 不再用 S1／阻塞状态充当变更后体验。证据为 Program Spec `docs/specs/lucy-20261203-ops-full-config-assistant-program-spec.md:74-81`、C1a Spec `:110-113`、C1b Spec `:90-93`、C2 Spec `:97-100`、C3 Spec `:89-92`（各子 Spec 全路径同本表对应条目及下文）。Program 已点名子条 SC。仍有依据不能支撑判定或缺具体归属引用，见下文。 |

### M-01：性能豁免仍未形成完整、可达的验收承接

**当前正文事实。** `docs/qa/uat/suite-faces.json:10-12,19-21,28-30,37-39,46-48` 五项仍为 `mip.status=exempt`。理由已改为验收控制面写／门禁或 initialize 身份段、「不问数热路径性能」，并称性能由 UAT-MIP 承接。五份 Plan 的验收段则将要求限定为「若影响问询热性能」，且只禁止缺 MIP 时主张「问询性能 PASS」：C1a `docs/plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md:37`、C1b `docs/plans/lucy-20261203-ops-config-assistant-semantic-publish-plan.md:38`、C2 `docs/plans/lucy-20261203-ops-config-assistant-access-governance-plan.md:35`、C3 `docs/plans/lucy-20261203-ops-config-assistant-credentials-plan.md:34`、0179 `docs/plans/lucy-20261203-mcp-initialize-current-identity-plan.md:46`。

**剩余缺口。** 「本套件不测／不宣称问询性能」说明验收分工，尚不能单独证明改动不适用性能对照。正文未给出该条件的可核对边界，也未指定由承接套件执行哪些用例／场景、按何基线规则决定能否收口。尤其 C1b 明含问数装载（其 Spec `docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md:45,69`），C2 明含既有 Token 热读（其 Spec `docs/specs/lucy-20261203-ops-config-assistant-access-governance-spec.md:59`），0179 改写 initialize instructions（其 Spec `docs/specs/lucy-20261203-mcp-initialize-current-identity-spec.md:72-83`）。本轮不推定它们已有性能回退，但目前不能据豁免文字排除对照义务。治理要求针对 MCP 面收口，而非仅针对主动宣称「性能 PASS」：`docs/qa/uat/CONVENTIONS.md:21-26,32-34`。

此外，五份 suite 新增的 MIP 链接均写为 `../../mcp-inquiry-performance/suite.md`，实际解析到不存在的 `docs/qa/uat/mcp-inquiry-performance/suite.md`：

| 文件 | 行 |
|---|---|
| `docs/qa/uat/suites/ops-config-assistant-wiki-content/suite.md` | 9 |
| `docs/qa/uat/suites/ops-config-assistant-semantic-publish/suite.md` | 9 |
| `docs/qa/uat/suites/ops-config-assistant-access-governance/suite.md` | 10 |
| `docs/qa/uat/suites/ops-config-assistant-credentials/suite.md` | 10 |
| `docs/qa/uat/suites/mcp-initialize-current-identity/suite.md` | 9 |

同级套件的正确相对路径为 `../mcp-inquiry-performance/suite.md`。实际承接规则已存在于 `docs/qa/uat/suites/mcp-inquiry-performance/suite.md:26-42`、`docs/qa/uat/suites/mcp-inquiry-performance/cases.md:13-15` 及 `docs/qa/uat/suites/mcp-inquiry-performance/baselines/README.md:19,35-54,64-66`，但本批尚未把适用项与本 MCP 面收口挂实。这里要求完善未来验收合同，**不是要求 S1 阶段执行 MIP 或制造基线**。

### M-02 低项：上轮建议句与现行机检前缀冲突

三份 Plan 已照上轮 §5 建议澄清浏览器义务；该语义修订有效。现行检查 `scripts/lint-spec-docs.mjs:1190-1195` 却要求有效交互合同豁免的配对 Plan「浏览器验证」第一条必须以 `不适用：` 开头。因此本轮实际出现三项 `interaction-contract` 告警；文件尚未跟踪时为告警，进入 Git 跟踪后转为阻塞（见本轮 lint 输出）。

这是**上轮推荐句未兼容现行机检文法**，不能要求作者照抄后又声称机检已全过。最小修订是兼容该前缀，同时明确其仅指交互合同适用性，并完整保留「既定 SC 浏览器回归仍必做」及证据要求；无需改 lint、取消回归或重写流程协议。

### M-03：分类已校准，部分依据仍未闭合

1. **C3 的 P3 审计增强没有对应审计 SC。** `docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md:91` 承诺「Agent／Token MCP 写来源可区分」，判运行观察面 ↑，但依据仅 SC-02、SC-04。这两项实际是窄包绑定／复读，以及 Token 初始化／吊销拒绝（同文件 `:59,61`），没有该审计断言；suite 对应摘要也只承接绑定／Token 路径（`docs/qa/uat/suites/ops-config-assistant-credentials/suite.md:17`）。Program P3 又在 `docs/specs/lucy-20261203-ops-full-config-assistant-program-spec.md:80` 复用了这两个 C3 编号。需给出能验证该审计承诺的实际合同锚点及验收承接，或据实际承诺调整判定；不能用绑定／初始化成功替代审计可区分性。本项不推定运行实现缺少审计。
2. **至少 C2 的 P4 未触碰面仍缺具体路径归属引用。** `docs/specs/lucy-20261203-ops-config-assistant-access-governance-spec.md:100` 已将「—」改成「不改 ACL 外的指标定义与报表聚合出口」，但仍无归属文件、具体页面／合同引用或验收锚点。Program P4 的「不改 semantic-layer 聚合口径与管理层报表出口」也仍为泛称（`docs/specs/lucy-20261203-ops-full-config-assistant-program-spec.md:81`）。应补可核对的实际归属，不能只把空白替换为概括句。C1a／C3 P4 已至少补出具体文件 `webui/server/semantic-layer.ts`，不再按上轮原状一并判为空引用。

画像依据要求见 `docs/governance/user-personas.md:110-112,199-203`。定向五问结论：触及 P1 问数保护、P2 两治理子面、P3 运行观察；交付路径与 P4 主张不变。变更前后目标行为已写出，现有缺口在上述证据映射。五张表未声明 ↓，本轮也没有运行证据可判实际下降；未发现需新增画像的证据，不据此推定存在无补偿 ↓。分类修正有效，画像合同整体仍不能记完全闭合。

## 4. 未发现问题／保护项

| 项 | 本轮定向核对结果 |
|---|---|
| 高项保护 | H-02 原首次／扩权／失权重授及同一恢复围栏未因低项改词删除；见 C3 Spec `docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md:63-65,76-81`。不重开已关闭高项。 |
| Program 与 C1b 出口 | Program 仍要求四波各自合同收口且四套 PASS，C1b 阻塞不能被其他波替代：`docs/specs/lucy-20261203-ops-full-config-assistant-program-spec.md:28-32,55`。C1b 四项开发前置仍在：`docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md:47-56`。 |
| 状态未升级 | 六份 Spec 的 `:18-19` 均保持 S1／未终稿／未开发授权；测试台 `docs/qa/uat/INDEX.md:11-15` 五套仍为 NOT RUN，无新增跑次。0179 仍为正交条目，非 0182 子波（INDEX `:15`）。 |
| integration 必做 | 0179 Plan `docs/plans/lucy-20261203-mcp-initialize-current-identity-plan.md:27,36` 与 suite `docs/qa/uat/suites/mcp-initialize-current-identity/suite.md:8,21` 仍要求 integration 夹具及 MII-05，缺夹具 BLOCKED、整套不得 PASS。 |
| 门禁边界 | landing `docs/reviews/2026-12-03-batch3-ops-satellite-docs-landing.md:20,24-26` 与进度板 `docs/plans/lucy-20261203-s2-s3-s4-dependency-progress-plan.md:7-9,52-54,111-112` 仍保留 S1／NOT RUN／未开发授权／G-DOC-B1 未过；但其中「残项已修」只是待核主张，不能据此认定本轮全部闭合。本轮不代改这些文件。 |

## 5. 最小剩余修订清单

| 对应项 | 最小修订与闭合标准 |
|---|---|
| M-01 | 修正五份 suite 的 MIP 相对链接；在 suite-faces、五份 suite／Plan 一致登记适用 MIP 用例／场景及基线规则，并明确相关对照未跑或缺可比基线不得主张本 MCP 面收口。若保留功能豁免，须明确具体不适用边界、性能承接项及其证据条件，不能仅以「本套件不宣称性能」获得功能 PASS。保持当前 NOT RUN，不补虚构跑次。 |
| M-02 低项 | 三份 Plan 的「浏览器验证」兼容现行 `不适用：` 文法，同时保留豁免仅限交互合同、既定 SC 前台浏览器回归必做及分列计时要求；三项新增告警应消失。流程复用段已闭合，无需再改第二套恢复协议。 |
| M-03 | 为 C3 P3「审计来源可区分」及 Program 对应聚合给出匹配的验收锚点／承接，或校准承诺与判定；给 C2／Program P4 的未触碰路径补实际归属引用。保留已纠正的 P2／P3 分类与实施后体验口径。 |

无需再改已闭合的 H-02 SC-06／07。上述仅为原残项及其修订引起的形态问题，不包含运行开发、demo split、TB-D2、终稿确权或门禁放行。

## 6. 补充验证与证据限度

| 实际执行 | 结果 | 限度 |
|---|---|---|
| 六套 Spec／Plan＋五份 suite 的本地 Markdown 文件链接检查 | 17 份文件，110 个本地文件链接；5 个失效，均为新增 MIP suite 链接 | 不含全仓链接、外部 URL 或页面渲染。 |
| 三段流程豁免的 fragment／目标正文检查 | 13 个 fragment 均匹配目标标题；权威正文含相应复核、持久化、确认与恢复顺序 | 不等于运行实现通过；未声称全仓 fragment 检查通过。 |
| `node scripts/lint/uat-verdict-gate.mjs` | exit 0；101 套，strict 违规 0，legacy 告警 37 | `scripts/lint/uat-verdict-gate.mjs:179-191` 对 NOT RUN 不检查 PASS 证据，exempt 只检查理由长度；不能证明性能豁免成立或新增 MIP 链接有效。 |
| `node scripts/lint-spec-docs.mjs` | exit 1；全仓原有 10 项阻塞，另有本批 3 项未跟踪文件的 `interaction-contract` 告警 | 三项见 M-02；原有作者包索引、进度板形态、taskboard 文件名问题不扩入本轮修订范围。不能声称本批无形态告警或全仓通过。 |
| `git diff --check` | exit 2 | 原有 Program Plan `docs/plans/lucy-20261203-ops-full-config-assistant-program-plan.md:28-30` 三处行尾双空格仍在；未代改。该命令不覆盖未跟踪文件。 |
| 写入边界核对 | 本轮开始时的 36 份 dirty／未跟踪文件 SHA-256 与 Git 索引保持一致；仅新增本报告 | 不改被审文件、不改运行代码，不 commit／push。 |

未运行 `lint:spec`、`lint:terminology`、`lint:ia-boundary` 或完整 `lint:spec-suite`。以上均为静态复审证据，不是测试台结果或发布取证。
