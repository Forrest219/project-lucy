# 企业三档角色模型（Admin／Ops／Explorer）Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 企业三档角色模型（Admin／Ops／Explorer）Plan |
| 文档类型 | Plan |
| 版本 | v1.10 |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent（原稿）、Codex CLI（v1.5）、Cursor Agent（v1.6–v1.9）、Codex（v1.10） |
| 委托人 | xingchen |
| 基于材料 | [REQ-0170](../backlog/entries/REQ-0170-enterprise-admin-ops-consumer-roles.md)、Spec v1.10、[SYNC-01／02](../reviews/2026-12-03-req0170-v19-sync-01-02.md) |
| 适用范围 | 开发授权后的分波实施 |
| 输出位置 | docs/plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md |

| 字段 | 内容 |
|---|---|
| 状态 | S4｜实现已落地，待验收。终稿已确权（v1.10）。**开发授权已获得**（2026-12-04；[授权记录](../reviews/2026-12-04-req0170-development-authorization.md)）。UAT：**NOT PASS**（同候选 R0／W-A／W-C PASS；AOC-06 PASS WITH GAP；[AOC-17 PASS](../qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/2026-12-05-cursor-aoc17.md)；**12／18 仍 BLOCKED**——[phase3b](../qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/2026-12-06-cursor-aoc-phase3b/report.md)：12＝SEED 待具名接受；18＝故障注入复探仍 404／LCR-07B）。≠ 功能合同收口；≠ 可上线。 |
| 关联 Spec | [Spec v1.10](../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md) |
| 授权边界 | **开发授权已获得**；**S4｜实现已落地，待验收**。仍 ≠ 功能合同收口；≠ 可上线。UAT／MIP 未跑。导航 IA 变更须另获独立确认。 |
| 验收 | Spec SC-01–SC-18、SC-20、SC-21（SC-19 远期），[UAT-SUITE-ENTERPRISE-AOC-ROLES](../qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md)；[v1.9 SYNC](../reviews/2026-12-03-req0170-v19-sync-01-02.md) |

## 目标

落地站点角色（Admin／Ops／Explorer）与授权角色二分；站点档与 Agent 能力分轴；Admin 仅 WebUI；宽包与控制面写均属 Admin 高危发权；统一首次写权（含概念）凭据转换；运维**单 Token**问数＋常用配置；双钥／互斥为远期；capability 元组并集。

## 开工前置

