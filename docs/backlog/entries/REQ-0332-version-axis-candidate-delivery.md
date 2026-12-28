# REQ-0332：版本轴候选号、晋级与交付追溯（暂缓开发）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0332` |
| 历史来源 | 自 [REQ-030-072](REQ-030-072-version-axis-naming.md)（P1-51）第二阶段拆出。`REQ-030-072` 与 `P1-51` 仍是一期不可变别名，不改号 |
| 类型 | `需求` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S1`（开立 Spec 后以 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `—`（暂缓开发；不挂当前发版列车） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-27 委托人批准拆分并明示暂缓开发。重启须重新走终稿确权与另发开发授权 |

## 来源与背景

- 提出日期 / 来源：2026-11-18 版本轴 v0.3 设计；2026-12-27 自 REQ-030-072 第二阶段拆出。
- 现象或痛点：一期已能把开发目标、日常 Preview 安装和发布写入边界分开。候选镜像仍缺少流水线自动分配的 `rc.N`、按制品摘要晋级、交付仓反查和私有化分叉定位。这些能力尚未实现，也未获本条开发授权。

## 期望方向（非实现承诺）

- 候选专用流水线按产品号自动分配单调 `rc.N`，与日常 Preview、GitHub 手工预览号分开。
- 正式状态须有与实际部署 digest、版本和提交绑定的可验证晋级记录，复用已验收镜像。
- 交付主键自动分配，源码台账与交付索引双向可追；私有分叉按可达对象给出共同祖先和差异。
- 细节以配对 Spec 草案为准。本稿不构成施工范围。

## 非目标与边界

- **暂缓开发**：不改运行代码，不分配候选号，不写晋级凭据或交付仓。
- 不重做一期已合入的开线、Preview、双接口、版本页和发布准入。
- 不把 GitHub 手工 `vX.Y.Z-rc.N` 预览标签当作镜像分配器。
- 不因入池宣称可上线或已发布。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 一期：[REQ-030-072](REQ-030-072-version-axis-naming.md) · [一期 Spec](../../specs/lucy-20261118-version-axis-naming-spec.md)
- 主 Spec：[lucy-20261227-version-axis-candidate-delivery-spec.md](../../specs/lucy-20261227-version-axis-candidate-delivery-spec.md)
- 配对 Plan：[lucy-20261227-version-axis-candidate-delivery-plan.md](../../plans/lucy-20261227-version-axis-candidate-delivery-plan.md)
- 测试台：[UAT-SUITE-REQ0332-VERSION-AXIS-CANDIDATE](../../qa/uat/suites/req0332-version-axis-candidate/suite.md)
