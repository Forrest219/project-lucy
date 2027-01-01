# REQ-0400 Spec 187 历史矩阵（SC-01–SC-14）处置记录

| 字段 | 内容 |
|---|---|
| 文档类型 | 历史验收矩阵处置记录（REQ-0400 Plan B3） |
| 日期 | 2027-01-01 |
| 关联需求 | [REQ-0400](../backlog/entries/REQ-0400-access-map-evidence.md) · 历史承接 [REQ-030-008](../backlog/archive.md)（`S5.defer`） |
| 配对文档 | [Spec](../specs/lucy-20270101-access-map-evidence-spec.md) · [Plan](../plans/lucy-20270101-access-map-evidence-plan.md) · [UAT 套件](../qa/uat/suites/req0400-access-map-evidence/suite.md) · [用例](../qa/uat/suites/req0400-access-map-evidence/cases.md) · [夹具](../qa/uat/suites/req0400-access-map-evidence/fixtures.md) · [独立终审核对](2027-01-01-access-map-decision-review.md) |
| 来源 | [Spec 187 §1.3／§10](../../webui/docs/187-access-relation-sankey-spec.md) 原矩阵（主干 `551a4ee47` 行号 766–783）与 [历史计划](../plans/lucy-20261107-lucy-0-30-deferred-acceptance-execution-plan.md)；依据基线 `551a4ee47155c247b8294913ec86c2c19721bc7a`（起草基线 `d870590c3`） |
| 授权边界 | 2027-01-01 委托人授权 Claude Code 开发、独立复核、验收及本地提交，**禁止合入 main**，目标版本未定。本记录只整理旧证据、去向与责任，**不改写 SC-01–SC-14 历史判定、不把未执行记为通过、不授予发布或新功能开发** |
| 状态 | 处置整理完成（B3）；实际测试结果与逐项判定**待主审补录**（见文末「实际测试与状态（待主审补录）」）；`REQ-030-008` 仍为 `S5.defer` |

## 口径

- 旧行 `01`–`14` 对应 Spec 187 原 SC-01–SC-14；跨套件编号 `UAT-AMEV-01`–`06` 指 [REQ-0400 用例](../qa/uat/suites/req0400-access-map-evidence/cases.md)（`#case-1`–`#case-6`）。
- 处置类型沿用 [REQ-0400 Plan](../plans/lucy-20270101-access-map-evidence-plan.md)「历史矩阵处置提案」：**保留**、**修订**、**替代**、**延续已拆出**、**提请替代**。
- **不迁移通过数**：历史跑次与旧判定保留其档位；本记录与 REQ-0400 UAT 均不把历史通过数计入 REQ-0400 或 SC-01–SC-14。
- **不编造实测**：下表的「证据与出处」只登记文档、代码、测试入口的存在性与合同来源；本记录未重跑任何测试或浏览器，所有实际结果与判定留空待补。

## 逐项处置（SC-01–SC-14）

