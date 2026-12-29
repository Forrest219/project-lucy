# REQ-0306：客户 K8s 实例样例 lucy.version 纳入版本门禁

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0306` |
| 类型 | `工程治理` |
| 优先级 | `P1`（下次客户出包前必合入 `main`；不入既有核心分母） |
| 阶段 | `S3`（2026-12-23 委托人明示确权并授予开发授权；以 Spec 头部「阶段」格为唯一事实源） |
| 目标环境 | 版本投影门禁与客户出包预检；目标版本 `—`（工程门禁，下次客户包前合入主干） |
| Spec | [客户 K8s 实例样例版本门禁 Spec](../../specs/lucy-20261223-req0306-k8s-instance-example-version-gate-spec.md)（`v1.0`） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-23 委托人明示「先修门禁和规范，暂不出包」，据此授予本条 S3 开发授权。本条不授权打镜像、封包、上传或改产品 tag |

## 来源与背景

- 提出日期 / 来源：2026-12-23，承接 `20261222-r1` 封包失败复盘。同一漏检至少已出现三次：`0.42.3` 台账记录 `HELM_REQUEST_FAILED: four instance samples request 0.42.0 but Chart.appVersion is 0.42.3`；`v0.43.0` 后 r4 用 delivery-only 提交改样例；`v0.44.0` 的 `20261222-r1` 再次因样例仍为 `0.42.0` 封包失败。
- 现象或痛点：`lint:version` 已覆盖 Helm `values.lucy.version` 与 Chart `appVersion`，但不读 `deploy/k8s/examples/instance.*.example.json`。版本提交、tag CI、镜像构建都可以通过，直到封包回归拿样例做 Helm render 才失败。r4／r5 的样例修补没有回到 `main`，主干样例从 `0.42.0` 起一直未随产品版本更新。

## 期望方向（非实现承诺）

- 把 4 个客户实例样例的 `values.lucy.version` 列为 `VERSION` 投影，纳入 `npm run lint:version`。
- `delivery plan`／`preflight` 在打镜像前拒绝样例版本与本次产品版本不一致。
- 版本矩阵、出包 SOP 与逐批清单写明：版本提交必须同步这 4 个文件；交付修补必须回到 `main`。

## 非目标与边界

- 本条不打客户镜像、不封包、不上传、不改 `v0.44.0` tag。
- 不改 Helm 对 `lucy.version` 必须等于 `Chart.appVersion` 的渲染约束。
- 不把交付仓 Latest 或产品 Latest 当作本条出口。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- Spec：[lucy-20261223-req0306-k8s-instance-example-version-gate-spec.md](../../specs/lucy-20261223-req0306-k8s-instance-example-version-gate-spec.md)
- Plan：[lucy-20261223-req0306-k8s-instance-example-version-gate-plan.md](../../plans/lucy-20261223-req0306-k8s-instance-example-version-gate-plan.md)
- 错题：[2026-12-23-k8s-instance-example-version-drift.md](../../lessons/2026-12-23-k8s-instance-example-version-drift.md)
- 出包 SOP：[lucy-customer-image-delivery-sop.md](../../runbooks/lucy-customer-image-delivery-sop.md)
