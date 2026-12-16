# REQ-0254：Lucy 接入 Skill 与首次问数体验

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）；不构成开发授权 |
| 稳定 ID | `REQ-0254` |
| 类型 | 需求 |
| 优先级 | P1（`v0.42.0` 升级目标：用户接入；同列车非核心跟踪） |
| 阶段 | S5 |
| 目标版本 | `v0.42.0` |
| 授权边界 | 委托人 2026-12-12 在套件起草后明确授权落地开发并进行 CR；开发授权已获得。本轮后续已获隔离 Docker 与 Claude Code 验证授权；仅专属测试身份和合成数据，不公开发布；实测结果由测试台登记 |

## 来源与背景

- 提出日期／来源：2026-12-12，委托人。借鉴 Readdy Website Builder Skill 的实际接入体验：提供凭据位置后，由 Agent 完成安装、配置与只读连接验证。
- 当前 Lucy 已提供客户端 MCP 配置片段和连接时的动态问数指导，但用户仍需理解客户端配置、服务地址、个人凭据和首次验证。业务 Skill 与配置作者 Skill 已存在，均不等同于通用的用户接入包。
- 本需求面向问数方，目标是从“复制 MCP 配置”升级为“把官方接入入口交给自己的 Agent，完成接通并问出第一条有来源的结果”。

## 期望方向（非实现承诺）

1. 提供可独立分发、可核对版本与来源的 `lucy-connect` 接入 Skill，包含接入指导、客户端适配及连接自检；服务地址与每个用户自己的 Lucy Token 通过私有配置接入，不进入公开包或对话日志。
2. 复用现行 Lucy 主面 `/mcp`、身份／ACL、动态指导与审计，不引入第二套查询接口或权限模型；业务口径与可见数据继续按权限从服务端获取。
3. 覆盖安装、凭据配置、客户端生效、真实首次问数、故障恢复、重复接入与卸载；不支持自动安装的宿主提供可执行的手工 MCP 路径。
4. 按真实客户端逐项认证支持范围；既有纯 MCP 用户无需安装 Skill，原路径继续可用。功能验收以 Docker `lean` 为最低充分档，复用已有 named volume。

## 非目标与边界

- 不开发新问答界面，不新增或调整一级分组、二级菜单、页内分页 Tab。
- 不向普通问数方下发管理员凭据，不自动创建／提升权限，不在本条实现 OAuth、SSO、设备授权或账号体系重构。
- 不把全量问数规则、业务 Skill 正文、数据目录或角色名单复制进接入包；不替代 REQ-0180／REQ-0181 的配置作者工具包。
- 不依赖 Readdy 服务，不把本次启用 Readdy 的个人凭据带入 Lucy 工具包。

## 关联

- 常青需求池：[README](../README.md)
- [Spec](../../specs/lucy-20261212-lucy-connect-skill-onboarding-spec.md) · [Plan](../../plans/lucy-20261212-lucy-connect-skill-onboarding-plan.md)
- [UAT](../../qa/uat/suites/lucy-connect-skill-onboarding/suite.md) · [0.42 范围](../../releases/v0.42.0-scope.md)

## 2026-12-12 追加授权与功能验证

委托人已追加授权Docker验证并使用Claude Code。隔离A/B及真实Claude Code／Codex主路径已有证据；0.1.0安全失败、0.1.1修订复测、完整矩阵及MIP缺口见[本轮报告](../../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-12-claude-docker/report.md)。该历史跑次FAIL（其余必做臂BLOCKED），不构成公开发行或功能收口。

## 2026-12-13 功能收口

[收口记录](../../reviews/2026-12-13-req0254-s5-closure-record.md)与[跑次](../../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/report.md)已登记 PASS WITH GAP。MIP 按委托人不强制，原宿主矩阵等缺口保留。

## 2026-12-12 修复复验（历史）

当时为 S4.1；已执行授权修复，Claude Code协助开发、测试与CR；106项工程测试通过，最终0.2.6两宿主主路径复验通过。完整UAT为BLOCKED，完整矩阵、审计关联与正式MIP仍待补齐，未推进S5；[修复报告](../../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-12-remediation/report.md)。
