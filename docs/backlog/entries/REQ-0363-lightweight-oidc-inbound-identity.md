# REQ-0363：轻量企业 OIDC 入站身份映射与个人 MCP Token 自助归因

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0363` |
| 类型 | `需求` |
| 优先级 | `P1`（待排期，评估 `v0.47.0–v0.48.0`；不入既有核心分母） |
| 阶段 | `S0`（2026-12-30 委托人批准入池，尚未立 Spec，未获开发授权） |
| 目标版本 | `—`（评估 `v0.47.0–v0.48.0`） |
| 授权边界 | 入池不等于立项、终稿确权或开发授权；未获开发授权前禁止改运行代码 |

## 来源与背景

- 提出日期 / 来源：2026-12-30，企业内部系统 AI 化双通道定位与路线图校准（原 `P2-4` 中轻量入站身份部分前置拆分）。
- 痛点：企业全员或多部门推广统一只读 MCP 网关时，安全与内控团队要求接入既有企业 SSO（OIDC / OAuth 2.0）实现实名入站与调用归因到人，防止仅靠静态手工签发 Token 滋生影子 MCP；但直接构建下游 Per-User OAuth Token Vault 或重型多租户 IAM 联邦过重且偏离 Lucy 只读数据面主线。

## 期望方向（非实现承诺）

- 衔接 `REQ-0311`（面向用户侧的自助 WebUI），提供轻量企业 OIDC 入站登录与组织/用户组到 Lucy Role 的确定性映射规则。
- 已通过企业 SSO 认证的员工在自助门户签发、查看、轮换或吊销绑定个人身份的 MCP / Semantic Data API Token，全链路审计自动归因到实名主体。
- 保持单机私有化轻量无外置强依赖，未开启 OIDC 时现有本地会话与管理员签发路径零回归。

## 边界

- 不建设面向下游业务系统（HR/OA/报销审批）的 Per-User OAuth Token Vault 代理。
- 不替代底层数仓 User Impersonation 或多副本状态外置（保留于 `REQ-0139`）。
- 本阶段仅登记需求池 S0，导航与交互变更须在独立 Spec 阶段按规则审批。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 产品愿景：[docs/governance/vision.md](../../governance/vision.md)（v1.9）
- 路线图校准：[docs/roadmap/README.md](../../roadmap/README.md#enterprise-ai-alignment-20261230)
- 前置协同：[REQ-0311 用户自助 WebUI](REQ-0311-user-self-service-portal.md) · [REQ-0139 状态外置与多副本 HA](REQ-0139-state-externalization-and-multi-replica-ha.md)
