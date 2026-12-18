# UAT-SUITE-ROLE-AWARE-FIRST-QUESTION-GUIDANCE — 角色化首问引导与可执行问数建议

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-ROLE-AWARE-FIRST-QUESTION-GUIDANCE` |
| 总账 ID | `REQ-0290`（P1 候选，目标版本待排期；不入既有核心分母） |
| 目标 | 证明服务端按当前可见权限生成角色化可问清单并经既有通道下发，首会话引导规则不侵扰具体问题最短路径，拒绝／空结果给出分类且可执行的下一步，同时不泄露未授权对象且性能不回退 |
| 合同回链 | [Spec v0.2-draft](../../../../specs/lucy-20261218-role-aware-first-question-guidance-spec.md)（SC-01–SC-10）· [Plan v0.2-draft](../../../../plans/lucy-20261218-role-aware-first-question-guidance-plan.md) · [REQ-0290](../../../../backlog/entries/REQ-0290-role-aware-first-question-guidance.md) · [e2e-ledger](../../../../governance/e2e-ledger.md) |
| 当前判定 | **NOT RUN** · v0.2-draft（未获终稿确权与开发授权，未执行） |
| 必做面 | MCP · strict · Docker lean · `mip local`（局部对照） |
| cases / fixtures / runs | [cases.md](cases.md) · [fixtures.md](fixtures.md) · [runs/](runs/) |

## 必做／可选

| 必做 | 可选 |
|---|---|
| FQG-R0（环境与基线冻结）、FQG-01（SC-01）、FQG-02（SC-02）、FQG-03（SC-03）、FQG-04（SC-04）、FQG-05（SC-05）、FQG-06（SC-06）、FQG-07（SC-07）、FQG-08（SC-08）、FQG-09（SC-09）、FQG-10（SC-10） | 无 |

## 执行顺序

1. **FQG-R0 环境与基线冻结**：启动隔离 Docker lean 栈；记录镜像摘要、Git SHA（`gitDirty=false`）、KTX 版本；准备多身份令牌（单源可见、多源含同名可见、无数据可见、无数据工具权、无 WebUI 账号的纯 MCP 身份）；记录改前（原版本）同题 MCP 耗时、调用次数、`initialize` 耗时与基础指引原文作为对照基线。
2. **角色化可问清单与三通道（FQG-01–03）**：通过真实 `/mcp` 以各身份读取 `initialize` instructions、`lucy_catalog` 响应、`prompts/list`／`prompts/get`，核对来源可追溯、去重排序确定性、空范围、隐藏名负控与撤权失效；`canonical`／`legacy` 双 Profile 命名。
3. **首会话引导与拒绝／空结果下一步（FQG-04–06）**：以真实 MCP 会话或合成对话验证首会话触发与不触发边界（首个具体问题零插播、零额外调用）；逐类触发无权限、来源歧义、缺口径、参数用法类、空结果无记录、上游失败，断言分类说明、可复制下一步、最小披露与既有信封字段保留。
4. **主路径、MIP 对照、范围守卫、授权负控与兼容回归（FQG-07–10）**：`mip local` 同身份同数据改前/候选真实 MCP 耗时、调用次数、错误与恢复对照；核对无 WebUI 导航／页面／Token API／KTX 源码 diff；隐藏名负控、撤权即时失效、审计脱敏；既有 `REQ-0259`／`REQ-0284`／`REQ-0252` 回归；结束 `docker compose down` 保卷并记录清理证据。

## 边界

- 本套件只覆盖纯 MCP 服务端面与规则文本；不评 WebUI 页面或浏览器计时（本条不得触及 WebUI 用户可见面；如有意外涉及须按规范补齐真实前台浏览器＋计时，否则对应项 `BLOCKED`）。
- 不以 vitest／CR／读代码冒充本套件 PASS；跑次不得写入 Bearer 明文或未脱敏凭据。
- 登记本套件 **≠** 开发授权；**≠** 可上线；**≠** 发布取证。

## 环境档位

`lean`（最低充分档；本机隔离 Docker `deploy/compose/docker-compose.demo.yml`，独立 Compose 项目名与端口，复用 demo 种子；不启用 `target-10k`）。`mip local`：保留改前／候选同身份同数据真实 MCP 耗时与调用次数对照（不以 `mip exempt` 替代）；若实现实际改动权限热路径或全局响应提交，按实际 diff 升级 `mip linked`。会话结束必须 `docker compose -f deploy/compose/<file>.yml down`（保留 named volume），仅在确认弃用数据后 `down -v`。

## 证据与总判定

按[测试台约定](../../CONVENTIONS.md)判定：每条用例保留脱敏 MCP 原始 JSON-RPC 报文（含 `initialize` 响应、`tools/list`、`prompts/list`／`prompts/get`、`lucy_catalog`、失败与空结果原文）、独立 SQL 真值（空结果场景）、审计脱敏核对、`mip local` 对照表、清理记录。逐项全过且清理完成才可登记 PASS；有 Finding 按约定登记 `PASS WITH FINDINGS` 并写明范围。

## 风险与未覆盖

- 首会话引导依赖模型按 instructions 执行：真实 Agent 行为存在随机性，须以真实宿主/受控模型与合成对话双轨取证，并在跑次记录提示词与观察结果；不得只凭 instructions 文本存在判 PASS。
- `prompts/list` 在部分客户端不展示：FQG-03 须在协议层验证，并记录客户端可见性差异说明；主引导仍以 instructions／`lucy_catalog` 通道为准。
- 若 `REQ-0252`／`REQ-0284` 未合入，相关命名派生与失败信封字段断言按实际候选范围标注 NOT RUN／部分执行，不得以旧版结果冒充。
