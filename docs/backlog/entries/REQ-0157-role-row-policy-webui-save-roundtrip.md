# REQ-0157 Role 行权限 WebUI 保存不得放大谓词

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec 终稿，**不构成**开发授权 |
| 稳定 ID | `REQ-0157` |
| 类型 | `事故修复` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S1`（以配对 Spec 头部「阶段」为唯一事实源） |
| 目标版本 | —（本列车／本分支不排期；下次解决） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。委托人 2026-12-02 明示：登记本案、起草 Spec、入需求池；**本次分支不解决** |

## 来源与背景

- 提出日期 / 来源：2026-12-02；本机 demo 角色页 `uat_role_wide_3k` 勾选 `lucy-ops` 表后保存失败。
- 现象：`PATCH /api/admin/roles/<id>` 与 `preview-row-policy` 返回 `INVALID_ROLE`／`final_rows_limit_exceeded`。
- 澄清：普通 Role「仅全部行、大量勾表」或对齐 `lucy_admin` 可见范围但无 scoped **不会**触发；触发条件是**同行策略组 ≥33 张表**经 WebUI 保存写回。
- 错题本：[2026-12-02-role-row-policy-webui-save-predicate-multiply.md](../../lessons/2026-12-02-role-row-policy-webui-save-predicate-multiply.md)

## 期望方向（非实现承诺）

- WebUI 保存后磁盘／编译语义保持「多 `names`、少量子 `predicates`」，不得按表数复制谓词导致假超限。
- 用户可见面仍是 Role 详情保存；禁止把改 YAML 当正式路径。
- 补 round-trip 回归（宽 scoped 夹具保存成功）。

## 非目标与边界

- 本分支／未获开发授权前**禁止**改运行代码。
- 不放宽 Spec 100 真超限硬上限；不把真 OR 臂／Constraints 超限改成静默截断。
- 不并入 REQ-0152（连接混用）或 REQ-0131（大目录 DOM 性能）的范围。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec：[lucy-20261202-role-row-policy-webui-save-roundtrip-spec.md](../../specs/lucy-20261202-role-row-policy-webui-save-roundtrip-spec.md)
- 配对 Plan：待下次立项
- 测试台：[修前复现套件](../../qa/uat/suites/role-row-policy-webui-save-roundtrip/suite.md) · [rpws-r1 FAIL](../../qa/uat/suites/role-row-policy-webui-save-roundtrip/runs/2026-12-02-cursor-rpws-r1.md)。本分支暂缓开发。
