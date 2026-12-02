# REQ-030-108：门禁速赢四项

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-030-108` |
| 清单 ID | P1-87 |
| 类型 | 需求 |
| 优先级 | P1 |
| 阶段 | S1（开立 Spec 后以 Spec 头部「阶段」为事实源） |
| 目标版本 | v0.35.0 |
| 授权边界 | 入池 ≠ 终稿确权 ≠ 开发授权。Q1–Q4 可分项授权 |

## 来源与背景

- 提出日期：2026-11-24
- 来源：[镜像能力测试与门禁现状审阅](../../reviews/2026-11-24-image-candidate-gate-review.md) §2.2、§2.3、§2.6、§5.1
- 痛点：集成分支长期无 CI；发版性能正式锚点在 `inbox/`；升级后 MCP 兼容默认关；升级保护校验对删行与扩展数据面几乎无效

## 期望方向（非实现承诺）

| 编号 | 方向 |
|---|---|
| Q1 | `lucy-ci.yml` push → `lucy-v0.35` + 每日 schedule；workflow 列车措辞对齐 `0.35` |
| Q2 | 正式 perf 基线 git 跟踪；`--previous` 默认指向正式锚点 |
| Q3 | 升级默认 `LUCY_MCP_COMPAT` 开启，仅 `0` 跳过且醒目提示 |
| Q4 | 升级保护改语义快照（SQLite 行语义 + 扩展路径树哈希 + Token 升级后 MCP 烟雾） |

## 非目标与边界

- 不含 P1-86 镜像候选全量 L1 门禁
- 不改 WebUI／Proxy／KTX 产品运行时代码（CI 修红另条）
- 不入 0.30／0.35 核心分母

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)（索引行待后续 wave 补 Spec 链接）
- Spec：[`docs/specs/lucy-20261130-gate-quick-wins-p187-spec.md`](../../specs/lucy-20261130-gate-quick-wins-p187-spec.md)
- Plan：[`docs/plans/lucy-20261130-gate-quick-wins-p187-plan.md`](../../plans/lucy-20261130-gate-quick-wins-p187-plan.md)
- 姐妹：REQ-030-107／P1-86 镜像候选门禁