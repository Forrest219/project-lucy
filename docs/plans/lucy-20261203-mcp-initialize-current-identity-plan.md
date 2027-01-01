# MCP initialize 注入 Current Identity Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | MCP initialize 注入 Current Identity Plan |
| 文档类型 | Plan |
| 适用域 | 架构 |
| 对齐依据 | [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) |
| 架构对齐 | MCP §4.4 · MCP ADR-01 · MCP ADR-04 · AUTH-06 · AUTH-11 · ADJ-033 |
| 同版核对 | 2026-12-31 仅修正验收引用，与 [REQ-0376](lucy-20261231-self-identity-plan.md) 分账。原 S2 合同不变，本条独立验收不依赖自查工具 |
| 版本 | v0.4 |
| 目标版本 | v0.46.0（2026-12-28 委托人批准自 v0.45.0 推迟） |
| 历史优化批次版本 | v0.45.0 |
| 本次优化批次 | P1-A |
| 本轮文档授权 | 2026-12-25 v0.45.0 Batch 3 S2 终稿确权（纯文档定版；不发运行开发授权，不实施、不执行 UAT） |
| 撰写日期 | 2026-12-03（定版 2026-12-25） |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261203-mcp-initialize-current-identity-spec.md) v0.4（S2） |
| 适用范围 | 配对 Spec 的实施提纲；**未获 S3 开发授权前暂不开发** |
| 输出位置 | docs/plans/lucy-20261203-mcp-initialize-current-identity-plan.md |
| 稳定 ID | REQ-0179 |
| 状态 | S5｜功能合同已收口（2026-12-31 隔离 Docker lean UAT 全部 PASS，见[跑次报告](../qa/uat/suites/mcp-initialize-current-identity/runs/2026-12-31-req0179-lean-uat.md)与[收口记录](../reviews/2026-12-31-req0179-s5-closure-record.md)）；UAT：**PASS**；功能合同收口 ≠ 可上线。 |
| 授权边界 | 2026-12-31 委托人明示授予 S3 开发授权（与 REQ-0376 同期放行，推进至 S5 收口）；已完成实现、单测与隔离 Docker UAT，推进至 S5 功能合同收口（≠ 可上线） |
| 验收 | SC-01–SC-15；测试台 [UAT-SUITE-MCP-INIT-IDENTITY](../qa/uat/suites/mcp-initialize-current-identity/suite.md) |

## 目标

让问数方在 MCP `initialize` 的 instructions 中看到 `## Current Identity`（Agent 显示名、id、角色列表），完整／基础／integration 指引路径均不丢身份段；不改 ACL 与 WebUI。

## 开工前置（开发授权后）

1. Spec 终稿确权（Codex CLI 终审或委托人明示确权）。
2. 委托人另发开发授权。
3. **integration 夹具必备**；SC-05／MII-05 必做。夹具不可得时该项 BLOCKED，整套不得 PASS。Docker lean；夹具 Agent（有角色＋`description`、无角色且具合法直配；integration workload）。
4. 可触发基础指引降级的测试钩子（既有 `instructionsDecisionTestHooks`）。

## 实施步骤（授权后；本文件不授权执行）

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | 抽出／新增身份段拼装函数，锁定 Spec §2 字段与排序 | SC-02、SC-03、SC-09 |
| 2 | interactive 完整与基础指引均插入该段（Visible Scope 之前） | SC-01、SC-04、SC-09 |
| 3 | integration 静态极简指引同样插入；不改 `tools/list` | SC-05 |
| 4 | 注入关闭与密钥不泄漏；问数主路径冒烟 | SC-06–SC-08 |
| 5 | 回写 `webui/docs/07-mcp-auth-proxy-spec.md` §4.4；原项验收 | SC-10；本轮不执行 |
| 6 | 按后续 I1–I4 验证三路径快照、真实Role集、代次／撤权和轻量降级；与原项分列，不用旧MII用例改变含义代填 | SC-11–SC-15；本轮不执行 |

## 浏览器验证

不适用：本条非 WebUI、交互合同豁免；不要求浏览器验证。

## 验收

以 Spec SC-01–SC-15 为准；UAT 用例 MII-R0／MII-01–15。纯 MCP＋单测取证；证据脱敏禁 Token 原文。开发台状态按 DEVELOPMENT 更新。**MIP：** 本套件范围不含问数暖态热路径；MCP 功能收口不依赖 UAT-MIP（见 suite-faces 豁免）。若未来主张问数暖态性能，须另挂 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 与可比基线（[baselines](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。本套件已于 2026-12-31 **PASS**，见[跑次报告](../qa/uat/suites/mcp-initialize-current-identity/runs/2026-12-31-req0179-lean-uat.md)。

## 风险

| 风险 | 缓解 |
|---|---|
| 只挂完整指引、降级丢身份 | SC-04 强制；共拼装函数 |
| integration 极简路径遗漏 | SC-05；与 REQ-0119 静态路径同改 |
| instructions 膨胀／宿主折叠 | 身份段固定短；宿主折叠不计入本条 FAIL |
| 与 Visible Scope／站点角色混淆 | 段职责分离；SC-07／SC-10 叙事边界 |

## 完成定义

- SC-01–SC-15 均有候选证据；测试台可记结果。
- ≠ 功能合同收口自动等于可上线；≠ WebUI whoami 已交付。

## v0.45.0／P1-A：文档差集与后续实施设计

以 [Spec §10](../specs/lucy-20261203-mcp-initialize-current-identity-spec.md) 为新增合同。身份说明不属于0182四子波，不新增whoami／宿主展示／权限扩张。历史优化时为 S0。现值按文首 S5，UAT PASS。

| 核心用户／总纲映射 | Before → After／计划承接 |
|---|---|
| Explorer；EXP-02／04、STORY-02／07 | 额外猜Agent身份 → 三路径同一Current Identity，原业务任务不增加工具 |
| 数据部门 Ops；OPS-03、STORY-04／05 | 岗位／职责包／Role易混 → 只显示实际解析Role，兼岗与交接仍按真实grant |
| 系统运维；STORY-01／06 | 完整指引能说明身份但降级可能丢失 → 基础／integration同字段，不依赖目录扫描或重活槽 |
| CIO；CIO-01／04、STORY-05 | 身份文本误当实时授权凭据 → 握手快照与实际调用ACL分开，吊销不因旧段失效 |

### 增量步骤（独立开发授权后）

| 步骤 | 设计落点 | 后续验收 |
|---|---|---|
| I1 | 从同一已鉴权事实共拼装三路径身份；显示名／description缺失仍按原合同回退 | SC-11／14、原SC-01–06 |
| I2 | 实际Role集合、握手代次与当前ACL分开；改Role后新握手反映新事实，不新增推送协议 | SC-12／13 |
| I3 | 降级、容量满、integration正控与撤权负控，原合法身份查询与无whoami工具对照 | SC-11–14、原SC-07–10 |
| I4 | 两组品牌与三路径复核顶层标题和段锚点不变 | SC-15，MII-15 |

最低充分档 **lean**，复用已有卷，小批量单／多Role、无名／无Role、integration和降级身份；水位引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续Day-0先三路径等值及合法查询、吊销／禁用拒绝，再补全部矩阵。纯MCP无WebUI浏览器要求；测试台已同步 MII-11～15，待授权执行，不把既有MII编号复用为不同含义。

风险补充：身份卡不是实时权限证明、模板名不得生成虚拟Role、降级不能启动扫描。由SC-12–14负控并证明合法握手／查询可用。功能完成仍需SC-01–15的实际证据；本轮只做逐文件文档校验，不产生跑次。