| 旧行／SC | 原断言（历史摘要） | 处置 | 证据与出处（含承接合同与验证入口） | 责任 | 裁决／授权边界 | 现状（待补录） | 残余补验 |
|---|---|---|---|---|---|---|---|
| 01／SC-01 | 独立页 `/admin/access-map` 渲染 Agent → 角色 → 连接 → 表四层主干；节点带 Agent 数与路径数两套计数 | 保留层次与计数，更新布局 | 层次与计数：187 §1.3 SC-01、§4.7、§3.1；布局更新：使用优先 §1.1–§1.4／§5.1（访问路径为定量尺度）与桑基还原 §5.2（闲置聚合、列上限、刻度下限）；验证入口：[UAT-AMEV-01](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-1)「核对 Agent、角色、连接、表四层与去重数」；节点副行查现有组件测试入口 `webui/src/__tests__/access-map.test.tsx`、`access-map-usage-first.test.tsx`、`access-map-sankey-restoration.test.tsx`（存在性，未在本记录重跑） | 产品／设计：REQ-0400（B1/B3）；实现：前端 B2；验收：QA B4 | 保留依 Spec 187（2026-10-25 批准 P1 Spec）与 REQ-0400 v1.0（2027-01-01 独立终审通过、开发授权）；布局更新依使用优先 v0.4.2 与桑基还原 v0.2（2026-11-17 委托人批准 D0＝C）；不授权改路径计算或权限；禁止合入 main | 原判：未执行；本次：待主审补录 | UAT-AMEV-01 待执行；节点副行去重 Agent 数与路径数的组件证据待补实际结果 |
| 02／SC-02 | 流带宽度严格满足守恒：任一非凭证节点入流授权路径数＝出流授权路径数（误差 0） | 保留授权守恒 | 187 §4.3、§5.1 G7；独立守恒测试入口 `webui/server/__tests__/p1-access-map-conservation.test.ts`（从公开响应独立重算，端点按构造性约束断言；存在性，未在本记录重跑）；Plan 行 02：对非凭证中间节点做随机配置入出相等测试，独立于像素 | 开发（服务端）＋QA | 保留依 187 §4.3 与 REQ-0400 v1.0（保留路径计算、身份和审计规则）；不得以像素高度或实现自带 `assertFlowConservation` 代替独立断言 | 原判：未执行；本次：待主审补录 | 随机配置守恒测试的实际执行结果与配置覆盖待补录 |
| 03／SC-03 | 每条流带内叠加访问内核，宽度＝访问路径数；访问数为 0 的边呈「僵尸授权」态且可被筛出 | 替代（内核叠加宽度与「僵尸授权」表记） | 使用优先 §1.3 S1／S3、§5.2–§5.4（定量＝访问路径；闲置不进列）＋桑基还原 §5.2（闲置余量虚线轮廓、每父节点聚合「闲置授权 · k 张表」）；「僵尸授权」禁用（使用优先 SC-15、桑基还原 Terminology Compliance）；REQ-0400「现行依据」三层与判据表：已确认关联访问实心带宽按访问路径数（accent、重复调用不放大），可判定授权余量 muted 虚线轮廓／淡填充／封顶示意宽度并按直接父节点聚合；验证入口 [UAT-AMEV-01](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-1)「实心宽度不随重复或候选增加，虚线轮廓有封顶说明，聚合清单可返回」「上游有数量差时不得宣称整边零调用」 | 产品：REQ-0400；实现：前端 B2；验收：QA B4 | 替代依使用优先 v0.4.2、桑基还原 v0.2（D0＝C 委托 2026-11-17 已裁定）与 REQ-0400 v1.0；187 原 SC-03 作为历史记录保留、不再作为现行断言；禁止在产品文案出现「僵尸授权」 | 原判：未执行；本次：待主审补录 | UAT-AMEV-01 待执行；现行图例与文案无「僵尸授权」待 B2／QA 核对 |
| 04／SC-04 | Token 以凭证清单形式挂在 Agent 下（label、状态、统计期调用次数）；点击只过滤访问层、不改变授权骨架 | 替代（凭证清单与 Token 过滤断言） | 187 顶部「小时明细与页壳再修订」指针、§6.3 `token` 行；[小时明细 Spec](../specs/lucy-20261104-access-map-hourly-detail-spec.md) D5／D11（`token` 参数忽略、不再展示凭证清单）；REQ-0400 投影边界 1「沿用小时明细 D5、D11。旧 token 参数不筛选」；验证入口 [UAT-AMEV-01](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-1)「API 省略 token、传两种旧值，忽略动态时间字段后投影一致；由 168h 切到 24h，授权全集不变，T1 已确认访问由一条变为零」与 [UAT-AMEV-05](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-5) 小时明细 | 产品：REQ-0400；实现：服务端／前端 B2；验收：QA B4 | 替代依小时明细 Spec（有效指针 2026-11-04）与 REQ-0400 v1.0；旧交互为历史合同保留；`token` 忽略且不因出现而 400（187 §6.3 已注）；Token 不承载授权的语义不变 | 原判：未执行；本次：待主审补录 | UAT-AMEV-01 旧 token 参数负对照与 168h→24h 断言、UAT-AMEV-05 小时明细与分页待执行 |
| 05／SC-05 | 访问层只统计 `association_status = 'confirmed'`，图例标明「关联口径：已确认关联」；「可切到含候选口径」已废止（confirmed-only Spec） | 保留候选排除 | 187 §1.3 SC-05、§4.9.3 与顶部指针；[confirmed-only Spec](../specs/lucy-20261105-access-map-confirmed-only-spec.md)；桑基还原 §5.1 A3（`unconfirmedCalls` 披露、`include_candidate` → 400）与 SC-A5／A6；REQ-0400 判据「候选不计入，披露排除原因」；验证入口 [UAT-AMEV-01](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-1)「加入重复调用、候选与仅授权数据」「只有候选时应披露未确认数量」 | 产品：REQ-0400；实现：服务端／前端 B2；验收：QA B4 | 保留依 confirmed-only Spec 与 187 SC-05；桑基还原 D1 硬锁 `confirmed`；无放开候选授权 | 原判：未执行；本次：待主审补录 | UAT-AMEV-01 候选样本对照与未确认数量披露待执行 |
| 06／SC-06 | Agent 详情页与角色详情页各有一个深链入口，携带过滤参数跳转独立页并正确预置过滤 | 保留深链 | 187 §3.2、§6.3；`webui/server/admin/authorization-summary.ts:323–338` 的 `accessMapUrlForAgent`（`?agent=`）与 `accessMapUrlForRole`（`?role=`）；终审核对 A2（AgentDetail.tsx:1788–1793 经授权摘要深链，`authorization-summary.ts:324` 只写 `agent`）；REQ-0400 投影边界 4「URL 的 `agent` 限定范围，不要求同时写入 `focus`」；验证入口 [UAT-AMEV-05](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-5)「从 Agent 详情深链至目标，核对 `agent` 参数与范围；另核无选择时定位提示，错误参数不静默改写，修正后恢复」 | 产品：REQ-0400；实现：前端 B2；验收：QA B4 | 保留依 187 SC-06 与 REQ-0400 v1.0；浏览器深链核对须真实前台，不以组件断言冒充；只读展示、不授权改权限 | 原判：未执行；本次：待主审补录 | UAT-AMEV-05 浏览器深链核对（Agent 与角色入口）待执行；无选择提示与错误参数恢复待执行 |
| 07／SC-07 | 授权面不可用（`access.yaml` 缺失／非法／路径不一致）时显示三态降级提示，不渲染空白图 | 保留三类错误 | 187 §5.5 降级矩阵（`access_unreadable`／`access_invalid`／`access_config_path_mismatch`）、§7.6；REQ-0400 核心流程「授权面失败时先退出图形比较，沿用对应错误及恢复入口」与投影边界 4「授权不可用优先于审计不可用」；验证入口 [UAT-AMEV-04](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-4)「分别注入授权不可读、格式错、路径不符，展示原因」 | 产品：REQ-0400；实现：服务端／前端 B2；验收：QA B4 | 保留依 187 SC-07 与 REQ-0400 v1.0；降级为只读展示，不改授权判定或运行时裁决 | 原判：未执行；本次：待主审补录 | UAT-AMEV-04 三类错误注入与原因展示待执行 |
| 08／SC-08 | 节点数／边数超过渲染预算时自动折叠，折叠数量显式可见且可展开 | 修订折叠表现 | 桑基还原 §5.1 A2（`UNIT_MIN`、`COLUMN_NODE_CAP`、每列「其他」、容器纵向滚动）与 §5.2（按未折叠全量图计数）；REQ-0400 投影边界 2「风险按未折叠边先判再聚合；用 `render.nodes` 的 `meta.foldedMemberIds` 映射原边两端至显示节点；无法对应时披露范围、保留原边列表，不猜成员」；验证入口 [UAT-AMEV-05](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-5)「密集和截断场景对照返回的折叠数量、截断列与范围提示，不以渲染子集代替总数」；夹具 01–05 两套折叠样本（同列 26 节点触发列上限、200 节点触发总预算） | 产品：REQ-0400；实现：服务端（折叠与元数据）＋前端（映射与提示）B2；验收：QA B4 | 修订依桑基还原 v0.2 与 REQ-0400 v1.0；原「可展开」旧表现按现行列上限／截断提示核对；旧断言文本保留不改；折叠只影响呈现、不改计数口径 | 原判：未执行；本次：待主审补录 | UAT-AMEV-05 的 200 节点总预算样本与同列 26 节点列上限样本待执行；缺失折叠映射披露范围、保留原边的组件反例待验证 |
| 09／SC-09 | 提供与桑基图等价的表格视图，键盘可达，屏幕阅读器可读出全部节点与边 | 按小时明细 D11 修订 | 187 §7.5 有效指针（小时明细 Spec D11 能力收缩：数据表为小时审计明细，不再承诺全部授权边／边状态；Canvas 非 normal 边键盘入口保留）；REQ-0400 投影边界 1「边的文字等价入口为画布内可聚焦的风险按钮与闲置清单，激活进入同一详情，关闭回原焦点；无新 Tab」、边界 2 成员风险键盘入口在合并后仍保留；验证入口 [UAT-AMEV-05](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-5)「键盘从风险徽标和闲置入口打开并关闭详情，焦点归还；切到数据表核同窗口小时分组、允许与拒绝数、翻页与返回，不出现边级推断」 | 产品：REQ-0400；实现：前端 B2；验收：QA B4 | 修订依小时明细 Spec D11（有效指针 2026-11-04）与 REQ-0400 v1.0；无新 Tab、无 IA 变化；旧「全部节点与边可读主表」为历史合同，不再设为主表义务 | 原判：未执行；本次：待主审补录 | UAT-AMEV-05 键盘入口、焦点归还、小时明细分组／分页／返回待执行 |
| 10／SC-10 | 图上「需复核信号」不表述为「越权」；确凿越权判定单独标注来源为调用当时的授权快照 | 强化证据文案 | 187 §4.9.2、§4.9.3；REQ-0400 判据表（未确认差异为 `warning` 虚线中线；确证为 `danger` 实线轮廓，说明「调用当时授权亦不覆盖」，优先于复核且不叠加复核线）；验证入口 [UAT-AMEV-02](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-2)「前四种只有复核中线及相应解释，第五种只有危险实线和当时未覆盖说明；核对图例、键盘徽标、抽屉、摘要及读屏文字；组件注入证据与标志冲突必须提示不一致且不出现确证」 | 产品：REQ-0400；实现：前端文案与组件 B2；验收：QA B4 | 强化依 187 §4.9.3（既有 Normative）与 REQ-0400 v1.0；术语沿用已登记术语（REQ-0400 Terminology Compliance：New terms 无，`overflow` 只作内部枚举）；前端不得按当前差异重算历史结论 | 原判：未执行；本次：待主审补录 | UAT-AMEV-02 证据阶梯全量（覆盖／缺失／无效／身份不符／确证）与证据冲突注入待执行；文案断言待执行 |
| 11／SC-11 | 拆出。术语 lint 与术语登记是过程记录，不在本条出口；新术语仍写在术语标准 | 延续已拆出 | 187 §1.3 SC-11（2026-11-02 拆出）；[术语标准 §4.8 访问权限升级](../../webui/docs/00-product-terminology-standard.md)（含附录 A 的 6 个新词，187 §10 原记录）；Plan 行 11「核原记录及术语标准 §4.8，不计产品通过」 | 产品／设计治理（术语标准维护者）；无 REQ-0400 产品验收责任人 | 延续既有拆出决定（2026-11-02），不计产品通过、不迁移通过数；不因本记录新增术语登记；缺失按术语标准维护流程处理 | 原判：已拆出（无产品判定）；本次：仅文档核对，待主审补录 | 无产品补验；仅核对原记录与术语标准 §4.8 登记存在（不计入 REQ-0400 出口） |
| 12／SC-12 | 零回归：现有 Agent 页、角色权限页、访问日志页、MCP 调试台行为不变；验收为现有测试全量 `cd webui && npm test` 全绿、页面快照无变化 | 提请替代旧全量命令 | Plan 行 12「映射现行门禁及相关页面回归，未批沿用原义」；现行入口（`webui/package.json`）：`pretest`＝`lint:terminology`、`lint:ia-boundary`、`lint:url-driven-input`、`lint:copy-surfaces`、`lint:button-feedback`、`lint:design-system`，`test`＝`vitest run --maxWorkers=1`；REQ-0400 Plan「取证与回归」：访问图相关组件及服务端测试、`npm --prefix webui run lint:design-system`、术语及导航检查，无导航增改；相关页面（Agent／角色／审计）回归入口为现有测试与 UAT | QA／开发；替代方案批准人：委托人 | **替代尚未获批**：按 Plan 行 12「未批沿用原义」，未获批准前 SC-12 旧矩阵口径仍为原义（`cd webui && npm test` 全绿与现有页面快照无变化）；REQ-0400 验收按 REQ-0400 UAT／回归门禁记录，不冒充 SC-12 通过 | 原判：未执行；本次：待主审补录 | 需委托人裁定是否批准以现行门禁组合替代旧全量命令；未批准前按原义执行的残余测试待补；两条口径的实际结果待补录 |
| 13／SC-13 | 需复核记录披露快照可关联数、总数、缺失数与覆盖率；缺失／无效快照不判确凿越权，低覆盖率不解释为低越权率 | 保留快照覆盖 | 187 §4.9.2、§5.3 `evaluateAccessPathSnapshot`、§6.2 `meta.snapshotCoverage`；REQ-0400「现行依据」：快照覆盖率沿用服务端分子分母、分母为零显示「不适用」；判据：审计不可用时图例随数据切换、不显示闲置／零访问／零风险；验证入口 [UAT-AMEV-02](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-2)（覆盖／缺失／无效／身份不符／确证五阶梯与冲突注入）与 [UAT-AMEV-03](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-3)（覆盖、确证、未知三条路径覆盖率 2/3；无评估时不适用）；Plan 行 13「02、03 核分子分母与未知」 | 产品：REQ-0400；实现：服务端（评估与覆盖率）＋前端（展示与不适用）B2；验收：QA B4 | 保留依 187 §4.9.2 与 REQ-0400 v1.0；前端不得回算确证；证据矛盾须降级为待复核、停用该项确证并阻断验收；切换快照样本使用独立沙箱或有效重建读缓存（终审核对／夹具） | 原判：未执行；本次：待主审补录 | UAT-AMEV-02／03 覆盖率样本（2/3、不适用）与缺失／无效／身份不符样本待执行；样本隔离复核待补录 |
| 14／SC-14 | 与 L25-01 在同一配置／目录快照下按表集合并集对账；授权路径数、去重表数、访问路径数、调用数分别表达 | 保留跨模块对账 | 187 §3.3、§4.2（去重主体数、路径数与调用数不得混用）；[授权摘要 Spec](../specs/lucy-20261025-v0p25-access-authorization-summary-spec.md) §2.2／§6；现有测试入口 `webui/server/__tests__/p1-authorization-summary.test.ts`、`webui/server/__tests__/p1-access-map.test.ts`、`p1-access-map-usage-first.test.ts`（存在性，未在本记录重跑）；Plan 行 14「同快照核摘要表集合与多角色授权表并集，分列路径、表、Agent、调用」；REQ-0400 [UAT-AMEV-01](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-1) 核对四层与去重数 | 产品／服务端（授权摘要与访问关系图）；验收：QA | 保留依 187 §3.3 与 REQ-0400 v1.0（保留路径计算、身份和审计规则）；不改既有路径计算；多角色重复授权不得把路径数显示为 Agent 数，四种计数不混用 | 原判：未执行；本次：待主审补录 | 同快照跨模块对账回归（摘要表集合＝授权路径表集合并集；多角色、重复访问四种计数不混用）待执行并记录实际结果 |

