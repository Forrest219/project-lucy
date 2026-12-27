# 配置助手 C1b：语义发布 MCP Plan

| 元数据 | 内容 |
|---|---|
| 版本 | v0.3 |
| 架构对齐 | MCP §5.3 · MCP ADR-01 · MCP ADR-04 · AUTH-06 · AUTH-08 · AUTH-09 · 治理面 §3.1 · AR-02 · AR-05 |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-A |
| 原 S2 文档授权 | 2026-12-25 v0.45.0 Batch 3 S2 终稿确权（纯文档定版；不发运行开发授权，不实施、不执行 UAT） |
| 评估补遗 | [2026-12-27 收口前评估](../reviews/2026-12-27-ops-governance-recovery-preclosure-assessment.md) · 本次仅修订设计与验收口径，保留历史阶段与证据，不新增运行授权 |
| 撰写日期 | 2026-12-03（定版 2026-12-25） |
| 状态 | S4.2｜v0.3。开发授权已获得，[终审](../reviews/2026-12-25-req0176-s2-independent-review.md)。双名发布与[前台复验](../qa/uat/suites/ops-config-assistant-semantic-publish/runs/2026-12-27-owner/report.md)已完成，整套 FAIL，CASP-12 索引失败后手动同步未结清原操作 |
| 授权边界 | 2026-12-27 委托人批准整体开发、隔离验收及集成，以 S5 为目标。开发授权已获得，[§3 开发前置复核通过](../reviews/2026-12-27-req0176-publish-service-review.md)，双名发布已集成。导航、客户环境和发布不在本次范围 |
| 验收 | [Spec](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md) SC-01–14；[UAT-SUITE-OPS-CA-SEMANTIC-PUBLISH](../qa/uat/suites/ops-config-assistant-semantic-publish/suite.md)；当前 NOT RUN |
| 关联 Spec | [语义发布 Spec](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md) |

## 目标

前置满足后，配置助手经 MCP 整批语义发布；D8 交接与问数装载可证。

## 开工前置

Spec §3 四项同时满足；本条不将「关闭依赖」等同开发授权。

[2026-12-27 发布前置独立复验及分项取证合同](../reviews/2026-12-27-req0176-publish-prerequisites.md)记录了已有管理员维护包和 G31 底层发布窗口的实测边界。[§3 开发前置复核通过](../reviews/2026-12-27-req0176-publish-service-review.md)，双名发布已集成。

## 评审期

核对 L25-16 W-B／D8／G15 与本 Spec SC 一一对应。L25-11 当前已关闭，G30 为校验只产报告、不产计划，且不打开 W-B；不继续使用旧退回结论。跟踪合法 staged 计划、W-B／G31 与 D8 消费证据，不据依赖关闭自动开工。

## 实施步骤（前置＋开发授权后）

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | 包装 `gov_semantic_publish`（兼容 `lucy_ops_semantic_publish`）；授权 tools/list 可见性及无 grant 直调拒绝；整批阻断；不外层抢锁 | SC-01、SC-02、SC-05 |
| 2 | D8 批次交接与审计 | SC-03、04、06 |
| 3 | 问数装载与拒绝路径；UAT | SC-07–10 |

## 浏览器验证

- 路由：/admin/roles/new、/publish/workbench、/admin/accounts、/publish/history
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16
- 证据：docs/reviews/2026-12-27-req0176-browser.md

## 验收

前置关闭证据＋SC 全绿；未启动保持 NOT RUN，正式跑次若前置受阻记 BLOCKED，不得假 PASS。**MIP：** 本套件范围不含问数暖态热路径；MCP 功能收口不依赖 UAT-MIP（见 suite-faces 豁免）。若未来主张问数暖态性能，须另挂 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 与可比基线（[baselines](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。本套件仍 NOT RUN。

## 风险

| 风险 | 缓解 |
|---|---|
| 前置未关偷跑实现 | Plan 与 entry 状态行 |
| 半发布 | SC-02 整批 |
| 自死锁 | SC-05 |

## 完成定义

前置关闭证据＋SC 全绿。本条收口不表示可上线。

## v0.45.0／P1-A：文档差集与后续实施设计

本次对齐 [Spec §9–11](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md)；S3 已授权，[§3 开发前置复核通过](../reviews/2026-12-27-req0176-publish-service-review.md)，双名发布已集成，UAT FAIL。L25-11 已关闭及其 G30 的报告边界是复用基线，**不打开 W-B**；本条原发布消费门槛仍按 Spec §3 独立核对。

| 核心用户／总纲映射 | Before → After／计划承接 |
|---|---|
| 数据部门 Ops；OPS-02、STORY-03 | 旧退回依赖、单一发布工具步骤 → 现值依赖＋资产／责任／合法计划／生效／复验清单 |
| Explorer；EXP-03／04、STORY-02／07 | 文件保存当新口径采用 → 原问数身份与独立真值核对，失败同入口恢复 |
| 系统运维；STORY-01／06 | 排故需业务写权 → 脱敏技术阶段与业务治理分授，不增加宿主机操作 |
| CIO；CIO-03、STORY-04 | 助手角色盖过建批／消费责任 → D8 独立授权、审计与完整 grant |

### 增量步骤（原前置与独立开发授权齐备后）

| 步骤 | 设计落点 | 后续验收 |
|---|---|---|
| B1 | 核对L25-11现值、staged计划与W-B／G31／D8；check报告不能生成可发布validationId | SC-11 |
| B2 | 完整影响集、摘要与权威事实绑定；发布沿原协调器执行，保存／索引／装载／失败恢复分列 | SC-12及原SC-02–06 |
| B3 | 单次业务规则变更，原身份查询新口径与独立参考数；无关题、分人／兼岗和撤权对照 | SC-13／14及原SC-07–10 |

最低充分档 **lean**，复用已有 Docker 卷，小批量两表／一个规则／合法staged批次，水位引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续Day-0先计划负控与发布正控，再补真实进程写入／索引／运行确认／回包丢失恢复。本范围纯MCP，不新增浏览器臂；若扩大WebUI须先修范围与前台计时合同。SC-11–14 随套件映射，本次不执行。

风险补充：把G30关闭误当W-B解锁、虚构计划、保存成功冒充运行采用，分别由SC-11–13证明。功能完成定义为原SC-01–10及SC-11–14证据齐备，保持整批与D8原合同；本轮仅文档校验，不记录这些结果通过。

## 2026-12-27 评估补遗 · 待验证步骤

- CASP-11／14 先核 §3 四项前置，另在启用前验证 0251 的策略摘要来源与提交复核。记录合法建批人、受托消费者和各自授权。缺计划、错实例、错人、授权撤回或摘要失效均应拒绝且不产生业务写入。前置未齐仅记录缺项及可用工作台。
- CASP-12 跟踪同一规则修订的分项回执。模拟 Wiki 已保存但发布未确认，检查用户可辨认未完成项及接手人。真实进程逐项注入写入、索引、装载及回包故障，原批次可查回且恢复后不重复发布。
- CASP-13／14 在变更前冻结原题及独立期望，用原问数身份在发布后重验范围和口径，记录无关用户同窗结果、越界拒绝及恢复后的原题结果。手工步骤和系统耗时分列。
