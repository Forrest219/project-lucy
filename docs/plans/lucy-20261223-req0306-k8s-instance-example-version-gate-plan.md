# 客户 K8s 实例样例 lucy.version 纳入版本门禁 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施计划 Plan / v1.0，2026-12-23 |
| 需求 ID | [REQ-0306](../backlog/entries/REQ-0306-k8s-instance-example-version-gate.md)（P1，下次客户出包前合入 `main`） |
| 状态 | S3｜v1.0 终稿已确权，开发授权已获得（2026-12-23 委托人明示「先修门禁和规范，暂不出包」；≠ 可上线） |
| 授权边界 | 2026-12-23 委托人明示确权并授予开发授权。允许改 `lint:version`、delivery plan／preflight、4 个实例样例、版本矩阵、出包 SOP／清单与错题。禁止打镜像、封包、上传、改 `v0.44.0` tag |
| 配对 Spec | [REQ-0306 Spec](../specs/lucy-20261223-req0306-k8s-instance-example-version-gate-spec.md) |
| 验收 | `npm run lint:version`、`npm run lint:version:test`、当前树 `delivery plan`；负向：样例改回旧版本后 lint／plan 失败。夹具档：无 Docker 夹具 |
| 完成定义 | 门禁与规范落地，4 个样例与当前 `VERSION` 对齐，验证命令通过；不出包 |
| 风险 | 只改门禁不对齐样例会使主干 `lint:version` 立即变红；只对齐样例不加门禁会再次漏检。交付修补若不回 `main`，下一版仍会从旧样例出发 |

## 1. 目标

让客户 K8s 实例样例的 `lucy.version` 与产品 `VERSION` 绑定，并在版本提交、CI 和出包 plan 阶段失败，避免再次拖到封包才发现 Helm render 失败。

## 2. 开工前置

1. 需求已入常青池，稳定 ID 为 `REQ-0306`。
2. 2026-12-23 委托人明示先修门禁和规范，暂不出包。
3. 从最新 `origin/main` 开独立 worktree／分支 `fix/req0306-instance-example-version-gate`，不改 `v0.44.0` tag，不碰其他会话的主检出。

## 3. 实施步骤与模块边界

1. 将 4 个 `deploy/k8s/examples/instance.*.example.json` 的 `values.lucy.version` 改为当前 `VERSION`。
2. `scripts/release/lucy-version-governance.mjs` 把这 4 个字段列入投影；补 `lucy-version-governance.test.mjs`。
3. `scripts/release/delivery.py` 的 `plan()` 校验同样 4 个文件。
4. 更新 `docs/governance/version-matrix.md`、出包 SOP、逐批清单。
5. 登记错题 `docs/lessons/2026-12-23-k8s-instance-example-version-drift.md`。

## 4. 验收

- SC-01：`npm run lint:version` 通过，4 个样例均为 `0.44.0`。
- SC-02：版本治理单测覆盖样例投影；负向可用临时改文件验证后还原。
- SC-03：`npm run delivery -- plan 0.44.0 <40-hex HEAD> 20261223-r1` 通过。
- SC-04：不跑客户镜像 build／package／upload。

## 5. 完成定义

代码、样例、规范和错题都在本分支；验证命令通过；工作区不包含交付包产物。功能合同收口另计，本计划完成不等于可上线。

## 6. 风险

- 并行分支若也改这 4 个样例，合并时以 `VERSION` 为准。
- `v0.44.0` tag 仍指向旧样例；下次出包必须使用合入本门禁后的主干提交，或经批准的 delivery-only 提交。