## 历史套件候选与缺口（不迁移通过数）

| 套件／记录 | 历史判定（保留原文） | 对 REQ-0400 的位置 | 缺口与去向 |
|---|---|---|---|
| [`UAT-SUITE-ACCESS-MAP` 空图记录](../qa/uat/suites/access-map-sankey-empty/suite.md) | 保留 INDEX 原判定（PASS：必做 R0／01–03 等，详见 [INDEX](../qa/uat/INDEX.md)） | **仅作候选**，不迁移为 REQ-0400 通过证据 | 历史跑次与旧码基线保留；纯历史剩余验证归 `REQ-030-008` |
| [`UAT-SUITE-ACCESS-MAP-SANKEY` 桑基恢复](../qa/uat/suites/access-map-sankey-design/suite.md) | **PASS WITH GAP**（2026-11-17 Docker 种子跑次：必做 R0／01／02／04／05 与 03 通过；[跑次记录](../qa/uat/suites/access-map-sankey-design/runs/2026-11-17-cursor-sankey-docker-seeded-run.md)） | **仅作候选**，不迁移为 REQ-0400 通过证据 | **保留 SANKEY-06 缺口**（旧码 A/B 沿用基线沙箱结论、未在 Docker 重跑）；SANKEY-07 线上 `BLOCKED`，归发布取证；`REQ-030-008` 仍 `S5.defer` |
| [`REQ-030-008` 历史计划](../plans/lucy-20261107-lucy-0-30-deferred-acceptance-execution-plan.md)（A1） | 状态保留为 `S5.defer`（[归档池](../backlog/archive.md)） | 纯历史剩余验证仍归 `REQ-030-008`，**不把历史整套重跑设为 REQ-0400 专项前置** | 责任人：`REQ-030-008` 承接方（待指派）；补验入口：历史计划 A1 与 187 §10 原矩阵；未获开工授权前不执行 |

