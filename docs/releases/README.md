# 发版台账（Release Ledger）

每个已发布产品版本一份机器可读记录，回答四个问题：**这个版本是什么、它来自哪个提交、交付物是什么、验证到了什么程度。**

`git tag` 只表达**意图**（"我打算在这个点发布"），台账表达**事实**（"发布的就是这个提交，交付物是这些摘要，门禁跑了这些"）。两者必须都在，才能追溯。

**分支现状**　日常开发走 `main`，0.42 维护走 `release/0.42`。`lucy-v0.42`、`lucy-v0.43` 已于 2026-12-16 [永久封存](../reviews/2026-12-15-req0275-cutover.md#legacy-branch-archive)。历史范围单中的旧分支名只用于追溯。

[v0.46.0 待开线范围](v0.46.0-scope.md) · 受治理的数据消费。仅登记规划，0.45.1 继续按[原范围及已批准增补](../backlog/README.md#p0-0451)跟踪。

## 怎么用

| 想问 | 去哪看 |
|---|---|
| 客户手上的包对应哪个提交？ | 对应版本的 `deliveryPackage.builtFromCommit` |
| 这一版跑了哪些门禁、哪些没跑、为什么？ | 对应版本的 `gates[]`（每条 `notExecuted` 必须写原因） |
| 这一版是哪几次跑批验的？ | 对应版本的 `runs[]` |
| 这一版能不能直接给客户？ | `deliveryPackage.productionReady` 与 `productionReadyReason` |
| 客户在跑的是不是新版本？ | 当前版本线先看产品版本顺序，再用**构建提交**确认具体构建（见下） |
| 某个旧版本当时是什么状态？ | 该版本的 `.json` 文件 |

## 同一版本线按数值递增

同一产品版本线按数值递增。2026-12-15 建线快照为 `main` 在 v0.42.2，`release/0.42` 从 v0.42.3 建立。GitHub Latest 为 `v0.42.0`。v0.42.3 的产品门禁未通过，20261215-r5 仅供集成验证。已打标签的版本顺序为 `0.42.3 > 0.42.2 > 0.42.1 > 0.42.0 > 0.41.1 > 0.41.0 > 0.40.0 > 0.35.0 > 0.30.0 > 0.25.0 > 0.20.0 > 0.17.0 > 0.2.0`。已废止的 2.0.0 只作历史记录。

判断客户运行的是哪一个具体构建，使用**构建提交**（40 位 commit）。完整提交看 `/api/health.data.gitSha`、镜像内 `/app/BUILD_REVISION`，或 WebUI「系统设置 / 版本信息」页的复制内容；该页可见文本是前 12 位。构建提交是对产品版本的补充，不能用来允许当前版本线倒退。

产品版本与 Docker、Helm Chart、纯 Manifest 等部署制品解耦。同一产品版本可以发布一种或多种制品，每种制品分别记录支持状态和门禁结果；未发布的制品必须写明原因，不得由其他制品的验收结果推定。

## 文件

- [v0.45.1-scope.md](v0.45.1-scope.md) — **v0.45.1 范围单**（开发中，预览构建）；尚未发布，不构成放行。

- [v0.42.3 台账](v0.42.3.json) · [标签范围](https://github.com/Forrest219/project-lucy/blob/cdca3651794ff2c2c7f34adbfc78cc33eed8def6/docs/releases/v0.42.3-scope.md) · [切线与门禁](../reviews/2026-12-15-req0275-cutover.md)

- [v0.42.0-hezhou-regression-checklist.md](v0.42.0-hezhou-regression-checklist.md) — 委托人指定的0.42必需发布门禁，47原题＋20横向；全通过或逐项明确审批方可放行。本轮本地UAT已FAIL，[结果](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/report.md)。预tag正式gate仍notExecuted，另列localVerification.failed，不伪造CI run；格式lint不代表放行。

- [v0.43.0-scope.md](v0.43.0-scope.md) — **已 tag 的 0.43.0 范围单**。Trace 与问询体验；主干开发版本现为 `0.44.0`。
- [v0.44.2 稳定性补丁范围单](v0.44.2-scope.md) · v1.2 仅纳入 REQ-0310（P0，S3）。#214 已合入，功能 UAT（RS-00 至 RS-13）与版本门禁（RG-01 至 RG-07）均为 NOT RUN。
- [v0.44.2 机器台账](v0.44.2.json) · 产品标签指向 `6f59e66d`，[标签流水线](https://github.com/Forrest219/project-lucy/actions/runs/51484310947)失败。保留 r1 记录及 [r2 首败](20261224-r2-checklist.md)。[r3](20261224-r3-checklist.md) 基于 `002f3af4`，仅供客户集成验证，`productionReady=false`。
- [v0.44.2 工程说明](v0.44.2-release-notes.md)与 CHANGELOG 的 `0.44.2` 段同步。[用户说明](v0.44.2-user-facing.md)保留草稿状态。
- [v0.44.1-scope.md](v0.44.1-scope.md) — **v0.44.1 补丁范围单**（基线 `v0.44.0` @ `15bfc3c3d`）。全部九项纳入需求已完成隔离 Docker UAT 与 S5 收口；tag `v0.44.1` 已切并建 GitHub Release/Latest（scoped Git release；无客户交付包；台账 `commit=e8b531a4`）。**≠ 可上线；≠ productionReady**。
- [v0.44.1-release-notes.md](v0.44.1-release-notes.md)／[v0.44.1-user-facing.md](v0.44.1-user-facing.md) — 工程向发版说明与对外叙事定稿。
- `v0.44.1.json` — **0.44.1 台账**（`commit=e8b531a4`，`deliveryPackage=null`）。全部纳入项 S5／UAT 已收口；tag `v0.44.1` 已切，GitHub Release/Latest 已建；`real-e2e`／客户包链未执行（无 self-hosted runner）。**≠** 可上线；**≠** productionReady。
- [v0.44.0-scope.md](v0.44.0-scope.md) — **0.44.0 客户测试验证候选范围单**。独立版本提交将主干身份升为 `0.44.0`；tag 未切。含 MCP 去代号、升级明细自检、查询护栏、对账导出、Token 配置下载、RLS 受控分析查询，以及后续合入的 REQ-0294／0299／0295／0296／0297 与 REQ-0248 Wave 1。**≠ 可上线；≠ productionReady**。
- `v0.44.0.json` — **0.44.0 台账占位**（`commit=PENDING`，`deliveryPackage=null`）。tag、GitHub Release、Latest 与客户包均未授权。**≠** 可上线；**≠** productionReady。
- `v0.42.2.json` — **补丁台账**（G8 root 清理修复）；无客户交付包；**≠** 可上线；**≠** productionReady。
- `v0.42.2-scope.md` — **补丁范围单**。基线 `v0.42.1`；唯一工程增量 G8 root 容器清理，不改运行时代码。
- `v0.42.1.json` — **补丁台账**（REQ-0235 阶段镜像 + G8/CI 修复）；无客户交付包；**≠** 可上线；**≠** productionReady。
- `v0.42.1-scope.md` — **补丁范围单**。基线 `v0.42.0` @ `adf116f5`；唯一功能增量 REQ-0235 阶段镜像，工程增量 G8 清理与重复 CI 触发修复。
- `v0.42.0.json` — **基础版本 tag 台账**（`commit=adf116f5`，`deliveryPackage=null`）。tag run `49230622563` 的 `customer-amd64-native` 与 `release / spec-and-webui` 为红，`real-e2e`／`customer-release-readiness` 跳过；**不**表示可上线或 productionReady。
- `v0.42.0-scope.md` — **基础版本范围单**（tag 已切，门禁有红）。生产止血快车：`REQ-0149`／`0208`／`0246`（事故 `REQ-0247` 独立跟踪，不阻断 0.42、不宣称已修复）；**不**整车改挂未完成 0.41 五道闸核心。挑入 ≠ 开发授权；**≠** 可上线。
- `v0.41.1.json`／`v0.41.1-scope.md` — 当前已发布 REQ-0244／REQ-0245 补丁；基于已发布 v0.41.0；具体跑次与提交以台账为准。
- [v0.45.0-scope.md](v0.45.0-scope.md) — **v0.45.0 范围单**（开发中，预览构建）；尚未发布，不构成放行。
- `v0.41.0.json` — 上一已发布版本的历史台账占位（`commit=PENDING`，`deliveryPackage=null`）；正式 tag／Release 已存在，旧台账待独立回填，不据此推定其门禁通过。
- `v0.41.0-scope.md` — **上一发版范围单**（拉取制）。优先延续 0.40 未完成核心／收口项；**不**自动并入原 0.45 双核心。挑入 ≠ 开发授权；**≠** 可上线。
- `v0.41.0-user-facing.md`／`v0.41.0-release-notes.md` — 对外叙事与工程说明。
- `v0.40.0.json` — 历史已 tag 产品版本（scoped Git）。annotated tag `v0.40.0` 与正式 GitHub Release 指向 `c74a61a6…`；客户包 `20261208-r1`（`productionReady=false`）；main／tag CI 跑批见台账 `runs[]`（首次落盘时仍在进行，闸状态以回填为准）。**≠** 0.40 核心完成；**≠** 可上线。
- `v0.40.0-scope.md` — 上一发版范围单（列车已 tag；未完成项改挂 `v0.41.0`）。
- `v0.40.0-user-facing.md`／`v0.40.0-release-notes.md` — 对外叙事与工程说明。
- `v0.35.0.json` — 再前已 tag 产品版本（scoped Git）。annotated tag `v0.35.0` 与正式 GitHub Release 已指向 merge commit `731bfa00`（PR #68）；main 跑批 `46952265840` 四项 Required checks 通过（整体因非 Required MCP／WebUI smoke／demo 冒烟失败而红）；tag 跑批 `46952419679` 总体失败（`release/spec-and-webui` npm test 红灯、`customer-amd64-native` G8 失败，`real-e2e`／`release-package` 等跳过），**不**宣称 Required tag checks 通过，也**没有**客户交付包或 `productionReady`。
- `v0.35.0-scope.md` — 再前一发版范围单（列车已关／历史拉取视图）。
- `v0.35.0-user-facing.md` — **对外叙事定稿**（用户／客户可读）。对齐 tag `v0.35.0`；**不**表示可上线或客户交付。工程条目见 `CHANGELOG.md` §`0.35.0`。约定见 [`docs/plans/lucy-20261107-dual-layer-release-notes-design.md`](../plans/lucy-20261107-dual-layer-release-notes-design.md)。
- `v0.35.0-release-notes.md` — 工程向发版说明（与 user-facing 双层配套）。
- `v0.30.0.json` — 上一已 tag 产品版本（scoped Git）。annotated tag `v0.30.0` 与正式 GitHub Release 已指向 merge commit `fd2074fd`（PR #66）；main 跑批 `45451882730` 四项 Required checks 通过（整体因非 Required demo 冒烟失败而红）；tag 跑批 `45451977931` 总体失败（`release/spec-and-webui` 红灯、`customer-amd64-native` G8 失败，`real-e2e`／`release-package` 等跳过），**不**宣称 Required tag checks 通过，也**没有**客户交付包或 `productionReady`。
- `v0.30.0-user-facing.md` — **对外叙事定稿**（用户／客户可读）。对齐 tag `v0.30.0`；**不**表示可上线或客户交付。工程条目见 `CHANGELOG.md` §`0.30.0`。草稿捕捉层仍见 `drafts/0.30.0-user.md`。约定见 [`docs/plans/lucy-20261107-dual-layer-release-notes-design.md`](../plans/lucy-20261107-dual-layer-release-notes-design.md)。
- `drafts/0.30.0-user.md` — 开发中用户可见草稿（非正式；与定稿同源，含「暂缓」清单）。
- `v0.25.0.json` — 再前一已 tag 产品版本。annotated tag `v0.25.0` 与正式 GitHub Release 已指向 `e84c9ed4`；main 跑批 `42250111386` 四项 Required checks 通过；tag 跑批 `42252441241` 总体失败（`release/spec-and-webui` 红灯、`customer-amd64-native` G8 失败，`real-e2e`／`release-package` 等跳过），**不**宣称 Required tag checks 通过，也**没有**客户交付包或 `productionReady`。
- `v0.20.0.json` — 上一已发布版本，annotated tag 已指向 `abb503c`，正式 GitHub Release 已按 `v0.20.0-release-notes.md` 创建。main 跑批 `40088995603` 与 tag 跑批 `40097259604` 的四项 Required checks 均通过；项目所有者确认客户已成功部署且版本与该版本 `0.20.0` 一致，**仅客户实际部署路径按人工验收放行**。两项既有非必需 demo 冒烟检查失败并获准留到下一轮修复；GHCR 权限问题导致 GitHub 客户放行链未执行，其他制品不在放行范围内。本版未新登记交付包、镜像摘要或包哈希。
- `v0.2.0.json` — 历史版本，已被 `v0.20.0` 取代。原提交、tag、Release 与门禁事实保持不变；其中“版本号不承担大小序”是当时已撤销的错误口径。
- `v2.0.0.json` — 历史版本。`v2.0.0` tag 与 Release 保留为历史事实，未删除、未移动。该版本号的客户候选包 `20261021-r7` 实际构建自 `a93880e`（比 tag 早 36 个提交，不含本次 11 项门禁修复），台账用 `builtFromDiffersFromReleaseCommit` 如实留痕。

## 维护规则

1. **打 tag 前**先写条目，`commit` 暂填 `"PENDING"`；tag 打好后回填真实 SHA。门禁会拒绝 `PENDING` 状态下的其他不一致。
2. **一版一条**，文件名 = 产品版本号（例如 `v0.20.0.json`）。不允许同一版本号有两条记录。
3. **`deliveryPackage: null` 必须写 `noDeliveryReason`** ——「本版无交付包」是合法状态，但必须显式说明，不能靠字段缺失蒙混。
4. **`notExecuted` 的门禁必须写 `reason`** ——未跑的门禁不是缺失信息，是交付结论的一部分。
5. **交付包与发布提交不一致时**，必须显式设 `builtFromDiffersFromReleaseCommit: true` 并在 `builtFromDiffNote` 解释；否则门禁直接判失败。
6. **已经发布的条目，`runs[]` 必须列出这次发布涉及的全部跑批**，每条要有 `id` 与 `trigger`；每条 `gates[].run` 必须是 `runs[]` 里的某个 id，否则门禁判失败。`commit` 仍是 `PENDING` 且 `deliveryPackage` 为 `null` 时，还没有发布，`runs` 省略或留空；不要填占位跑批号。这种条目里的门禁只能是 `notExecuted`。
7. 跑 `npm run lint:release-ledger` 校验。
8. **从 v0.20.0 的下一产品版本起**，`deliveryPackage.productionReady === true` 必须有一条 `webui-ux-review`：`required: true`、`manual: true`、`status: passed`，`evidence` 指向已存在的 `docs/releases/ux/<产品版本>.md`，且该文件的结果块是 passed 组合。手工通过不填 CI `run`。v0.20.0 不追补这条门禁。三个阻断原因类不能被记成 passed。记录格式见 [`ux/README.md`](ux/README.md)。

## 一次发布不止一次跑批

`runs[]` 不是冗余字段。一次发布至少涉及**两次** CI 跑批，而**它们跑的门禁集合不同**：

| 跑批 | 触发 | 跑什么 |
|---|---|---|
| push run | 合并到 `main`（head = 被发布的提交） | 四项 Required check 与常规门禁。**权威的放行依据** |
| tag run | 推送 `v*` tag（head 仍是同一个提交） | 只在 tag ref 上才执行的门禁，主要是 `customer-amd64-native` |

`customer-amd64-native` 的条件是 `startsWith(github.ref, 'refs/tags/v')`——在 push / PR 跑批里它是 `skipped`，**在 tag 跑批里它会真跑**。所以「它没跑」和「它跑了并失败」必须由**不同的 run id** 分别记录，不能合并成一条。

门禁会强制 `gates[].run ∈ runs[].id`：这样一条门禁就不可能引用到不属于本次发布的跑批。

## 校验

```bash
npm run lint:release-ledger        # 校验台账完整性
npm run lint:release-ledger:test   # 校验器自身的测试
```

门禁检查：当前 `VERSION` 必须有对应条目；每条必需字段齐全；`releaseTag` 与 `productVersion` 一致；`commit` 是完整 40 位 SHA（或 `PENDING`）；同一版本号不重复。已发布条目的 `runs[]` 非空且每条有 `id` + `trigger`；未发布条目（`PENDING` 且没有交付包）的 `runs` 可以留空。已填写的 `gates[].run` 必须是 `runs[]` 里的 id。

### 门禁状态是三态，不是两态

`gates[].status` 有三个取值，**"跑了并失败"和"没跑"是两回事，不能混记**：

| status | 含义 | 必填 |
|---|---|---|
| `passed` | 跑了，过了 | `run`（CI run id） |
| `failed` | 跑了，**没过** | `run` + `reason`；且 `required` 不得为 `true` |
| `notExecuted` | 没跑（skipped / 被阻塞 / 手工项） | `reason` |

`failed` 且 `required: true` 会直接判门禁失败——**一份带红 Required check 的发版记录不允许存在**。若某个非 Required 门禁红了（当前是 `demo-db-smoke` / `postgres-demo-db-smoke`），就如实记 `failed` + 原因，并在评审文档里登记为已知缺陷待修，而不是记成 `notExecuted` 混过去。

`passed` 与 `failed` 必须写 `run`：门禁的价值在于「指向哪一次跑批」，没有 run id 的记录无法被复核。
