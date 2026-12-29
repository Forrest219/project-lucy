# 外部加工批次的受控发布与问数开发计划

| 元数据 | 内容 |
|---|---|
| 文档名称 | 外部加工批次的受控发布与问数开发计划 |
| 文档类型 | Plan |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张星辰 |
| 基于材料 | [REQ-0344](../backlog/entries/REQ-0344-managed-batch-consumption.md) · [Spec](../specs/lucy-20261228-managed-batch-consumption-spec.md) · project-moz SPEC-013 |
| 适用范围 | 开发拆分与双端验收 |
| 输出位置 | docs/plans/lucy-20261228-managed-batch-consumption-plan.md |
| 状态 | S3｜开发授权已获得，L1 集成树接线验证通过，S-005 内部案例已通过，受保护来源通过，平台内部验收 PASS WITH FINDINGS，主干集成与发布级 MIP 待完成 |
| 终稿依据 | [L1 基座核验](../reviews/2026-12-28-req0344-l1-dependencies.md) · [D0/L0 验证记录](../reviews/2026-12-28-managed-batch-d0-l0.md) · [独立终审](../reviews/2026-12-28-managed-batch-s2-independent-review.md) |
| 授权边界 | 2026-12-28 委托人授权开发，本轮并行推进 Moz D2 和 Lucy L1 正式接线，具备条件的 L2 子项可先行。试点数据接入、上线与扩权均未授权 |
| 台账号 | 无 |
| 目标版本 | —（建议 P1，不入既有核心分母） |
| 验收 | [UAT-SUITE-REQ0344-MANAGED-BATCH](../qa/uat/suites/req0344-managed-batch-consumption/suite.md) · [平台内部 PASS WITH FINDINGS](../qa/uat/suites/req0344-managed-batch-consumption/runs/2026-12-29-req0344-platform.md) · [S-005 内部案例通过](../qa/uat/suites/req0344-managed-batch-consumption/runs/2026-12-29-lucy-moz-s005.md) |
| 夹具档／复用 | lean，小批量自建，优先复用现有 named volume。独立加工节点按业务试验另配资源 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [配对 Spec](../specs/lucy-20261228-managed-batch-consumption-spec.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) |
| 架构对齐 | AR-01 · AR-02 · AR-03 · AR-05 · AR-06 · MCP §6.3 · AUTH-06 · AUTH-08 · 治理面 §2 · ADJ-004 · ADJ-005 |
| 设计章节 | [状态](../../webui/docs/design-system/16-patterns-states.md) · [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) · [按钮](../../webui/docs/design-system/10-components-button.md) |
## 目标

由加工端从上游生成不可变成品，Lucy 在现有工作台审核一组版本、内容和权限绑定，纯 MCP 读者可复查覆盖、告警及来源。不同产品共用协议和界面。产品取舍继承配对 Spec。先用两个独立产品对照现有能力，只为已验证缺口新增设计。

## 开工前置

1. 确认 REQ-0248～0250、集成线 REQ-0306、在途界面与标识治理的实际合入情况。目标为最新 origin/main。核对至 70da7d2c9 仍缺完整暂存与预览实现，已在 1c64a121f 上单独接线，不能直接以融合试点文件为主干事实。基座未就绪先验证协议，不能复制并行分支运行代码绕过开发授权。
2. 按 Spec §2 固定的协议附录与版本摘要实施。先验证是否能用现有模块，旧客户端有解则保留。若切换需改全局发布锁或查询权限协议，先回到设计评审。
3. 执行交互合同 Q1–Q6 和术语回归。按本次授权推进 L1 和具备条件的 L2 子项。无导航变更。授权人员、目标、数据留存、实际云部署单独确定。
4. 夹具 lean，复用已有卷及小规模合成案例。Compose 显式项目名与独立端口，一次性任务 run --rm，结束 down 保留卷。受限上游留在获准加工端，不进入 Lucy、软件仓、日志和 CI。

## 实施顺序

下列模块落点参考主干与集成线，开工时核对实际文件。每批先写失败对照或证明已满足，再实施最小改动。每个失败路径配同身份的合法路径。

