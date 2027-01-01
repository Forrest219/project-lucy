# 访问关系图与临时决策退出机制终审核对记录

2027-01-01 · 主干 `551a4ee47155c247b8294913ec86c2c19721bc7a` · 起草基线 `d870590c3`。审阅范围为文档，未授权开发。两项独立判定，无互相放行条件。

| 需求 | 范围 | 判定 |
|---|---|---|
| REQ-0400 | [Spec](../specs/lucy-20270101-access-map-evidence-spec.md) · [Plan](../plans/lucy-20270101-access-map-evidence-plan.md) · [UAT](../qa/uat/suites/req0400-access-map-evidence/suite.md) | v1.0 独立终审通过，0 阻断，S2 待开发授权 |
| REQ-0401 | [Spec](../specs/lucy-20270101-design-decision-exit-spec.md) · [Plan](../plans/lucy-20270101-design-decision-exit-plan.md) · [UAT](../qa/uat/suites/req0401-design-decision-exit/suite.md) | v1.0 独立终审通过，0 阻断，S2 待开发授权 |

## 独立终审结论

经委托人授权，两名会话内独立评审者分别只读复核，原起草者负责修订和门禁。两项均完成设计冻结，开发、UAT 执行与发布均未授权。历史项 REQ-030-008 状态保持不变。

- REQ-0400（review0400）复核 v0.2，无阻断。采纳三项建议。同表多入边只作合成组件输入，按 access-map.ts:595–605、1155–1192 固定角色及独立调用和快照，Plan 改引稳定套件路径。v1.0 保留原验收范围。
- REQ-0401（review0401）初审一项阻断，修订后只读复核通过。复核覆盖 Spec“历史引用迁移”、Plan B5.2、TDEX-01、05 与夹具。新增规则仍待另行授权实施。

## 审阅基线与限制

按 [S2 规则](../governance/spec-and-ledger-governance.md#L485) 核查候选差异。下列行号基于上述主干。PR #370 在 AccessMap.tsx:677–681 增加未选对象提示，保留该路径。服务端、画布、小时表、设计治理与检查脚本相对起草基线未改。未运行客户端、产品测试、浏览器或 CI。两套 UAT 均为 NOT RUN。

## REQ-0400 发现与处置

| 项 | 源码依据 | 修订及反证 |
|---|---|---|
| A1 旧凭据筛选断言无法成立 | webui/server/admin/access-map.ts:1930–1957 固定 tokenLabel 为空，小时明细 Spec D5 已取消条件 | AMEV-01 以旧参数不改变投影为负对照，改用 48 小时前访问切换 168h 和 24h。历史 04 映射同步 |
| A2 小时表无边级结论 | webui/src/components/admin/AccessMapTable.tsx:1–15、AccessMapCanvas.tsx:2108–2153，小时明细 D11 | AMEV-02、05 分开验证键盘徽标、边详情、小时分页和作用域。旧 09 不恢复全边表。AgentDetail.tsx:1788–1793 经授权摘要深链，authorization-summary.ts:324 只写 agent |
| A3 原始计数与折叠后状态不等价 | webui/server/admin/access-map.ts:1177–1193、1454–1499、2032–2058，AccessMapCanvas.tsx:977–1014、1834–1853 | AMEV-02、03 覆盖溢出未确认、确证与复核重叠、混合调用、合并后恢复 normal、分母为零及证据冲突。不能把路径差异当作确证。若未能真实产生 G1/A2，停止现场归因并退回，组件样本不作实栈证明 |
| A4 空态、部分授权、过期响应易相互覆盖 | AccessMap.tsx:325–338、683–725、835–875，AccessMapCanvas.tsx:302–337 | AMEV-01、04、05 分开处理访问不可用、部分授权、筛选切换和零使用。列上限与全图预算分别造样。只读既有范围，无新导航或授权 |
| A5 规范迁移和历史验收 | webui/docs/design-system/01-foundations-color.md:134–141、99-governance.md:51、187-access-relation-sankey-spec.md:766–783 | AMEV-06 逐条核去向，保留历史未跑与缺口。REQ-030-008 仍为 S5.defer。B1 实施前当前正式规则仍有效 |

交互六问按设计评审。Q1 窗口和定位提示引导核查。Q2 不新增页头或重复主按钮。Q3 区分无配置、无匹配、失败恢复。Q4 在摘要及抽屉披露截断、证据和分母。Q5 复用既有画布、数据网格与抽屉，遵循设计系统 11、15、16 和 20。Q6 沿用术语 §4.8，内部枚举不外露。六问在合同层通过，实际对比度、键盘与计时仍待 B4。

## REQ-0401 发现与处置

| 项 | 源码依据 | 修订及反证 |
|---|---|---|
| D1 空活动区与存量导入 | webui/docs/design-system/99-governance.md:38–51 使用空态原句、六条旧行，现无事件表 | TDEX-01、05 冻结原始记录，显式允许空态，仅首次添加事件表。缺表、旧格式新增与旧分支复活分别拒绝 |
| D2 日期检查不能证明历史完整 | scripts/lint-spec-docs.mjs:552–584、659、697–706 当前仅遍历活动行，全量与单文件路径不同 | TDEX-01–04 增加结构、事件顺序、期限衔接、引用和删除对照。机器不能判断批准真实性，TDEX-06 须人工核实，证据无关即退回 |
| D3 缺基线和并行变更 | .github/workflows/lucy-ci.yml:17–28、80–89、178，scripts/gates/run-spec-suite.sh:5 | TDEX-05 区分 PR 合成、push、定时和手动入口。真实冲突阻断，无关分支合成保留目标历史应通过。缺基线正式阻断，静态检查不冒充差分 |
| D4 历史不可改与迁移后引用失效冲突（初审阻断，已闭合） | 99-governance.md:46–51 归档与候选 Spec 的历史不可变约束 | 保留原文，另表追加唯一无环的迁移链。新记录必须直接可达，缺映射、循环或歧义拒绝。跨步重放仅按最终树判断今日过期。TDEX-05 核连续两次迁移、错误与恢复 |
| D5 分列后的旧正则（建议已采纳） | scripts/lint-spec-docs.mjs:80、570–580 依赖行内冒号 | 按表头定位期限列，保留 ds-td-expiry 规则和日期正反例，TDEX-01 核合法日期单元格 |

## 验证边界

仅核对当前文档和来源。未来新增的设计章节、行为变更、差分规则及 CI 传参均未实施。没有修改既有裁决、历史跑次或发布范围。

文档验证在主干 551a4ee47 的隔离副本执行。四份 Spec 和 Plan 单文件严格检查、lint:spec-docs、lint:inventory-stage、lint:status-funnel、lint:e2e-ledger、lint:spec、lint:terminology、lint:ia-boundary 及 git diff --check 均通过。勾连 247 行、0 违规。存量非阻塞提示保留。
