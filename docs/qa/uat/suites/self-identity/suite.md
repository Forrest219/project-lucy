# UAT-SUITE-SELF-IDENTITY · MCP 当前身份与权限自查

| 元数据 | 内容 |
|---|---|
| Suite ID | UAT-SUITE-SELF-IDENTITY |
| 总账 | [REQ-0376](../../../../backlog/entries/REQ-0376-self-identity.md) · v0.46.0 非核心 |
| 关联 | [Spec](../../../../specs/lucy-20261231-self-identity-spec.md) · [Plan](../../../../plans/lucy-20261231-self-identity-plan.md) · [测试台](../../INDEX.md) |
| 版本与结果 | v1.1 · S5 · **PASS WITH GAP**。历次 FAIL 保留。DI-11 以 60 轮配对和存量归因收口，缺口见[配对复验](runs/2027-01-01-req0376-paired60.md)。 |
| 环境 | 隔离 Docker lean，复用已有卷。消费侧走真实公共 MCP 与真实客户端，治理侧用真实前台角色页及管理 API |
| 执行入口 | [夹具与真值](fixtures.md) · [SC-01～12 对应用例](cases.md) · [0179 握手对照](../mcp-initialize-current-identity/suite.md) |

## 命名与版本

按 [ADJ-033](../../../../governance/arch-decisions.md) 验证 `self_identity_get`。首期仅此一个自查工具，规范名与作用范围在 DI-02、DI-10 核对。既有数据工具保持原名。DI-01 不向模型提示工具名。

## 核心样例

给定无站点账号的分析师从两台客户端接入同一个 Agent，分别问“我是谁、有哪些角色、什么时候建的、能查哪些数据、现在用的 Token 叫什么、哪天失效”，期望在原对话里得到同一 Agent、各自的当前凭据和可核验的权限摘要。然后问“昨天华东各渠道收款多少”，应正常成交。原任务来自[委托与现场记录](../../../../backlog/entries/REQ-0376-self-identity.md#来源与背景)，双客户端与收款数据为合成对照。

## 顺序与判定

1. R0 核对独立授权、配置、身份与服务健康。先跑 Day-0 的 DI-01、03、05、06、08、10 关键步骤，再跑全部分支。使用既有授权客户端和最小夹具，不依赖客户环境。
2. DI-01～12 均必做。协议实测、自然语言结果与底层故障测试分列。没有同版 0179、integration 或必要部署形态时，记录受影响项 BLOCKED，允许先验证不依赖部分。未启动保持 NOT RUN。任何已观察的不符保留 FAIL，缺证不能抵消失败。
3. 按[分级规则](../../../../governance/spec-and-ledger-governance.md#功能闭口与发布取证)登记 MIP linked。设计触及认证匹配及共享权限投影，必须执行[受影响专项](../mcp-inquiry-performance/suite.md)。DI-11 另记命中与未命中对照，不能代替专项。发布验收仍独立。
4. 跑次按[约定](../../CONVENTIONS.md)另建 `runs/YYYY-MM-DD-<agent>-<short>.md`。逐例填候选与对照提交、时间、模式、客户端、身份代号、预期、实际、请求数、耗时、拒绝与恢复、脱敏证据指针和判定。记录工具是否真正被调用、是否需人工提供身份或转询运维。只保留字段存在与否、比对布尔值和合成业务值，不留凭据、核对片段、认证头或原始抓包。结果回填测试台，0179 独立记账。

## 跑次

- [2026-12-31 双栈与前台验收](runs/2026-12-31-codex-di.md) · **BLOCKED**。保留 DI-01 首败及复验，DI-11 本机 MIP 为 `SEED_ONLY`。
- [2026-12-31 补充实测与 0179 联验补证](runs/2026-12-31-req0376-supplementary-uat.md) · **BLOCKED**（当时尚缺真实 Agent 及相对基线结论；补齐 DI-04/05/06/07/09/10、20 样本配对 A/B 与 REQ-0179 2×2 联验）。
- [2027-01-01 受影响场景复验](runs/2027-01-01-req0376.md) · **FAIL**。保留历次结果。MCP 轻量档 340/340 符合预期，绝对预算和哨兵通过，相对判定 `SEED_ONLY`。校准身份的 Agent 实测仍有失败。
- 2027-01-01 [主干与候选归因复核](runs/2027-01-01-req0376-attribution.md) · **FAIL**。区域追问两版均有工具错误，反序 MCP P95 增量越线。[REQ-0388](../../../../backlog/entries/REQ-0388-region-followup-aggregate-sort-key.md) 另行跟进，未满足存量解除条件。
- 2027-01-01 [受控负载复验](runs/2027-01-01-req0376-controlled.md) · **FAIL**。DI-11 确定性问数 160/160 正确，正反序配对均触发 D8。反序 Agent 两版均有工具错误。
- 2027-01-01 [三版配对 60 轮与存量归因](runs/2027-01-01-req0376-paired60.md) · **PASS WITH GAP**。三版各 60/60 正确，B−C 未越 D8。Agent 旅程工具错误存量转 REQ-0388。
