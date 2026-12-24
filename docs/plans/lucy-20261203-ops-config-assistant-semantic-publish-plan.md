# 配置助手 C1b：语义发布 MCP Plan

| 元数据 | 内容 |
|---|---|
| 版本 | v0.3 |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-A |
| 本轮文档授权 | 2026-12-25 v0.45.0 Batch 3 S2 终稿确权（纯文档定版；不发运行开发授权，不实施、不执行 UAT） |
| 撰写日期 | 2026-12-03（定版 2026-12-25） |
| 状态 | S2｜v0.3 终稿已确权（2026-12-25 独立对抗评审通过；未获开发授权；**≠ S3 开发授权；Spec §3 发布 MCP S3 开发前置不因 S2 定稿自动关闭**；UAT：NOT RUN）。 |
| 授权边界 | 2026-12-25 仅终稿确权（S2）；未获开发授权；后续实施与 UAT 均须另行授权 |
| 验收 | [Spec](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md) SC-01–14；[UAT-SUITE-OPS-CA-SEMANTIC-PUBLISH](../qa/uat/suites/ops-config-assistant-semantic-publish/suite.md)；当前 NOT RUN |
| 关联 Spec | [语义发布 Spec](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md) |

## 目标

前置满足后，配置助手经 MCP 整批语义发布；D8 交接与问数装载可证。

## 开工前置

Spec §3 四项同时满足；本条不将「关闭依赖」等同开发授权。

## 评审期

核对 L25-16 W-B／D8／G15 与本 Spec SC 一一对应。L25-11 当前已关闭，G30 为校验只产报告、不产计划，且不打开 W-B；不继续使用旧退回结论。跟踪合法 staged 计划、W-B／G31 与 D8 消费证据，不据依赖关闭自动开工。

## 实施步骤（前置＋开发授权后）

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | 包装 `lucy_ops_semantic_publish`；授权 tools/list 可见性及无 grant 直调拒绝；整批阻断；不外层抢锁 | SC-01、SC-02、SC-05 |
| 2 | D8 批次交接与审计 | SC-03、04、06 |
| 3 | 问数装载与拒绝路径；UAT | SC-07–10 |

## 浏览器验证

不适用：交互合同豁免；套件 faces 仅 mcp；问数装载走 MCP 路径。

## 验收

前置关闭证据＋SC 全绿；前置未关记 BLOCKED，不得假 PASS。**MIP：** 本套件范围不含问数暖态热路径；MCP 功能收口不依赖 UAT-MIP（见 suite-faces 豁免）。若未来主张问数暖态性能，须另挂 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 与可比基线（[baselines](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。本套件仍 NOT RUN。

## 风险

| 风险 | 缓解 |
|---|---|
| 前置未关偷跑实现 | Plan 与 entry 状态行 |
| 半发布 | SC-02 整批 |
| 自死锁 | SC-05 |

## 完成定义

前置关闭证据＋SC 全绿。本条收口不表示可上线。

## v0.45.0／P1-A：文档差集与后续实施设计

本次只优化 [Spec §9](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md)；S0、NOT RUN 保持，禁止实现与 UAT。L25-11 已关闭及其 G30 的报告边界是复用基线，**不打开 W-B**；本条原发布消费门槛仍按 Spec §3 独立核对。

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

最低充分档 **lean**，复用已有 Docker 卷，小批量两表／一个规则／合法staged批次，水位引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续Day-0先计划负控与发布正控，再补真实进程写入／索引／运行确认／回包丢失恢复。本范围纯MCP，不新增浏览器臂；若扩大WebUI须先修范围与前台计时合同。用例与测试台增量后续另行同步，不在本次执行。

风险补充：把G30关闭误当W-B解锁、虚构计划、保存成功冒充运行采用，分别由SC-11–13证明。功能完成定义为原SC-01–10及SC-11–14证据齐备，保持整批与D8原合同；本轮仅文档校验，不记录这些结果通过。
