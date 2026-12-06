# UAT-SUITE-ENTERPRISE-AOC-ROLES — 站点角色 Admin／Ops／Explorer 与授权角色

> 目录名含历史 `consumer` slug；REQ-0170 正文以 Spec v1.10 为准，架构追加合同以权限架构 v0.9 为准。

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ENTERPRISE-AOC-ROLES |
| 文档类型 | Test Report |
| 版本 | v1.10 |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent（原稿）、Codex CLI（v1.5）、Cursor Agent（v1.6–v1.8） |
| Suite ID | `UAT-SUITE-ENTERPRISE-AOC-ROLES` |
| 总账 | REQ-0170 |
| 关联 | [Spec](../../../../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md) · [Plan](../../../../plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md) · [需求正文](../../../../backlog/entries/REQ-0170-enterprise-admin-ops-consumer-roles.md) |
| 开发台镜像 | S4｜实现已落地，待验收。终稿已确权（v1.10）。**开发授权已获得**（2026-12-04，[授权记录](../../../reviews/2026-12-04-req0170-development-authorization.md)）。UAT：**NOT PASS**（见下方跑次）。≠ 功能合同收口；≠ 可上线。 |
| 环境 | 隔离 Docker lean `lucy-aoc-req0170`＠WebUI `55181`／MCP `57886`；required 鉴权；Admin／Ops；窄 Explorer；**两个** 全启用表 Agent；配置助手；双连接启停表；存量混合身份快照；另备 open 与无 WebUI 会话的迁移场景。前台 Chrome 1920×1080，浏览器与 API 分列，纯 MCP。 |
| 性能关联 | [UAT-MIP-04／05／06](../mcp-inquiry-performance/cases.md)；仅 `SIMPLE_WARM`×allow_readonly 与 `DENIAL_NO_QUERY_WARM`×deny_no_query；**无** admin_bound |
| 测试台 | [INDEX](../../INDEX.md) |
| 结果 | **NOT PASS**（R0／W-A／W-C PASS；AOC-06 PASS WITH GAP；**AOC-17 PASS**；**AOC-12／18 BLOCKED**——[phase3b](runs/2026-12-06-cursor-aoc-phase3b/report.md)） |

## 夹具和顺序

- 冻结候选 gitSha／镜像摘要、Docker 项目／卷、配置和数据指纹、原 Agent／Token 非敏感标识、可见工具与原查询预期；不记录 Token 明文。
- 数据夹具：授权角色 A 仅 X/T1、B 仅 Y/T2（X、Y 为两个现有可独立授权的数据工具），T1／T2 均有有效数据；另备同工具同源的行 A／行 B 两授权角色及独立个人行限制。交叉组合拒绝必须是授权拒绝，不能用不存在工具或无效目标冒充。
- 过渡期夹具：运维主 Agent 可同含 data 与 ops；另备纯问数／纯配置对照。互斥迁移夹具保留供远期，本阶段不跑 AOC-14／15。
- 按 Plan 分波：术语／向导 → 账户／发权门禁 → 全启用表与元组并集 → 单钥助手、统一首次转换与吊销 → W-B MIP → W-C 命名／兼容／required／open → 同候选全量复核。互斥／拆钥为远期；架构 D1／D3 的 AOC-19–24 单列后续波次，不混进 REQ-0170 W-A／W-B／W-C。
- 校验／授权拒绝必须**无业务写入、无成功变更审计**；允许并核对拒绝／访问审计。通过校验后的持久化故障另按 REQ-0161 §5.2 核对恢复，不能套用“无副作用”或要求抹掉已持久吊销。
- WebUI 按 Spec 七条路由的 E1–E63 逐项留证，真实前台即时计时与 API 分列；纯 MCP 用原客户端和原有效 Token。浏览器、Docker、MCP、API 和性能均尚未执行。

## 必做用例

