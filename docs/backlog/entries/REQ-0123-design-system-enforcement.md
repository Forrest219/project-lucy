# REQ-0123：WebUI 设计系统强制落地（受限原语库 + lint 门禁 + 新页蓝图）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec |
| 稳定 ID | `REQ-0123` |
| 类型 | `需求`（WebUI 前端工程治理 + 基础体验） |
| 优先级 | `P1`（不入核心问数分母） |
| 阶段 | `S3`（开发授权已获得：Batch A–D；**OQ-3 已裁＝评测域**；文案已落地） |
| 目标版本 | `v0.35.0`（可调） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-11-28：A → B → C →「继续推进」授权 **D**；2026-11-30：**OQ-3 已裁**＋授权文案落地（Eval Domain →「评测域」） |

## 来源与背景

- 提出日期／来源：2026-11-28／[UI/UE 交互评审报告 v1.1](../../reviews/2026-11-28-webui-ui-ue-interaction-review.md)（基线 `8057bf76`）＋交叉审阅修订。
- 问题：规范文档齐全，但缺代码原语与机器门禁，新页仍自由发挥；存量有失效 Tailwind 类、原生 `confirm`、裸表与异步三态断层。
- 与既有条目：新建本 ID 承载「原语库 + `lint:design-system` + 新页蓝图」；`REQ-030-044`／`REQ-030-045` 由本方案分批承接（见 Spec §1.2／OQ-2）。

## 期望方向（非实现承诺）

- 四层防线：受限 UI 原语 → 存量只减不增门禁 → 新建页面蓝图 → `app.css` 分层（后者属 Batch D）。
- Batch A 先行：门禁 + 蓝图 + `<Button>` / `<ConfirmDialog>`，锁住新债。
- 不引入重型 UI 框架；不改主导航 IA；不问数主路径。

## 非目标与边界

- Batch B–D（存量清零、DataGrid 体验、浮层／徽章收敛、CSS 拆分）未获本轮开发授权。
- ~~评测域 `Domain` 术语（OQ-3）~~ → **已裁并落地（2026-11-30）**：中文主术语「评测域」。

## 关联

- Spec：[docs/specs/lucy-20261128-design-system-enforcement-and-primitives-spec.md](../../specs/lucy-20261128-design-system-enforcement-and-primitives-spec.md)
- 评审：[docs/reviews/2026-11-28-webui-ui-ue-interaction-review.md](../../reviews/2026-11-28-webui-ui-ue-interaction-review.md)
- 承接：`REQ-030-044`（文档收敛）、`REQ-030-045`（逐页存量整改）
- 常青需求池：[docs/backlog/README.md](../README.md)
