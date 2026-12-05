# REQ-0183 v0.2-draft 文档修订记录

| 字段 | 内容 |
|---|---|
| 日期／修订人 | 2026-12-04／Codex |
| 需求 | [REQ-0183](../backlog/entries/REQ-0183-mcp-detail-grain-and-filter-ref-honesty.md) |
| 文档 | [Spec](../specs/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md) · [Plan](../plans/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-plan.md) · [UAT](../qa/uat/suites/mcp-detail-grain-filter-ref/suite.md) |
| 基线 | lucy-v0.40／HEAD `bfb2582c7af7`，已有 dirty 工作树；四份初稿原为未跟踪文件 |
| 授权 | 委托人「批准你修订」；本轮仅修订文档／验收登记，不执行运行开发、不提交 Git |
| 状态 | S1；v0.2-draft 修订待复核；未终稿确权／未开发授权；UAT NOT RUN；≠ 可上线 |

## 初审结论与本次边界

v0.1-draft 初审退回：3 项 P1、2 项 P2。以下保留原发现和当前源码证据，将其映射到新的规范、实施顺序与验收断言；“已回写”只表示文档修订，不表示实现修好或 UAT 通过。

本次没有重跑初稿所称 Docker／MCP 复现，没有运行构建、功能测试、浏览器或数据库操作。机器文档门禁结果单列在后。原有失败／未执行状态不因修订消失。

## 五项发现与修订映射

| ID／级别 | 原发现与源码依据（本轮所用工作树） | 规范修订 | Plan／验收映射 | 文档处置 |
|---|---|---|---|---|
| F-0183-01／P1 | 仅修 unresolved 漏掉已知引用；`acl.ts:589–625`、`:2872–2873` 的实际表采集也遍历取值 | D-F1／F3／F4；§4 两集合共享引用位 tokens，不全局按 value 键名跳过 | Plan 4／5／6；SC-F04–F10，尤其 F07 可见／无权表名字面真实成交 | 已回写；运行未验证 |
| F-0183-02／P1 | 全列不保证逐行；`hive/source-closure.ts:476–478` 无主键用全列；`mcp-proxy.ts:2129–2155` 加 dimensions 与 count | D-G1–G4；可信治理／主键依据才可 fallback；扫描全列／未知依据诚实拒绝，不宣称已恢复逐行 | Plan 0／1／2；SC-G01／G03／G07／G10，D 无键重复行拒绝与 K 相同业务值多行成交并验 | 已回写；无可信行标识的逐行引擎不在本条出口 |
| F-0183-03／P1 | grain 注入在字段复核之后；`acl.ts:5604–5609` 对比 `mcp-proxy.ts:8837–8848` | D-G5／G6；最终展开引用同代复核，零上游拒绝、不泄露隐藏列，兼容模式亦受约束 | Plan 3；SC-G08／G09；发布已拦的组合明确分列不可达，仍需可达 MCP 负控与内部复核单测 | 已回写；未主张已证明运行时泄露或已修复 |
| F-0183-04／P2 | 仅“非 source_ambiguity_gate”可把其他失败算通过；JSON／values／内部入口覆盖不足 | SC-F01–F10 强化为真实执行＋过滤 oracle；D-F4 冻结公开形态，不凭修订扩协议 | Plan 5／7／8；UAT 夹具／执行与 oracle／判定纪律；全部 20 SC 与子臂必做，真无 grain 不可选 | 已回写；单测／真实 MCP 证据分列 |
| F-0183-05／P2 | INDEX 已登记但 suite-faces 缺项；`scripts/lint/uat-verdict-gate.mjs:140–142` 对此生成 missing-faces-declaration | 注册 UAT-SUITE-MCP-DETAIL-FILTER-REF：strict／mcp、正确目录、显式 MIP 豁免理由 | suite-faces／INDEX／UAT 同步；MIP 豁免仅覆盖本套件语义，不主张性能通过 | 已登记；门禁结果见下 |

## 四画像与主路径复核

| 审查项 | 文档判断与证据 | 限制 |
|---|---|---|
| P1 问数方 | 问数面预期 ↑，报告面 ＝；SC-G01／G04 保护合法成交，F01／F02／F07–F09 验证真实过滤；G07／G08 的诊断不冒充原任务成功 | 无 overlay 默认原已拒绝；未暴露列原不在合法数据合同内。本条不新增无逃生的合法路径拒绝，运行证明仍 NOT RUN |
| P2 治理方 | 预期 ↑；grain 来源可对账、过滤值不增加权限目标；未新增配置入口 | SC-G03／G08／G10、F07 待执行 |
| P3 运维方 | ＝；不新增部署流程，不改 health／version／部署脚本，保持现有恢复边界 | SC-G09 的局部故障／恢复取证待执行，不推导现场交付 |
| P4 管理层 | 口径质量面预期 ↑，业务结果面 ＝；重复行不会仅靠模式标签宣称真明细 | SC-G07 待执行，不把文档门禁当成价值兑现 |