| 用例 | Spec | 判据 |
|---|---|---|
| AOC-R0 | 前置 | Docker healthy；Admin／Ops 登录；窄 Explorer initialize 与基线问数；记录存量快照、原查询和配置；迁移前后指纹可比 |
| AOC-01 | SC-01／02／11 | 站点角色 vs 授权角色可讲解；账户页 Admin／Ops；术语含全启用表；帮助入口可定位，未把术语定义当模板主称切换已完成 |
| AOC-02 | SC-03 | 新建授权角色向导；不能把站点三档当授权勾选；空／加载／错误／0 条、草稿、取消与保存失败按 E 清单验证 |
| AOC-03 | SC-04 | Ops 对账户写逐项拒绝，无业务写入／成功变更审计，可有拒绝／访问审计；Admin 同组动作成功 |
| AOC-04 | SC-05 | 无 Admin 专用 MCP 领取／`admin_principal_id`；误加字段读入拒绝、显式清理后可继续；Admin 全库须走显式授权角色 |
| AOC-05 | SC-06／15 | Admin 可创建／复制／绑定全启用表（或等价全启用表宽包）并签发 Token；Ops 同组动作拒绝。两 Agent 各绑后可问双连接已启用表；新启用纳入、停用拒绝；ACL／deny 仍在。**过渡期**允许运维主 Agent 同挂 PE（或窄包）与 `allow.ops` |
| AOC-06 | SC-07／17 | allow.ops 授权及凭据生命周期仅 Admin，Ops 拒绝；助手合法预览／提交和越权拒绝遵循 REQ-0161 §4／§5，无需 Admin 会话。记录同候选 LCR 跑次指针及 AC4／5／8／9／10 独立结果，本用例不替代它们；缺依赖证据记依赖未执行／阻塞，不推导 LCR 通过 |
| AOC-07 | SC-08／09 | W-C 首次验证模板／种子／帮助对外主称全启用表，不以 lucy_admin＝Admin；兼容机器 ID 不升站点权限；无第四站点角色 |
| AOC-08 | SC-10／18a | 分项：18a 在 W-A 验显示名不改 API 枚举／稳定错误码；SC-10 在 W-C 对照已认证 owner→Admin、operator→Ops、旧 admin 先归一化为 operator→Ops；未知／缺失 role 失败关闭，无 Ops 回退；无前置校验的伪造枚举不进入 siteRole |
| AOC-09 | SC-12 | 窄 Explorer（仅数据面）在纯 MCP 成功完成原合法问数；无控制面写工具；拒绝目标与合法对照分别留证 |
| AOC-17 | SC-20；PGA-02／04 | 站点 Explorer Agent 经 Admin 显式授控制面并完成凭据转换后可执行授权操作；人的站点档仍为 Explorer；配置助手非第四档、不新增登录枚举；仅改展示名无写权；未授权对照直接调用拒绝。回收实际 grant 后写调用拒绝，不能靠改名收权。[2026-12-05 PASS](runs/2026-12-05-cursor-aoc17.md) |
| AOC-18 | SC-21；PGA-01／03／04 | 从仅数据面／仅概念只读分别首次授 Wave-1 与三项概念写，逐工具覆盖；旧 Token 含过期／停用 Agent 全部持久吊销，已有／新建会话拒写，新凭据合法问数＋配置；失去全部写权后重授仍转换。概念写→Wave-1 写与反向扩权须 Admin 复核，原有效单钥可用且不重复吊销，Ops 同组拒绝。共享 Role 多 Agent 整笔提交、签发并发两顺序、吊销／ACL／运行确认故障与重启恢复均核对；挂同候选 LCR-07A／07B／07C、概念 SC-23／06／08 独立结果，不能只测 Wave-1。**BLOCKED**（[07A／C](../../lucy-config-control-plane-role/runs/2026-12-05-cursor-aoc-lcr-07abc.md)＋[概念 08 PASS／06 非故障](../../ops-concepts/runs/2026-12-05-cursor-aoc-concept-0608.md) 有证；**07B／06-step5 故障注入仍缺**——[phase3b 复探仍 404](runs/2026-12-06-cursor-aoc-phase3b/report.md)） |
| AOC-10 | SC-13 | capability 元组并集：A 的 X/T1、B 的 Y/T2 成交，X/T2、Y/T1 拒绝；同工具同源行授予 A OR B（含 A 独有／B 独有行）可见，再加个人行限制只保留交集，限制外行拒绝。全启用表＋窄授权角色仍有原宽授权，个人行限制及 deny／ACL 有效；不把窄授权角色当减权操作 |
| AOC-11 | SC-14 | 吊销／停用后旧 Token 在既有及新建 MCP 会话都拒绝；另一 Agent 仍可问原任务 |
| AOC-12 | SC-16 | MIP 两组；无 admin_bound。匹配正式接受基线缺失／指纹不可比记 BLOCKED，首次采样仅 SEED_ONLY；不得据种子样本判通过。[2026-12-05 SEED_ONLY→仍 BLOCKED](runs/2026-12-05-cursor-aoc12-mip.md)；[phase3b 复判仍 BLOCKED](runs/2026-12-06-cursor-aoc-phase3b/report.md) |
| AOC-13 | SC-18b／18c | 两子项首次均 W-C：18b required 下 Admin／Ops 合法路径及边界；18c open 明示不提供账户隔离，不能借 open 宣称权限门禁通过。各自留证，W-B 未执行 |
| AOC-14 | 远期 | 原互斥全入口拒绝用例：**本阶段不跑**。启用双钥时再启用 |
| AOC-15 | 远期 | 原互斥迁移／主路径补偿：**本阶段不跑**。启用双钥时再启用 |
| AOC-16 | SC-07 | 过渡期单钥：Admin 为运维主 Agent 签发（可含宽包与 `allow.ops`）**一枚** Token；客户端只配一条 MCP。同会话完成合法问数与 REQ-0161 常用配置（至少预览；写入挂 LCR）。装机说明为单连接模板。WebUI 站点 Ops 仍可用 |

