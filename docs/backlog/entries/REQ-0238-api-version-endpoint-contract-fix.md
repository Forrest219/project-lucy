# REQ-0238：`/api/version` 只读版本探测端点补齐

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权之外的承诺 |
| 稳定 ID | `REQ-0238` |
| 类型 | 事故修复 |
| 优先级 | P1（不入既有核心分母） |
| 阶段 | S5｜（工程门禁单测出口；无独立 Spec） |
| 目标版本 | `v0.41.0` |
| 授权边界 | 2026-12-10 委托人实测 `/api/version` 404 并裁定「方案 A：补齐实现」，即本条开发授权 |

## 来源与背景

- 提出日期 / 来源：2026-12-10，委托人据外部反馈「`/api/version` 404」要求以配置环境实测验证。
- 现象或痛点：治理文档把 `/api/version` 写成运维方既有只读接触面（[user-personas](../../governance/user-personas.md) P3），[版本轴命名规范](../../specs/lucy-20261118-version-axis-naming-spec.md)「交互合同豁免」亦称其为既有契约；但全仓历史检索显示该路由从未被任何代码提交注册，实测 `GET http://10.69.95.109:8276/api/version` 返回 404 `NOT_FOUND`。属**文档契约与实现不一致**缺陷，非运行时回归；实际版本载体只有 `/api/health`。

## 期望方向

- `GET /api/version` 作为只读薄路由返回与 `/api/health` 同源 `processIdentity`（`lucyVersion`、`gitSha`、`gitDirty`、`bundledKtxVersion`），无鉴权（与 `/api/health` 同级公开），不夹带其他字段、行为或文档改动。

## 建议验收

1. 未登录 `GET /api/version` 返回 `200` `ok:true`，四个身份字段齐备且类型正确（工程单测覆盖，含 guard 公开性与与 `/api/health` 的 `lucyVersion` 一致性）。
2. `POST /api/version` 等非只读方法不开放。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：无独立 Spec（薄实现，工程单测出口）