- Spec／Plan v1.10 的 SYNC-01／02 文档复核通过并已确权；**开发授权已获得**（2026-12-04），可执行下列步骤。UAT NOT RUN。
- 不实现 `admin_principal_id`；若有误加字段，预检报明路径并拒绝读入，显式清理后重新预览，不静默映射为 Admin 权限。
- 准备隔离 Docker lean demo：Admin／Ops、窄 Explorer、全启用表双 Agent、配置助手、双连接启停表；另备单授权角色内混合、多授权角色混合及共享授权角色的存量快照。
- 冻结原 Agent／Token、查询结果、个人行限制、可见工具与配置指纹；不记录凭据明文。
- 复用 [REQ-0161 §4／§5](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#4-mcp-工具权限合同)的工具、提交及恢复边界；其 [Suite／跑次](../qa/uat/suites/lucy-config-control-plane-role/suite.md#跑次)已有 [2026-12-03 Docker 集成跑次](../qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-03-codex-v040-docker-integration.md)，**整套 BLOCKED**；**LCR-07C 仍 NOT RUN**。已有局部结果不代替 AOC-06／18 所需同候选独立依赖证据；REQ-0170 本套仍 NOT RUN。AOC-06 须附同候选 LCR 独立结果指针，不替代 AC4／5／8／9／10，也不扩大其范围。命名覆盖仅限 REQ-0170。

## 实施步骤

| 步骤 | Wave | 范围 | 验证 |
|---|---|---|---|
| 1 | W-A | 术语登记站点角色／授权角色／三站点档／全启用表，Consumer 弃用；只登记定义，模板／种子对外主称切换在 W-C | SC-01 |
| 2 | W-A | 账户页、帮助、对照表、授权角色向导文案；显示名不改 API 枚举和稳定码 | SC-02、SC-03、SC-11、SC-18a |
| 3 | W-B | Admin 无专用 MCP 通道，无领取 UI；误加字段按开工前置预检处理 | SC-05 |
| 4 | W-B | 全启用表／等价宽包：Admin 发权门禁、Ops 拒绝、多 Agent 能力与安全边界；过渡期允许同 Agent 含 ops；本步不作为对外主称迁移出口 | SC-06、SC-15；AOC-05 |
| 4b | W-B | 站点 Explorer 显式控制面＋站点档不变；复用同一协调器按全部有效写权统一转换，不按工具族另判首次；共享 Role 逐 Agent 校验；概念写纳入待恢复调用围栏。双向扩权须 Admin 复核且不重复吊销；保留单钥问数主路径 | SC-20、SC-21；AOC-17、18；同候选 LCR-07A／07B／07C 与 UAT-OPS-CONCEPT-06／08 独立结果 |
| 5 | W-B | capability 元组并集；同源行 OR、个人行限制 AND；禁止笛卡尔放大。过渡期不因 data+ops 同在拒绝；Admin 高危发权校验 | SC-13；AOC-10 |
| 6 | W-B | 复用 REQ-0161 §5.2；运维单 Token 装机；同会话验问数＋常用配置；不强制双 MCP | SC-04、SC-07、SC-12、SC-14、SC-17；AOC-03、06、09、11、16 |
| 7 | W-B | **本阶段不做**互斥拆分迁移（远期）。吊销／停用与无关 Agent 回归按 SC-14 | SC-14；AOC-11 |
| 8 | W-C | 模板／种子／帮助对外主称统一全启用表（SC-08 首次出口）；工具包非第四站点角色；已校验 role 枚举映射及未知／缺失失败关闭 | SC-08、SC-09、SC-10 |
| 9 | W-C | required 双站点角色与 open 诚实边界首次完成；复核 W-A 稳定枚举／错误码 | SC-18b、SC-18c；复核 SC-18a |
| 10 | 分波 | 每波执行首次出口及指定复核；W-B 首次 MIP 两组（无 admin_bound），W-C 同候选重验；表中所有任务仍未执行 | SC-16 及下列唯一出口表 |

### 波次出口（唯一首次完成映射）

| 波次 | 首次完成 | 复核 | 分波记录要求 |
|---|---|---|---|
| W-A | SC-01、SC-02、SC-03、SC-11、SC-18a | — | AOC-01、02、08 的 18a 子项；SC-10 与 18b／c 尚未执行，不记整个 AOC-08 或 SC-18 通过 |
| W-B | SC-04、SC-05、SC-06、SC-07、SC-12、SC-13、SC-14、SC-15、SC-16、SC-17、SC-20、SC-21 | W-A 全部（含 SC-18a） | AOC-03–06、09–12、16–18 及 W-A 子项；AOC-18 挂 LCR 与概念新增用例的同候选证据；AOC-14／15／SC-19 远期；不要求 SC-08、SC-18b／c，AOC-07、13 待 W-C |
| W-C | SC-08、SC-09、SC-10、SC-18b、SC-18c | W-A／W-B 全部（含 SC-20／21、AOC-17／18）；SC-18a 再复核 | AOC-07、AOC-08 的 SC-10 子项、AOC-13 首次完成；全部 SC 在同候选回归齐全才可整套判定 |

SC-18 是三个子项的汇总，不另设首次完成波次；b／c 首次 W-C，此后变更再触发复核。SC-08 只在 W-C 首次完成；W-B 的模板能力用例不能提前代替对外主称出口。每个 runs 表按子项写首次／复核、候选指纹、证据与未执行项，禁止部分通过冒充整项。

## 验收／完成定义／风险

- UAT 全套及全部交互 E1–E63；WebUI 用真实前台 Chrome 1920×1080 与即时计时，浏览器耗时和 API 耗时分列；纯 MCP 原任务不依赖 WebUI 会话或宿主 attestation。不得只验拒绝。
- 开发时复用 `webui/src/components/ui/`、按页面蓝图及 Protected terms 翻译防御实施；执行 `npm run lint:design-system`、`npm run lint:terminology`、`npm run lint:ia-boundary`。本轮已完成文档术语检查；设计系统／IA 实施门禁及前台浏览器验证待开发后执行。
- 迁移复用访问配置提交／恢复：新候选失败不激活；保留最后确认版本／配置。已持久吊销不可回滚，未确认的写权不得开放。不能为回滚文案恢复混合身份或复活 Token。
- 风险：宽授权角色可达全部业务已启用表，窄授权角色叠加不能收回宽授权；个人行限制、安全边界必须实测。AOC-14／15 为远期，启用双钥时另做拆分与主路径补偿；本阶段的合法单钥主路径由 AOC-16–18 验证。
- 当前仅文档级闭合 B1–B5／N1–N3，不代表功能合同已收口、UAT PASS 或可上线。

## 浏览器验证

- 路由：/admin/accounts、/admin/roles、/admin/roles/new、/admin/roles/:roleId、/admin/agents、/admin/agents/:userId、/admin/agents/:userId/tokens/new
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27、E28、E29、E30、E31、E32、E33、E34、E35、E36、E37、E38、E39、E40、E41、E42、E43、E44、E45、E46、E47、E48、E49、E50、E51、E52、E53、E54、E55、E56、E57、E58、E59、E60、E61、E62、E63
- 证据：未执行

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.4 | 2026-12-03 | 站点／授权二分与 Admin 无专用 MCP；历史设计的本轮修订见下一行。 |
| v1.5 | 2026-12-03 | 闭合 v1.4 Codex 终审 B1–B5／N1–N3；同步元组并集、互斥／存量迁移、七路由浏览器合同、唯一波次、画像补偿与依赖边界。S2；待开发授权；UAT NOT RUN。 |
| v1.6 | 2026-12-03 | 宽包 Admin 发权；人可兼岗、单 Agent 禁混钥；同步 SC-06／AOC-05。S2；待开发授权；UAT NOT RUN。 |
| v1.7 | 2026-12-03 | 运维双 MCP 正式交付（SC-19／AOC-16）。历史版本。 |
| v1.8 | 2026-12-03 | 过渡期单钥；双钥／互斥远期；同步 SC／AOC。历史版本。 |
| v1.9 | 2026-12-03 | SYNC-01／02：站点／能力分轴；统一写权；SC-20／21 与 AOC-17／18。待复核；待开发授权；UAT NOT RUN。 |
| v1.10 | 2026-12-03 | 委托人授权优化并定稿：补齐唯一波次出口与 W-C 复核，SC-09 同步纳入 W-C；统一跨工具族转换与同候选依赖证据；远期拆钥不阻断本阶段。终稿已确权；待开发授权；UAT NOT RUN。 |