## 影响当前承诺的缺口与收口边界

- REQ-0400 当前承诺以 [Spec](../specs/lucy-20270101-access-map-evidence-spec.md) SC-01–SC-06（[UAT-AMEV-01](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-1)–[06](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-6)）为出口，**全部为 `NOT RUN`**；实际执行与判定待 B4／主审补录。影响当前承诺的缺口未清前，不得进入 REQ-0400 收口。
- SC-12「提请替代旧全量命令」尚未获委托人批准，按原义保留为历史矩阵残余；它不自动成为 REQ-0400 出口，但也不得被写成已替代或已通过。
- 本记录不改变：[REQ-0400 Spec](../specs/lucy-20270101-access-map-evidence-spec.md) 阶段／状态、`REQ-030-008` 的 `S5.defer`、[INDEX](../qa/uat/INDEX.md) 中任何历史判定、各历史跑次原文。阶段与状态同步由主审按其授权在对应镜像中补录。

## 裁决与授权边界

- **依据**：REQ-0400 Spec v1.0（2027-01-01 独立终审通过，0 阻断，[终审核对](2027-01-01-access-map-decision-review.md)）；使用优先 Spec v0.4.2；桑基还原 Spec v0.2（2026-11-17 委托人批准方案 C）；小时明细 Spec（D5／D11，有效指针 2026-11-04）；confirmed-only Spec；Spec 187 原文（2026-10-25 批准 P1 Spec）。
- **本记录已获授权范围内**：按 Plan B3 整理旧证据、去向与责任，及 B1 文档迁移指针（`01-foundations-color.md` v1.3、新建 `22-patterns-data-visualization.md`、设计系统 README v1.4、187 现行指针）。
- **不在本次授权**：合入 main、发布／出包、修改运行时权限或路径计算、改写 SC 历史判定、批准 SC-12 命令替代、把任何未执行项记为通过。设计系统 `99-governance.md` 的治理条目（含 `TD-187-01` 归档与 REQ-0401 B5）由另一责任方处理，本记录只引用不代改。

