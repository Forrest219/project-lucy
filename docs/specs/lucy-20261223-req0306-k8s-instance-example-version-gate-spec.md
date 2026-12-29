# 客户 K8s 实例样例 lucy.version 纳入版本门禁 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 工程门禁 Spec / v1.0，2026-12-23 |
| 需求 ID | [REQ-0306](../backlog/entries/REQ-0306-k8s-instance-example-version-gate.md)（P1，下次客户出包前合入 `main`；不入既有核心分母） |
| 阶段 | S3 |
| 状态 | S3｜终稿已确权，开发授权已获得（2026-12-23 委托人明示「先修门禁和规范，暂不出包」；≠ 可上线） |
| 日期 | 2026-12-23 |
| 实施授权来源 | 2026-12-23 委托人明示确权并授予开发授权；范围限于版本门禁、出包预检、规范与 4 个实例样例投影。不授权打镜像、封包或上传 |
| 台账号 | 无 |
| Backlog | [REQ-0306 正文](../backlog/entries/REQ-0306-k8s-instance-example-version-gate.md) |
| 配对 Plan | [REQ-0306 Plan](../plans/lucy-20261223-req0306-k8s-instance-example-version-gate-plan.md) |
| 验收与出口 | `npm run lint:version`、`npm run lint:version:test`；`delivery plan` 对当前树通过；人为把任一样例改回旧版本时上述检查失败。纯工程门禁，不挂 UAT 套件 |
| 夹具档 | 不需要 Docker 夹具。最低充分验证是本机 lint 与 delivery plan |

## 1. 问题背景

客户交付包会把下面 4 个文件原样打进外层包，最终归档回归用它们做升级／安装 dry-run：

- `deploy/k8s/examples/instance.install.http.example.json`
- `deploy/k8s/examples/instance.install.https.example.json`
- `deploy/k8s/examples/instance.upgrade.http.example.json`
- `deploy/k8s/examples/instance.upgrade.https.example.json`

升级 helper 会把样例里的 `values.lucy.version` 叠进 Helm values。Chart 要求该值等于 `Chart.appVersion`。`main` 上这 4 个文件自 `0.42.0` 之后未再对齐，导致 `0.42.3`、`0.43.0`、`0.44.0` 出包在封包阶段才失败。

## 2. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 不直接编辑这些样例；间接受出包延误影响 | 问数主路径与工具面不变 | ＝ | SC-04 | — |
| P2 治理方 | 不直接编辑这些样例 | 治理配置与权限主路径不变 | ＝ | SC-04 | — |
| P3 运维方 | 版本提交和 tag CI 可通过，封包时才因样例版本过期失败；现场若照抄过期样例，Helm render 失败 | 版本提交、CI 与出包 plan 在打镜像前就能发现样例版本漂移；合法的当前版本样例仍可通过 | ↑ | SC-01、SC-02、SC-03 | — |
| P4 管理层 | 客户包延期原因要到封包失败后才暴露 | 版本投影缺口在主干门禁可见，不改变产品版本号本身 | ＝ | SC-01 | — |

本条新增的是工程拒绝，不是最终用户主路径拒绝。合法路径是：样例 `lucy.version` 等于当前 `VERSION` 时，`lint:version` 与 `delivery plan` 继续通过。

## 3. 核心流程（伪代码）

```text
1. 读取 repo-root VERSION，记为 expected。
2. 对 4 个 instance.*.example.json：
   2.1 文件必须存在且可解析为 JSON。
   2.2 读取 values.lucy.version，记为 actual。
   2.3 若 actual != expected，记录失败并指出文件路径、actual、expected。
3. npm run lint:version：任一样例失败则整体失败，CI 不得继续当作版本投影已齐。
4. delivery plan / preflight：任一样例失败则停止，不得进入 build。
5. 4 个样例全部等于 expected 时，上述检查通过；不改 Helm 渲染约束，不启动镜像构建。
```

## 4. 闭口层级

- 层级：功能合同
- 收口性质：纯工程门禁
- 本条承诺：4 个客户实例样例的 `values.lucy.version` 成为 `VERSION` 投影；`lint:version` 与 `delivery plan` 在打镜像前拒绝漂移。
- 本条出口：当前树 `lint:version` 通过；版本治理单测通过；`delivery plan` 对锁定提交通过；负向用例证明旧版本样例会被拒绝。
- 不在本条出口：客户镜像构建、封包、上传、G7、现场 R01–R10、产品 tag 移动、Latest 切换。
- 上线关系：本条收口不表示可上线。

## 5. 验收

| 编号 | 断言 |
|---|---|
| SC-01 | 当前 `VERSION=0.44.0` 时，4 个样例的 `values.lucy.version` 均为 `0.44.0`，`npm run lint:version` 通过 |
| SC-02 | 任一样例改回 `0.42.0` 时，`collectVersionGovernanceErrors()`／`lint:version` 失败，错误信息包含该文件路径 |
| SC-03 | `npm run delivery -- plan 0.44.0 <HEAD> 20261223-r1` 在样例对齐后通过；样例漂移时 plan 失败且不创建交付目录 |
| SC-04 | 本条不改 WebUI、MCP 工具、Helm 渲染失败条件或产品运行时 |

## 6. 非目标与边界

- 不重打 `v0.44.0` 客户镜像，不继续 `20261222-r1` 封包。
- 不把 Helm values 样例（`deploy/k8s/helm/lucy/examples/*.yaml`）扩进本条；它们已随 `0.44.0` 版本提交更新。
- 不修改已发布 tag `v0.44.0`。

## 7. 关联

- 常青需求池：[REQ-0306](../backlog/entries/REQ-0306-k8s-instance-example-version-gate.md)
- Plan：[lucy-20261223-req0306-k8s-instance-example-version-gate-plan.md](../plans/lucy-20261223-req0306-k8s-instance-example-version-gate-plan.md)
- 版本矩阵：[version-matrix.md](../governance/version-matrix.md)
- 错题：[2026-12-23-k8s-instance-example-version-drift.md](../lessons/2026-12-23-k8s-instance-example-version-drift.md)
