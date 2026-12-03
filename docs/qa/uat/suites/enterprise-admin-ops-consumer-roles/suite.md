# UAT-SUITE-ENTERPRISE-AOC-ROLES — 站点角色 Admin／Ops／Explorer 与授权角色

> 目录名含历史 `consumer` slug；正文以 Spec v1.8 为准。

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ENTERPRISE-AOC-ROLES |
| 文档类型 | Test Report |
| 版本 | v1.8 |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent（原稿）、Codex CLI（v1.5）、Cursor Agent（v1.6–v1.8） |
| Suite ID | `UAT-SUITE-ENTERPRISE-AOC-ROLES` |
| 总账 | REQ-0170 |
| 关联 | [Spec](../../../../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md) · [Plan](../../../../plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md) · [需求正文](../../../../backlog/entries/REQ-0170-enterprise-admin-ops-consumer-roles.md) |
| 开发台镜像 | S2｜终稿已确权（v1.8，2026-12-03，委托人确认过渡期单钥；双钥远期；承接 v1.6 宽包 Admin 发权）。待开发授权。UAT：NOT RUN。 |
| 环境 | 隔离 Docker demo **lean**，required 鉴权；Admin／Ops；窄 Explorer；**两个** Platform Explorer Agent；配置助手；双连接启停表；存量混合身份快照；另备 open 与无 WebUI 会话的迁移场景。前台 Chrome 1920×1080，浏览器与 API 分列，纯 MCP。 |
| 性能关联 | [UAT-MIP-04／05／06](../mcp-inquiry-performance/cases.md)；仅 `SIMPLE_WARM`×allow_readonly 与 `DENIAL_NO_QUERY_WARM`×deny_no_query；**无** admin_bound |
| 测试台 | [INDEX](../../INDEX.md) |
| 结果 | **NOT RUN** |

## 夹具和顺序

- 冻结候选 gitSha／镜像摘要、Docker 项目／卷、配置和数据指纹、原 Agent／Token 非敏感标识、可见工具与原查询预期；不记录 Token 明文。
- 数据夹具：授权角色 A 仅 X/T1、B 仅 Y/T2（X、Y 为两个现有可独立授权的数据工具），T1／T2 均有有效数据；另备同工具同源的行 A／行 B 两授权角色及独立个人行限制。交叉组合拒绝必须是授权拒绝，不能用不存在工具或无效目标冒充。
- 过渡期夹具：运维主 Agent 可同含 data 与 ops；另备纯问数／纯配置对照。互斥迁移夹具保留供远期，本阶段不跑 AOC-14／15。
- 按 Plan 分波：术语／向导 → 存量预检与拆分 → 账户／发权门禁 → Platform Explorer 与元组并集／互斥 → 助手与吊销 → W-B MIP → W-C 命名／兼容／required／open → 同候选全量复核。
- 校验／授权拒绝必须**无业务写入、无成功变更审计**；允许并核对拒绝／访问审计。通过校验后的持久化故障另按 REQ-0161 §5.2 核对恢复，不能套用“无副作用”或要求抹掉已持久吊销。
- WebUI 按 Spec 七条路由的 E1–E63 逐项留证，真实前台即时计时与 API 分列；纯 MCP 用原客户端和原有效 Token。浏览器、Docker、MCP、API 和性能均尚未执行。

## 必做用例

| 用例 | Spec | 判据 |
|---|---|---|
| AOC-R0 | 前置 | Docker healthy；Admin／Ops 登录；窄 Explorer initialize 与基线问数；记录存量快照、原查询和配置；迁移前后指纹可比 |
| AOC-01 | SC-01／02／11 | 站点角色 vs 授权角色可讲解；账户页 Admin／Ops；术语含 Platform Explorer；帮助入口可定位，未把术语定义当模板主称切换已完成 |
| AOC-02 | SC-03 | 新建授权角色向导；不能把站点三档当授权勾选；空／加载／错误／0 条、草稿、取消与保存失败按 E 清单验证 |
| AOC-03 | SC-04 | Ops 对账户写逐项拒绝，无业务写入／成功变更审计，可有拒绝／访问审计；Admin 同组动作成功 |
| AOC-04 | SC-05 | 无 Admin 专用 MCP 领取／`admin_principal_id`；误加字段读入拒绝、显式清理后可继续；Admin 全库须走显式授权角色 |
| AOC-05 | SC-06／15 | Admin 可创建／复制／绑定 Platform Explorer（或等价全启用表宽包）并签发 Token；Ops 同组动作拒绝。两 Agent 各绑后可问双连接已启用表；新启用纳入、停用拒绝；ACL／deny 仍在。**过渡期**允许运维主 Agent 同挂 PE（或窄包）与 `allow.ops` |
| AOC-06 | SC-07／17 | allow.ops 授权及凭据生命周期仅 Admin，Ops 拒绝；助手合法预览／提交和越权拒绝遵循 REQ-0161 §4／§5，无需 Admin 会话。记录同候选 LCR 跑次指针及 AC4／5／8／9／10 独立结果，本用例不替代它们；缺依赖证据记依赖未执行／阻塞，不推导 LCR 通过 |
| AOC-07 | SC-08／09 | W-C 首次验证模板／种子／帮助对外主称 Platform Explorer，不以 lucy_admin＝Admin；兼容机器 ID 不升站点权限；无第四站点角色 |
| AOC-08 | SC-10／18a | 分项：18a 在 W-A 验显示名不改 API 枚举／稳定错误码；SC-10 在 W-C 对照已认证 owner→Admin、operator→Ops、旧 admin 先归一化为 operator→Ops；未知／缺失 role 失败关闭，无 Ops 回退；无前置校验的伪造枚举不进入 siteRole |
| AOC-09 | SC-12 | 窄 Explorer 在纯 MCP 成功完成原合法问数；无写工具；拒绝目标与合法对照分别留证 |
| AOC-10 | SC-13 | capability 元组并集：A 的 X/T1、B 的 Y/T2 成交，X/T2、Y/T1 拒绝；同工具同源行授予 A OR B（含 A 独有／B 独有行）可见，再加个人行限制只保留交集，限制外行拒绝。Platform Explorer＋窄授权角色仍有原宽授权，个人行限制及 deny／ACL 有效；不把窄授权角色当减权操作 |
| AOC-11 | SC-14 | 吊销／停用后旧 Token 在既有及新建 MCP 会话都拒绝；另一 Agent 仍可问原任务 |
| AOC-12 | SC-16 | MIP 两组；无 admin_bound。匹配正式接受基线缺失／指纹不可比记 BLOCKED，首次采样仅 SEED_ONLY；不得据种子样本判通过 |
| AOC-13 | SC-18b／18c | 两子项首次均 W-C：18b required 下 Admin／Ops 合法路径及边界；18c open 明示不提供账户隔离，不能借 open 宣称权限门禁通过。各自留证，W-B 未执行 |
| AOC-14 | 远期 | 原互斥全入口拒绝用例：**本阶段不跑**。启用双钥时再启用 |
| AOC-15 | 远期 | 原互斥迁移／主路径补偿：**本阶段不跑**。启用双钥时再启用 |
| AOC-16 | SC-07 | 过渡期单钥：Admin 为运维主 Agent 签发（可含宽包与 `allow.ops`）**一枚** Token；客户端只配一条 MCP。同会话完成合法问数与 REQ-0161 常用配置（至少预览；写入挂 LCR）。装机说明为单连接模板。WebUI 站点 Ops 仍可用 |