## 实际测试与状态（待主审补录）

**本节为空白模板，未编造任何实测结果、环境、耗时或判定。** 实际测试、证据链接、逐项状态与阶段同步由主审（或经其授权的执行人）在执行后补填，并保持与 [UAT INDEX](../qa/uat/INDEX.md)、[REQ-0400 Spec](../specs/lucy-20270101-access-map-evidence-spec.md)／[Plan](../plans/lucy-20270101-access-map-evidence-plan.md) 状态镜像一致。

| 项 | 执行人／日期 | 命令／环境 | 实际结果 | 证据链接 | 判定（补录） |
|---|---|---|---|---|---|
| UAT-AMEV-01（SC-01、SC-03、SC-04、SC-05、SC-14 承接） | 待补 | 待补 | 待补 | 待补 | 待补 |
| UAT-AMEV-02（SC-10、SC-13 承接） | 待补 | 待补 | 待补 | 待补 | 待补 |
| UAT-AMEV-03（SC-13 承接） | 待补 | 待补 | 待补 | 待补 | 待补 |
| UAT-AMEV-04（SC-07 承接） | 待补 | 待补 | 待补 | 待补 | 待补 |
| UAT-AMEV-05（SC-06、SC-08、SC-09 承接） | 待补 | 待补 | 待补 | 待补 | 待补 |
| UAT-AMEV-06（本记录与设计文档追溯） | 待补 | 待补 | 待补 | 待补 | 待补 |
| SC-02 守恒测试（`webui/server/__tests__/p1-access-map-conservation.test.ts`） | 待补 | 待补 | 待补 | 待补 | 待补 |
| SC-12 旧全量命令或经批准的替代门禁 | 待补 | 待补 | 待补 | 待补 | 待补 |
| 相关组件／服务端回归与 `lint:design-system`、术语、导航检查 | 待补 | 待补 | 待补 | 待补 | 待补 |