| 批次 / 人日 | 开发动作与测试落点 | 出口 |
|---|---|---|
| L0 · 1–2 | 与 Moz D0 共同冻结合成请求及预期。核对 `webui/server/modules/data-modeling/config.ts`、`schemas/` 与暂存模块。已在工作树对齐原生互斥 schema 与完整键校验。建 TS 黄金报文测试，对照附录 V1～V15 和 Python 摘要，覆盖新旧四组合 | SC-01/02。记录能力差集，已有能力直接回归。无权、未协商或基础缺失时不误建批 |
| L1 · 2–3 | 在同模块的 `staging.ts`、`orchestration.ts` 与 `__tests__/` 覆盖身份、证据查验、来源映射、真实目标列、警告、预览范围和幂等。按回执分离 `freshness-cache.ts`、预览与实际生效状态，新增仅服务可用的 gov_staging_status。不得另建业务命令 | SC-02～05。测超时、证明撤销、错版本、行权丢失、重投和主键冲突。接 Moz D4 封存样例 |
| L2 · 2–4 | 对接 `staging-routes.ts`、现有发布协调与权限缓存。用不可见候选演练预检、重载、提交中断、进程恢复和并发撤回。按 §2.1/3.1 覆盖 `webui/server/proxy/acl.ts`、受管 MySQL 视图准备、实例屏障、在途结果、条件式差量恢复。检查普通表和原审批入口 | SC-04～08。真实进程中验证故障时不混版，失败只隔离本产品，不扩权。能力开关关闭后旧版仍可问 |
| L3 · 1–2 | 在 `webui/src/pages/PublishWorkbench.tsx` 复用现有详情插槽，由服务端给出决定信息和受限操作。核对显式角色、样本截断、权限拒绝和失败恢复 | SC-05/06/10。真实前台和 API 计时，核对全部元素。若已满足则只补回归 |
| L4 · 2–3 | 联合 Moz D5 执行[用例](../qa/uat/suites/req0344-managed-batch-consumption/cases.md)。先合成双产品，再在独立获准环境用 S-005 受限基准复验。分开记录本地功能合同与线上发布取证 | SC-01～10。核对同身份 A → B → A、无权拒绝、旧客户端和原产品，以及缺依赖的停止条件 |

2026-12-29 [常驻服务与后台续验复核](../reviews/2026-12-29-req0344-renewal.md)已在独立集成树验证组合启动、受限角色查询和切换前后续验，采用宿主显式装配。主干接入与发布性能验收待完成。

原拆分 8–14 人日，L1 另预留证明续验与状态 2–3、L2 另预留权限隔离与单实例重启恢复 4–7 人日，本侧估算 14–24 人日，含联合对照与复验。与 Moz D0、D5 并行共用证据，不直接相加推算上线日。基座补建、审批等待、环境和容量准备另计。

## 验收

- 文档先跑 `npm run lint:spec-docs`、`npm run lint:spec`、`npm run lint:terminology`、`npm run lint:ia-boundary`、`npm run lint:e2e-ledger`。后续实施执行 `npm --prefix webui test -- server/modules/data-modeling` 和 `npm --prefix webui run lint:design-system`，未运行不计通过。
- 开发后先跑 5–10 分钟快速验证，包括新增合成表、旧授权、错误目标、发布失败及重载恢复。真实前台记录导航到详情可用、审批反馈，API 与 MCP 调用次数、耗时分列。改动涉及权限热路径或缓存，关联[问询性能专项](../qa/uat/suites/mcp-inquiry-performance/suite.md)并复核实际影响。长稳、吞吐和线上取证另记。
- 保存候选输入、脱敏核对摘要、回执、身份类别、授权前后差异、截图和恢复路径。联调失败需区分源侧未生成、接收阻断、加载失败与问数偏差。不得用受理、预览、已批或模拟回执替代实查。

## 浏览器验证

- 路由：/publish/workbench
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据见[内部联合跑次](../qa/uat/suites/req0344-managed-batch-consumption/runs/2026-12-29-lucy-moz-s005.md)，完整前台状态矩阵待验。

## 完成定义

按套件正反例和适用专项逐条核对。功能合同、UAT、发布取证分别记录。三台账与最新跑次同批更新。L0 后可按合成报文推进 L1 → L2 → L3。L1/L2 真实联调须 Moz D4 完成。仅当定向加载、可信身份与时钟、只读 MySQL、受管对象隔离及基础暂存已就绪才进入 L4/D5。线上起点为获准清洗后的日级与小时级资料，原始 API 采集不在范围内。按 S-005 盲测留存完整链路回执。未经批准不切换环境或角色。

## 风险与回退

旧客户端忽略新字段可能导致未核验放行，须双端协商和发布主体限制。中途断电需核对持久化意图、代次、KTX 与权限。发现错版或泄露，停本产品新提交并按需关闭访问，保留证据，回切仍有效的整组旧绑定并重新校验当前角色。无法证明一致则仅封闭该产品。不得全量还原其他项目或回滚加工库。
