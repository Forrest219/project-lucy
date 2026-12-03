# 权限与 MCP 授权架构 v0.9 文档优化与定稿记录

| 字段 | 内容 |
|---|---|
| 日期／执行人 | 2026-12-03／Codex |
| 委托人授权 | 「授权你进行优化，并定稿」；承接 SYNC-01／02 复核及四项发现，完成架构既定 SYNC-03–05 文档前置 |
| 仓库基线 | `/Users/forrest/GitHub/project-lucy`，`lucy-v0.40`；保留进入任务前的工作树改动 |
| 本轮范围 | 文档合同、术语、帮助、实施 Plan、UAT 合同映射及已有状态镜像；未改运行代码、配置种子或机器 ID；未执行 commit／push |
| 定稿结论 | 架构 v0.9、REQ-0170 Spec／Plan v1.10、REQ-0161 Spec／Plan **v0.5**（§5.2.1 已在 Batch 0／TB-D1 落地）、概念 Spec／Plan v0.7 的本次增补已完成文档定稿；SYNC-01–05 文档复核通过。运行开发待授权，新增 UAT 未执行；不表示功能合同收口或可上线 |

## 四项发现的修订与复核

| 发现 | 修订与反例复核 | 现行落点 |
|---|---|---|
| P2：首次写权按全部控制面／仅 W-A 两套判定 | 统一以全部有效控制面 `write: true` 能力从无到有为准。概念只读不算写权；已有概念写→Wave-1 写与反向均为所有者复核的扩权，不再强制整钥吊销；失去全部写权再授仍转换 | [REQ-0170 §3.4](../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md#34-校验与提交边界)、[REQ-0161 §5.2](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#52-tokenagentrole-共同提交规则)、概念 D24／§4.1.1；LCR-07C／概念 08 |
| P2：Plan 唯一波次出口漏新增 SC | W-B 首次完成明确列 SC-20／21、AOC-17／18；W-C 复核明确含二者。步骤 4b、Spec 波次及套件表一致；同时补入原 W-C 清单漏列的 SC-09 | [REQ-0170 Plan](../plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md#波次出口唯一首次完成映射)、[AOC 套件](../qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md) |
| P2：概念闭口出口未含 SC-23 | 总出口列 SC-01–23；历史已收口 SC-01–22 与新增 SC-23 待验分开，Plan S8 明确承接 REQ-0170 W-B。历史 R4 不授权新增 S8；历史条目阶段保留 | [概念 Spec](../specs/lucy-20261109-concept-registry-lucy-ops-control-plane-spec.md#闭口层级)、[概念 Plan](../plans/lucy-20261109-concept-registry-lucy-ops-control-plane-plan.md) |
| P3：架构保留同步前现值 | §3.1／§3.5／§8 统一为已完成文档复核；版本记录保留历史快照，不再将其当现值 | [架构 v0.9](../design/design-2026-12-03-permission-and-mcp-grant-architecture.md) |

## SYNC-01–05 定稿清单

| 项 | 文档证据 | 复核结果 |
|---|---|---|
| SYNC-01 | REQ-0170 §2／§4.3／SC-20；AOC-17 | 默认无写权＋额外显式控制面；获权后站点档不变；无按称呼发权或拒绝；文档通过，运行待验 |
| SYNC-02 | REQ-0170 §3.4／SC-21；REQ-0161 §5.2／§5.2.1／AC8；概念 D24／§4.1.1／SC-23 | 统一首次判定、双向扩权、共同提交与恢复；Wave-1 工具与 AC 出口不扩；文档通过，新增运行待验 |
| SYNC-03 | [术语标准 §4.17](../../webui/docs/00-product-terminology-standard.md#417-站点角色授权角色与-mcp-能力2026-12-03-文档定稿)及全局旧称兼容行 | 全启用表／平台用量／控制面分档等主称齐全；站点、授权角色与 Agent 能力分轴；当前机器 ID 保留，文档通过 |
| SYNC-04 | [手册权限总览](../SYSTEM_HANDBOOK.md#permission-management-overview)／10 问／[四场景](../design/design-2026-12-03-permission-configuration-scenarios.md) | 主称、业务全表排除平台用量、概念实例范围、只读／写分授、统一凭据转换及部分成功边界齐全；明确待实现与已有入口，文档通过 |
| SYNC-05 | 架构 §3.6 PGA-01–13 → AOC／概念／LCR 套件；SC-20／21／概念 SC-23 → Plan 出口 | 无未映射 PGA；AOC-19–24 归架构后续 D1／D3，独立于 REQ-0170 当前出口；新增范围全部 NOT RUN，不沿用历史 PASS |

## 源码约束与证据边界

- 工具登记 `webui/server/ops/control-plane.ts`：两项 Wave-1 写、三项概念只读及三项概念写；概念 `connectionScoped: false`，与合同分档一致。
- 授权匹配 `webui/server/ops/ops-grants.ts`：逐目标一条完整 grant，读范围不得匹配写工具，连接检查只用于连接域工具；多角色不得拼接 grant 的不同条件。
- 凭据识别 `webui/server/proxy/identity.ts` 先查持久吊销，再读取配置；`webui/server/admin/tokens.ts` 当前 Token 写锁仍独立于 Agent／Role 写锁。文档要求的共同提交、统一首次转换和故障恢复仍为待开发义务，不能据源代码已有局部能力宣称整体实现。
- 文档检查只证明引用、状态、映射及规范一致性；未执行 Docker、真实 MCP、前台浏览器、性能或故障重启验证。帮助文案不作为运行通过证据。

## 验证记录

| 检查 | 结果 |
|---|---|
| `npm run lint:spec-docs` | 通过；720 文件，1034 项存量豁免；本轮未扩大基线 |
| `npm run lint:terminology` | 通过；1269 文件 |
| `npm run lint:e2e-ledger` | 通过；114 行，0 违规 |
| `npm run lint:handbook-anchors` | 通过；153 锚点链接、154 目录项、181 标题、154 合同 ID |
| `npm run lint:handbook-coverage` | 通过；27 个导航入口覆盖 |
| `npm run lint:handbook-tool-surface` | 通过；27 个工具一致 |
| `git diff --check` | 通过 |
| 定向合同检查 | 通过（当次检查快照）；22 个 SC／子项各有唯一首次波次，PGA-01–13 全映射，AOC-01–24 无重复，概念 SC-23／S8／06–08 勾连齐全，8 处现值镜像匹配 SOT，30 个新增本地链接及锚点有效。**Batch 2 独立复核**曾发现 backlog／e2e-ledger／UAT INDEX 三处 0170 镜像仍为 v1.8；已按 Spec v1.10 现值修订（2026-12-03），不以本行单独替代后续核验 |

检查日志位于 `inbox/20261203-permission-finalization/`，属于可清理的过程产物。新增 UAT 仍为 NOT RUN；文档门禁通过不代替真实 MCP、浏览器、性能与故障恢复证据。过程中另有并行写入的 `webui/server/help.ts` 及手册内容，已保留，未计为本轮运行代码实现。

## 后续实施边界

1. REQ-0170 W-B／W-C 与概念 S8 按单实例单副本合同，另获开发授权后实施共同提交、凭据转换及对应同候选验证；REQ-0161 仍只交付两项 Wave-1 工具。
2. 架构 D1／D3 的用途向导、平台用量三件套及可恢复分步提交，须先由实施 Spec／Plan 冻结字段、持久状态与执行门禁后开发；验收消费 AOC-19–24。
3. D4 机器 ID 改名仍须别名窗、升级预检与独立实施授权；D5 双钥仍为远期，不能突然关闭合法单钥问数主路径。