## SC ↔ AOC 与分波记录

| 首次波次 | SC 子项 | AOC 首次范围 | 后续复核 | 当前结果 |
|---|---|---|---|---|
| W-A | SC-01、SC-02、SC-03、SC-11、SC-18a | AOC-01、02；AOC-08 仅 18a | W-B、W-C 全部复核 | NOT RUN |
| W-B | SC-04、SC-05、SC-06、SC-07、SC-12、SC-13、SC-14、SC-15、SC-16、SC-17 | AOC-03–06、09–12、16（AOC-14／15 远期） | W-C 全部复核 | NOT RUN |
| W-C | SC-08、SC-09、SC-10、SC-18b、SC-18c | AOC-07、13；AOC-08 的 SC-10 | 后续变更触发复核 | NOT RUN |

SC-18 是 a／b／c 汇总；W-A／W-B 只有 a，禁止把 b／c 写成通过。W-B 不要求 SC-08 或 SC-18b／c。分波 runs 必须列 SC 子项、首次／复核、候选与原跑次指针、证据、结果、未执行范围；同一候选证据齐全才可汇总。以上表为待执行分工，非跑次结果。

## REQ-0161 依赖与跑次

行为边界见 [REQ-0161 §4](../../../../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#4-mcp-工具权限合同)和 [§5](../../../../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#5-token-权限与-webui-复制)，证据来源为 [LCR Suite／跑次](../lucy-config-control-plane-role/suite.md#跑次)与[测试台](../../INDEX.md)。当前该套件 NOT RUN，尚无 LCR 跑次；本套件同样尚无跑次。AC4／5 的真实工具效果、AC8 的共同提交／持久吊销／故障恢复、AC9 的复制浏览器与 AC10 的原 Token 问数仍须各自独立结果，不由 AOC-06 简化集成断言代替。REQ-0170 的 Platform Explorer 命名仅覆盖本条，不改 REQ-0161 合同。

## 结果判定

- 表内全部子项及 Spec 交互状态证据齐全才可整套 PASS；分波须列未执行项。AOC-15 是 P1 问数面／P3 交付运维面负向补偿的必做项，任一环境逃生或原问数未验通均不能收口。
- 缺夹具／真实入口／独立依赖证据／MIP 正式基线 → BLOCKED；行为错 → FAIL；无跑次 → NOT RUN。
- 本轮只闭合 v1.4 Codex 文档终审 B1–B5／N1–N3；S2、待开发授权、NOT RUN 均不变，不构成功能合同收口或可上线。

## 跑次

尚无。浏览器、Docker、API、MCP、MIP 均未执行。

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.4 | 2026-12-03 | 站点／授权二分，移除 Admin 专用 MCP 测组；历史版本。 |
| v1.5 | 2026-12-03 | 闭合 v1.4 Codex 终审 B1–B5／N1–N3；扩充 AOC-10 元组反例、14 全入口互斥与并发、15 存量迁移／主路径；统一波次及七路由证据范围、独立依赖和审计／枚举边界。UAT NOT RUN。 |
| v1.6 | 2026-12-03 | 宽包 Admin 发权；AOC-05 含 Ops 拒绝与同人双 Agent／单 Agent 混绑拒绝。UAT NOT RUN。 |
| v1.7 | 2026-12-03 | 运维双 MCP：SC-19／AOC-16。UAT NOT RUN。 |
| v1.8 | 2026-12-03 | 过渡期单钥；AOC-16 改单 Token；AOC-14／15／SC-19 远期。UAT NOT RUN。 |