### 架构追加合同（D1／D3 后续波必做；均未执行）

下表正式映射 [权限架构 §3.6](../../../../design/design-2026-12-03-permission-and-mcp-grant-architecture.md#36-后续-spec-的必要验收) 的 PGA 合同；详细实施 Spec／Plan、开发授权及对应夹具为执行前置。它们不扩大 REQ-0170 的 SC 清单或 REQ-0161 Wave-1 工具出口。后续波次缺实现或证据时保留 NOT RUN／BLOCKED，不得凭 REQ-0170 通过推定其通过。

| 用例 | 合同 | 操作和判据 |
|---|---|---|
| AOC-19 | PGA-11；架构 D1 | 问数／全启用表用途分别通过 UI 与直接保存 API 尝试夹带控制面工具／grant，拒绝且无业务写入；合法问数保存可用。控制面用途无分档拒绝，自定义显式分档走所有者门禁；存量无用途按内容展示。恢复模板先披露将删改的 `allow.ops` 等字段，取消保留草稿；同一 Agent 绑问数与控制面两个 Role 仍可保存和调用。前台计时与 API 分列 |
| AOC-20 | PGA-12；架构 D1／D2 | 独立全启用表 Agent 可问当前业务已启用表，平台用量源列表与直接调用均不因通配获权；所有者显式另授用量角色后可查用量；新增／停用业务表、全局 deny、个人行限制与对象 ACL 分别核对；Ops 不得自行创建／复制／绑定等价宽包或签发其 Token。机器 ID 保留，主称不产生权限 |
| AOC-21 | PGA-13；架构 D1 | 编辑区连接配置／概念分栏，概念只读／写分授、写默认关且警示实例级；选择连接 A 后，连接配置对 B 拒绝，概念授权覆盖实例库而不按 A 限域。仅概念只读不产生写权；直接调用写工具拒绝且无业务效果；显式写授权完成转换后 preview 合法。挂概念 07 独立结果；前台计时与 API 分列 |
| AOC-22 | PGA-05；架构 D3 | 新 Role id，无真实活 MCP 会话时保存用量分析三件套；按新 Role 复读配置、对象 ACL、工具通道和生效版本，仿真同角色匹配。确认保存未建立 MCP 会话、未调用模型或 `lucy_query`；仅显示配置成功。之后独立执行 AOC-23 的真实旅程，不能计入保存耗时或前置 |
| AOC-23 | PGA-06／07；架构 D3 | 独立新 Role id＋独立 Agent／Token，发现并读取配套 Skill、发现并读取配套 Wiki，再查询平台用量；逐对象记录实际命中角色及工具通道。A 仅授工具、B 仅匹配对象 ACL 的组合应拒绝，改为同一 Role 同时满足后放行。不得只测种子 `lucy_ops_reader` |
| AOC-24 | PGA-08／09／10；架构 D3 | 分别在 Role 创建后、任一 Skill／Wiki ACL 提交后、最终验证前注入失败／中断；核对持久意图、对象实际授权、状态展示及审计，不报完整成功／整体回滚。重启、重试先核效果，仅补未完成项，不重复成功审计；对象版本冲突、Role 删除后同名重建、操作者失权须重预览，不沿用旧意图扩权。部分完成后取消保留实际完成项，清理须独立预览。取消配套规程选择时不写对象 ACL，只报告 Role 创建并保留补齐入口。WebUI 前台状态与耗时分列 |

## SC ↔ AOC 与分波记录

| 首次波次 | SC 子项 | AOC 首次范围 | 后续复核 | 当前结果 |
|---|---|---|---|---|
| W-A | SC-01、SC-02、SC-03、SC-11、SC-18a | AOC-01、02；AOC-08 仅 18a | W-B、W-C 全部复核 | PASS（同候选） |
| W-B | SC-04、SC-05、SC-06、SC-07、SC-12、SC-13、SC-14、SC-15、SC-16、SC-17、SC-20、SC-21 | AOC-03–06、09–12、16–18（AOC-14／15 远期） | W-C 全部复核 | NOT PASS（06 PASS WITH GAP；17 PASS；**12／18 BLOCKED**） |
| W-C | SC-08、SC-09、SC-10、SC-18b、SC-18c | AOC-07、13；AOC-08 的 SC-10 | 后续变更触发复核 | PASS（同候选） |

SC-18 是 a／b／c 汇总；W-A／W-B 只有 a，禁止把 b／c 写成通过。W-B 不要求 SC-08 或 SC-18b／c。分波 runs 必须列 SC 子项、首次／复核、候选与原跑次指针、证据、结果、未执行范围；同一候选证据齐全才可汇总。上表「当前结果」为 Lane U 同候选累计镜像（详见跑次）。

## REQ-0161 依赖与跑次

行为边界见 [REQ-0161 §4](../../../../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#4-mcp-工具权限合同)和 [§5](../../../../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#5-token-权限与-webui-复制)，证据来源为 [LCR Suite／跑次](../lucy-config-control-plane-role/suite.md#跑次)与[测试台](../../INDEX.md)。同候选 [LCR-07A／B／C](../lucy-config-control-plane-role/runs/2026-12-05-cursor-aoc-lcr-07abc.md)：07A PASS WITH GAP／**07B BLOCKED**／07C PASS；历史 [2026-12-03 集成](../lucy-config-control-plane-role/runs/2026-12-03-codex-v040-docker-integration.md) 整套仍 BLOCKED。AOC-06 已挂同候选依赖子集（PASS WITH GAP）；**AOC-18 仍被 07B／概念 06-step5 故障注入挡住**（[phase3b](runs/2026-12-06-cursor-aoc-phase3b/report.md)）。AC4／5／8／9／10 不得由 AOC-06 简化断言代替。REQ-0170 的全启用表命名仅覆盖本条，不改 REQ-0161 合同。

## 结果判定

- REQ-0170 范围为 AOC-R0、AOC-01–13、AOC-16–18；全部必做子项及 Spec 交互状态证据齐全才可判该范围 PASS，分波须列未执行项。AOC-14／15 为远期，本阶段不出口。AOC-19–24 归架构后续波，分别判定；若主张本架构实施整套通过，还须 PGA-01–13 全部具备同候选证据，不能沿用局部 PASS。
- 缺夹具／真实入口／独立依赖证据／MIP 正式基线 → BLOCKED；行为错 → FAIL；无跑次 → NOT RUN。
- 本轮只闭合 v1.4 Codex 文档终审 B1–B5／N1–N3；S2、待开发授权、NOT RUN 均不变，不构成功能合同收口或可上线。

## 跑次

**测试台现行：NOT PASS**（隔离 Lane U／`55181`）。正式 UAT 跑次如下；实施笔记不可当作 UAT PASS。

| 跑次 | 波次／范围 | 结果 |
|---|---|---|
| [2026-12-05-cursor-aoc-isolate-r0](./runs/2026-12-05-cursor-aoc-isolate-r0.md) | R0 | PASS |
| [2026-12-05-cursor-aoc-wa](./runs/2026-12-05-cursor-aoc-wa.md) | W-A | PASS |
| [2026-12-05-cursor-aoc-wb](./runs/2026-12-05-cursor-aoc-wb.md) · [wb-lcr-unlock](./runs/2026-12-05-cursor-aoc-wb-lcr-unlock.md) · [wb-remain-unlock](./runs/2026-12-05-cursor-aoc-wb-remain-unlock.md) | W-B | NOT PASS（06 PASS WITH GAP；12／18 BLOCKED；17 后补 PASS） |
| [2026-12-05-cursor-aoc17](./runs/2026-12-05-cursor-aoc17.md) | AOC-17 | PASS |
| [2026-12-05-cursor-aoc12-mip](./runs/2026-12-05-cursor-aoc12-mip.md) | AOC-12 | BLOCKED（SEED_ONLY） |
| [2026-12-05-cursor-aoc-wc](./runs/2026-12-05-cursor-aoc-wc.md) | W-C | PASS |
| [2026-12-06-cursor-aoc-phase3b](./runs/2026-12-06-cursor-aoc-phase3b/report.md) | Phase 3b 差集（12／17／18） | **17 PASS；12／18 仍 BLOCKED**；整套 **NOT PASS** |

| 笔记 | 波次 | 性质 |
|---|---|---|
| [2026-12-04-wa-implementation-note.md](./runs/2026-12-04-wa-implementation-note.md) | W-A | 实施进度（术语／文案／单测）；非 UAT |
| [2026-12-04-wb-implementation-note.md](./runs/2026-12-04-wb-implementation-note.md) | W-B | 实施进度（运行时闸门／单测）；非 UAT |
| [2026-12-04-wc-implementation-note.md](./runs/2026-12-04-wc-implementation-note.md) | W-C | 实施进度（对外主称／枚举／诚实边界）；非 UAT |

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.4 | 2026-12-03 | 站点／授权二分，移除 Admin 专用 MCP 测组；历史版本。 |
| v1.5 | 2026-12-03 | 闭合 v1.4 Codex 终审 B1–B5／N1–N3；扩充 AOC-10 元组反例、14 全入口互斥与并发、15 存量迁移／主路径；统一波次及七路由证据范围、独立依赖和审计／枚举边界。UAT NOT RUN。 |
| v1.6 | 2026-12-03 | 宽包 Admin 发权；AOC-05 含 Ops 拒绝与同人双 Agent／单 Agent 混绑拒绝。UAT NOT RUN。 |
| v1.7 | 2026-12-03 | 运维双 MCP：SC-19／AOC-16。UAT NOT RUN。 |
| v1.8 | 2026-12-03 | 过渡期单钥；AOC-16 改单 Token；AOC-14／15／SC-19 远期。UAT NOT RUN。 |
| v1.9 | 2026-12-03 | SYNC-01／02 草稿：AOC-17／18 挂 SC-20／21；正式 SYNC-05 前不标 PASS。UAT NOT RUN。 |
| v1.10 | 2026-12-03 | 文档定稿：AOC-17／18 正式映射 SC-20／21 与双向扩权／恢复；PGA-01–13 全映射，AOC-19–24 分列后续波，修正远期用例不得阻断本阶段的判定。全部新增用例 NOT RUN |
| v1.10-run | 2026-12-06 | 测试台镜像：Phase 3b 差集复判——AOC-17 PASS；AOC-12／18 仍 BLOCKED；整套 NOT PASS／S4（[phase3b](runs/2026-12-06-cursor-aoc-phase3b/report.md)） |
