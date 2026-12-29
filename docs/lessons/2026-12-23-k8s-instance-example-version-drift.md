# 错题：客户 K8s 实例样例 lucy.version 未随产品版本更新，封包才失败

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-23 |
| 标签 | `gate-gap` `ops-delivery` `sev-med` |
| 环境 | 本机 Mac arm64 客户出包；产品 `0.42.3`／`0.43.0`／`0.44.0` |
| 相关 | [REQ-0306](../backlog/entries/REQ-0306-k8s-instance-example-version-gate.md) · [版本矩阵](../governance/version-matrix.md) · [出包 SOP](../runbooks/lucy-customer-image-delivery-sop.md) · [v0.42.3 台账](../releases/v0.42.3.json) |
| 状态 | `open`（门禁与规范在 REQ-0306 实施；合入 `main` 前不得当作已闭合） |

## 1. 症状与影响

客户包封包回归失败，表面错误是 `HELM_REQUEST_FAILED`。Helm 实际拒绝渲染：`lucy.version` 必须等于 `Chart.appVersion`。交付样例仍写着旧产品版本，升级入口把该值叠进 values 后直接失败。镜像构建、G1–G8、H1 都可以已经通过。

影响是客户包不能按已打 tag 的提交直接封出，只能事后做 delivery-only 修补。现场若照抄过期样例，Helm 同样无法 render。

## 2. 复现要点

1. 产品 `VERSION` 与 Chart `appVersion` 已升到新版本。
2. `deploy/k8s/examples/instance.upgrade.http.example.json` 等 4 个文件的 `values.lucy.version` 仍为旧值，例如 `0.42.0`。
3. `npm run lint:version` 仍通过。
4. 封包阶段最终归档回归调用升级入口，Helm template 失败。

## 3. 根因

分层看：

- 合同：`lucy.version` 必须等于 Chart.appVersion，这条渲染约束是对的。
- 实现：版本提交更新了 `VERSION`、Chart、`values.yaml` 和 Helm values 样例，但没有更新 `deploy/k8s/examples/instance.*.example.json`。
- 门禁：`lint:version` 的投影清单不含这 4 个 JSON；`delivery plan`／`preflight` 也不读它们。真正读取样例的是封包回归。
- 流程：`0.42.3` r5、`0.43.0` r4 都在交付提交里改过这 4 个文件，但没有回到 `main`。主干一直停在 `0.42.0`。

## 4. 为何漏检

- 版本门禁绿被当成「所有客户交付面上的版本字段都已投影」。
- 出包预检核了 VERSION 与 Chart.appVersion，没有核样例。
- 前两次用 delivery-only 提交把包封出去后，没有把同一修补合回主干，也没有补 lint。
- `0.42.3` 台账已经写下完全相同的 `packageFailure` 句子，后续出包没有把它升级成主干门禁。

## 5. 举一反三

- 下次开产品版本时，必须把 `deploy/k8s/examples/instance.*.example.json` 的 `values.lucy.version` 与 `VERSION` 一起改，并确认 `lint:version` 覆盖这些文件。
- 客户出包的 delivery-only 版本修补必须回到 `main`，不能只留在交付分支。
- 封包才跑到的回归，若失败原因是仓库内静态样例，必须前移到 `lint:version` 或 `delivery plan`。
- 台账里已经出现过的 `packageFailure` 原文，再次出包前要先对一下是否已有主干门禁。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| 登记 REQ-0306 并把 4 个样例纳入 `lint:version` 与 delivery plan | 本分支已落地 | 2026-12-23 委托人授权先修门禁和规范，暂不出包；合入 `main` 前本错题仍为 `open` |
| 合入 `main` 后再评估 0.44 客户包 | 未开 | 本条不授权出包 |
| 将本错题标为 mitigated | 未开 | 须等门禁合入主干 |

## 7. 证据指针

- `docs/releases/v0.42.3.json`：`packageFailure` = `HELM_REQUEST_FAILED: four instance samples request 0.42.0 but Chart.appVersion is 0.42.3`
- r4 交付提交 `b6ee54b1`：只改 4 个样例到 `0.43.0`，不是 `origin/main` 祖先
- `v0.44.0` / `15bfc3c3`：4 个样例仍为 `0.42.0`；`20261222-r1` 封包日志见当时 `inbox/delivery/20261222-r1/package.log`
