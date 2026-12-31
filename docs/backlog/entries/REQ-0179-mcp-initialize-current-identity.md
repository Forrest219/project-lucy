# REQ-0179 MCP initialize 注入 Current Identity（问数方 whoami）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0179` |
| 类型 | 需求 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | **S5**（功能合同已收口 v0.4；2026-12-31 隔离 Docker lean UAT 与 23 项单测全部 PASS，见 [跑次报告](../../qa/uat/suites/mcp-initialize-current-identity/runs/2026-12-31-req0179-lean-uat.md) 与 [收口记录](../../reviews/2026-12-31-req0179-s5-closure-record.md)；原终审见 `docs/reviews/2026-12-25-req0179-s2-independent-review.md`） |
| 目标版本 | `v0.46.0`（2026-12-28 自 `v0.45.0` 推迟） |
| 授权边界 | 2026-12-31 获委托人 S3 开发授权并完成实现与隔离 Docker UAT，**S5 功能合同收口 ≠ 可上线**。**不是** REQ-0182 子波。UAT：**PASS**。 |

## 来源与背景

- 提出日期 / 来源：2026-12-03／现场使用反馈（xingchen）
- 现象：问数方经常不知道当前 MCP Token 对应 Lucy 上哪一个 Agent、绑了哪些授权角色；治理侧有名册，问数主路径（纯 MCP）无自助身份卡
- 现网：`initialize` instructions 有 Visible Scope（连接／来源），**无** Agent 显示名／id／角色列表；WebUI 侧栏是站点角色，与 ACL 角色不是同一身份面

## 期望方向（非实现承诺）

- 在 MCP `initialize` 注入的 instructions 中增加 `## Current Identity`：Agent 显示名 + Agent id + 角色列表（有说明则 `说明 (角色标识)`）
- 完整指引与基础指引（截止／容量降级）**都必须**带身份段；不依赖 catalog
- 本轮不做 WebUI、不做 `lucy_whoami` 工具、不把宿主是否展开 instructions 纳入验收

## 非目标与边界

- 不解决 WebUI「站点角色 vs ACL 角色」混淆（可另立需求；与 REQ-0170 术语面相关）
- 不写 Token 原文／权限散文／表工具清单（能力仍看 Visible Scope）
- 不改 ACL 编译语义、不改 Visible Scope 四元组行格式

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- [Spec](../../specs/lucy-20261203-mcp-initialize-current-identity-spec.md) · [Plan](../../plans/lucy-20261203-mcp-initialize-current-identity-plan.md)
- [UAT](../../qa/uat/suites/mcp-initialize-current-identity/suite.md)
- 相关（非本条出口）：[REQ-0135 Visible Scope 摘要](REQ-0135-visible-scope-summary-and-long-followup-wall.md)；Proxy 指引机制见 `webui/docs/07-mcp-auth-proxy-spec.md` §4.4

## 2026-12-12 套件优化

按委托人批准纳入[MCP P0／P1套件优化](../../reviews/2026-12-12-mcp-p0-p1-spec-suite-optimization.md)，本次仅修订Spec／Plan并标记v0.45.0计划；Spec头部仍为S0，终稿与运行开发授权不由本次文档授权代替，未执行UAT。原历史记录只说明当时范围。

## 2026-12-31 同版联验

[REQ-0376](REQ-0376-self-identity.md)另承接 `self_identity_get`。本条仍只负责握手时的 Agent 和角色，沿用 v0.4 S2 的展示、降级与禁披露约束。静态身份问句可直接引用握手，明确要求刷新、凭据或生效范围时由新工具按调用时核对。两者共享身份格式与夹具，各自授权、验收和判定。[联验场景](../../qa/uat/suites/self-identity/cases.md)含同版一致、变更后复查与重新连接。补齐 Plan 与 UAT 的 SC-11～15 映射，保留本条 Spec v0.4 终稿及授权边界。