画像集未新增；没有把未授权／不可信粒度路径当成合法路径下降的补偿借口。无可信行标识来源的逐行读取仍是明确残余边界，不称为本次已修。若后续实施要收紧既有合法路径或新增物理读取能力，须修订本合同及画像／验收，再按授权边界执行。

## 落盘清单人工核对

依据 DEVELOPMENT.md 的 22 项逐项核对，机器结果不替代内容审查。

| 项 | 处置 |
|---|---|
| 1／9 | Spec／Plan 日期与 slug 一致；版本仅写元数据，台账号无 |
| 2 | 核心流程涵盖同代 grain、先对象授权后最终字段复核、两来源集合与 query／explain 分支 |
| 3／4 | 元数据、S1 状态／授权边界与 Plan 五类小节齐全 |
| 5 | Terminology Compliance 含规定两行；grainOrigin／detail_reason 明确定义 |
| 6 | 无 WebUI 设计系统变更，不适用 |
| 7／14／15 | 需求正文、常青池、文档／Plan 索引、测试台、e2e-ledger 同步；suite-faces 补项 |
| 8 | 未新增命令或 CI job，不适用新增登记 |
| 10 | 文档机器检查结果见下；不作为运行验收 |
| 11／12 | 闭口层级为功能合同，出口与残余范围明确；未引入已作废现值措辞 |
| 13／18／21 | 非 WebUI 交互合同有效豁免；不改导航，浏览器／导航独立确认不适用 |
| 16／17 | 四画像及主路径判断见上；成功／拒绝／恢复臂均纳入 UAT，结果 NOT RUN |
| 19／20 | 中文状态，Spec／Plan／需求台均 S1；文档修订批准不升为终稿确权或开发授权 |
| 22 | Plan／UAT 明确先 Day-0 子集，再补全必做项；长时高频另档 |

## 文档验证

| 检查 | 本次结果 | 范围／限制 |
|---|---|---|
| REQ-0183 定向形态／阶段／交互豁免 | 通过，0 违规 | 调用 `scripts/lint-spec-docs.mjs` 的 `scanRepo().violations`，检查本 Spec／Plan 原始违规与 REQ-0183 阶段镜像；不借未跟踪 WARN 或历史 baseline 豁免 |
| REQ-0183 定向 UAT／三台勾连 | 通过，0 违规／0 告警 | 复用 `evaluateSuiteRows`、`checkLedger` 的实际检查逻辑；本套件 strict／mcp／exempt 与 INDEX 对应 |
| 相对链接／SC 映射 | 通过 | 需求、Spec、Plan、UAT、修订记录五文件相对链接实存；20 个唯一 SC 与 G01–G10／F01–F10 一一对应 |
| `npm run lint:spec-suite` | **失败，exit 1** | `lint:spec` 已通过；在 `lint:spec-docs` 的 10 项无关文档问题处退出，未走到其后 UAT／ledger 两步；分别补跑见下 |
| `npm run lint:uat-verdict` | 通过，exit 0 | 102 套件行，strict 违规 0；保留 legacy 告警 37，不主张整库无告警 |
| `npm run lint:e2e-ledger` | **失败，exit 1** | 118 勾连行，REQ-0175／0176／0177／0178／0179 缺相应 Ops／identity 套件主行，共 5 项；REQ-0183 违规 0 |
| `npm run lint:terminology` | 通过，exit 0 | 1320 文件扫描 |
| `npm run lint:ia-boundary` | 通过，exit 0 | 不涉及运行导航变更 |
| `git diff --check` 与新增文档空白检查 | 通过 | 不暂存／提交文件；新增未跟踪文件另行核对 |
| 运行文件变更保护 | 通过 | 对 tracked／untracked 的 webui／scripts／deploy 及根 package 清单共 2737 文件，在本轮修改前后计算路径＋内容聚合 SHA-256 相同：`82495918710488a0a0e023b7a50f344887471c5bf579f519b4a8fae2f35e7e43` |

整库形态失败对象：`lucy-20261203-customer-authoring-skills-{spec,plan}.md` 两份缺索引；`lucy-20261203-s2-s3-s4-dependency-progress-plan.md` 文件名、Plan 五类小节及元数据共 7 项；`lucy-20261203-s2-s3-s4-dependency-taskboard-plan.md` 文件名 1 项。本轮不修改这些无关文档或豁免基线，整库失败保留。

过程日志存 `inbox/req0183-document-revision/`（临时产物，非 UAT 跑次）；本记录已列出实际结论与失败对象。机器文档检查不能证明实现、用户体验或运行验收通过。

## 尚未完成

- v0.2-draft 待复核，未作终稿确权；运行开发仍需另行授权。
- 具体已生效 grain 读取接口／来源依据须在授权实施前取证，不能用 SourceMap 或 WebUI 编辑态清单代称。
- 构建、单测、真实 Public MCP、故障／恢复、性能与客户现场验证均未执行；测试台保持 NOT RUN。
