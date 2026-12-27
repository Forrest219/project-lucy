# 以 v0.44.2 原生 CI 镜像出 K8s 升级包

| 字段 | 内容 |
|---|---|
| 文档类型 | 交付批次实施 Plan |
| 版本 / 日期 | v0.1 / 2026-12-24 |
| 状态 | 已执行。2026-12-24 委托人批准并接受三项内容缺口；`20261224-r1` 已作为两个非 Latest Release 发布，`productionReady=false`，Latest 未变。结果见文末「执行结果」 |
| 授权边界 | 仅方案起草。批准后按下表 P1–P4 执行；不部署，不改任何 Latest，`productionReady=false` |
| 验收 | D1–D7 逐项留证；未执行或受阻如实记录，不得记为通过 |
| 依据 | [统一出包 SOP](../runbooks/lucy-customer-image-delivery-sop.md) · [逐批清单](../runbooks/lucy-customer-image-delivery-checklist.md) · [上一批执行计划（0.44.1）](lucy-20261223-k8s-upgrade-package-ci-image-promotion-plan.md) · [v0.44.2 范围单](../releases/v0.44.2-scope.md) · [v0.44.2 台账](../releases/v0.44.2.json) |

## 目标

为已部署 `0.44.1`（`20261223-r1`）或 `0.42.3` 的 K8s 客户产出 `0.44.2` 公共离线升级包。镜像用 `v0.44.2` 标签跑批在原生 amd64 上构建并通过门禁的候选，不在本机重建。内容是 REQ-0310 运行时稳定性补丁：Linux 下语义文件突发导致 WebUI 卡死、非预期进程退出缺少证据。

产物命名沿用 SOP：外层包 `lucy-k8s-integration-delivery-20261224-r1.tar.gz`、独立 Chart `lucy-helm-v261224-r1.tgz`、镜像 `project-lucy:customer-amd64-0.44.2-20261224-6f59e66d`。

## 检查结果（2026-12-24）

| 项 | 现状 |
|---|---|
| tag | `v0.44.2`，注解 tag，指向 `6f59e66d6f6fa0d663db9b04cab0726a6e410a72`，即 `main` 当前头。`VERSION=0.44.2`，Chart `0.2.10`／appVersion `0.44.2` |
| 相对 0.44.1 | REQ-0310 实现（PR #214）、版本身份与预发文档（#215）、出包工具与冒烟修复（#210–#213） |
| 候选镜像 | 标签跑批 [51484310947](https://github.com/Forrest219/project-lucy/actions/runs/51484310947) 的 `customer-amd64-native` 成功（上批的 webui 依赖缺陷已被 #211 修复）。摘要 `sha256:ac991f7cef8dfcc12f7d628f43ebb04e4bf99f293da7c92e48e32e3f4e48e212`，九项镜像门禁均绑定该摘要且通过，`candidate-identity.json` 的提交与 tag 一致 |
| `release / spec-and-webui` | 失败：11,277 个用例中 1 个，`req0302-connection-create-policy-lag` 的 SC-06 在清理阶段报 `ENOTEMPTY rmdir /tmp/lucy-req0302-*`。同一提交在 main 的 push CI 中 `spec-and-webui` 与三个 vitest 分片全部成功，倾向偶发的测试清理竞态，但尚未证实。批准后可重跑该失败任务取证 |
| 其他跑批任务 | `k8s-static`、`k8s-upgrade-gate` 成功；`mcp-inquiry-performance-release` 运行中；`real-e2e` 排队（无自托管 runner，不会执行），`customer-release-readiness`、`release-package` 随之不会执行 |
| 台账 | `v0.44.2.json` 仍为 `commit=PENDING`、`deliveryPackage=null`，尚无 GitHub Release |
| 实例样例 | 四个 `instance.*.example.json` 仍写 `0.44.1`，需要像上批一样用仅含交付内容的子提交改成 `0.44.2` |
| 出包工具 | `delivery.py` 的批准表只含 `20261215-r5`、`20261223-r1`，需要加入 `20261224-r1`；脚本在封包提交里随样例一起改 |

### 必须披露的内容缺口

1. REQ-0310 的功能 UAT（RS-00 至 RS-13）与版本门禁（RG-01 至 RG-07，含三版本对照、连续 4 小时稳定性、恢复与回退、正式放行）在范围单中均为 `NOT RUN`。本包只能证明补丁已合入且镜像过了镜像层门禁，**不能证明稳定性问题已解决**。
2. 缺少 `0.42.3` 维护线的 5 个提交（`c5d58fad`、`707623ee`、`522d1162`、`9d9da161`、`cdca3651`），与 `20261223-r1` 相同，Hive 粒度披露与发布引导仍未回流。
3. 标签跑批的 `spec-and-webui` 有 1 个失败用例（见上）。`real-e2e` 等需要自托管 runner 的任务未执行，没有真实用户端到端结果。

## 开工前置

1. 委托人批准本计划，并明确接受上文三项内容缺口。
2. 标签 `v0.44.2` 保持指向 `6f59e66d`；提交变化则本计划作废并重做。
3. 本机有可用的 Docker、Helm、GitHub CLI（账号 Forrest219）与到 GHCR 的网络；H3/H4 与 G7 用 GitHub 托管 amd64 runner。

## 审批单与停止点

| 批次 | 授权内容 | 停止点 |
|---|---|---|
| **P1 工具与样例** | 建 `release/v0.44.2-delivery`（`v0.44.2` 的子提交，只改 4 个样例的版本号、`delivery.py` 批准表、`build-k8s-delivery-package.sh` 白名单）；通过 `plan`／`preflight` | 提交内容超出上述 6 个文件即停 |
| **P2 导入与复核** | 按摘要拉取候选并改标签，`delivery import`；复核 G0、G6、H1；在 amd64 runner 跑 H3/H4（N-1 为 `20261223-r1` 与 `20261215-r5`） | 任一门禁缺证据即停 |
| **P3 封包** | `package`、`verify`、本机 K6/G7，上传后在原生 amd64 完整复验 | 失败保留，用新修订号重来 |
| **P4 交付** | 回填 `v0.44.2.json` 与本计划；上传两个 Release（均 `--latest=false`）；读回核对；PR 合入台账与批准表 | 不部署，不改 Latest；产品仓不建 GitHub Release |

## 执行步骤

### 第一步　子提交与出包工具（P1）

在干净检出里 `git switch -c release/v0.44.2-delivery v0.44.2`，修改且仅修改：

- `deploy/k8s/examples/instance.{install,upgrade}.{http,https}.example.json`：`lucy.version` 改为 `0.44.2`。
- `scripts/release/delivery.py`：`APPROVED_PACKAGING` 加 `20261224-r1`（版本 `0.44.2`，产品提交 `6f59e66d…`，无 `--reuse`）。
- `scripts/gates/build-k8s-delivery-package.sh`：`case` 白名单加 `20261224-r1|project-lucy:customer-amd64-0.44.2-20261224-6f59e66d`。

随后 `LUCY_PACKAGE_COMMIT=<子提交> npm run delivery -- plan|preflight 0.44.2 6f59e66d… 20261224-r1`。同一批准表项用 PR 合回 `main`，并补一条测试。

### 第二步　导入与门禁（P2）

1. `docker pull --platform linux/amd64 ghcr.io/forrest219/project-lucy@sha256:ac991f7c…`，需要约 1 GB，本机下载较慢。
2. `delivery import 0.44.2 6f59e66d… 20261224-r1 --image … --evidence <native 证据目录> --ci-run 51484310947 --confirm import:6f59e66d…:20261224-r1`。该步骤核对摘要、配置 ID、平台、`LUCY_VERSION`、`/app/BUILD_REVISION`、`LUCY_GIT_SHA` 为空，并要求九项 CI 门禁均绑定该摘要。
3. G6（示例、隔离合成密钥严格检查）和 H1 在本机复跑，日志入证据目录。
4. 证据分支 `evidence/v0.44.2-h3` 上跑原生 amd64 H3/H4：N-1 取已发布的 `20261223-r1`（0.44.1）与 `20261215-r5`（0.42.3），N 为候选摘要；uid0、uid10001 共 4 种组合。核对 runner 上 N 的配置 ID 与 CI 记录一致，N-1 包哈希与已发布的 `.sha256` 一致。

### 第三步　封包与复验（P3）

`package`、`verify`；本机 `verify-k8s-package.sh`（arm64 跳过 ktx 执行）。上传后在 `evidence/v0.44.2-g7` 对已发布资产跑原生 amd64 完整 K6/G7。

### 第四步　台账与交付（P4）

1. 说明文件 `RELEASE_NOTES.md`、`VERSION-COMPARE.md`、`CUSTOMER-VALUES-MUST.md`，对照包为 `20261223-r1` 与 `20261215-r5`，开头写明上文三项内容缺口。
2. 上传 `lucy-k8s-integration-20261224-r1` 与 `20261224-r1`，各 7 个资产，均 `--latest=false`。读回资产摘要，核对交付仓 Latest 仍为 `20261211-r2`。
3. 回填 `docs/releases/v0.44.2.json` 的 `deliveryPackage`、`candidateImage`、门禁与运行记录，保持 `productionReady=false`；本计划追加「执行结果」。

## 验收

| 编号 | 通过条件 | 不通过时 |
|---|---|---|
| D1 工具 | 子提交只含 6 个允许文件；`plan`／`preflight` 通过；批准表 PR 测试通过 | 停在 P1 |
| D2 身份 | 拉取镜像的摘要、配置 ID、架构、`LUCY_VERSION=0.44.2`、`/app/BUILD_REVISION=6f59e66d…` 与 CI 证据一致 | 停止，不改标签 |
| D3 门禁 | `gates.json` 的 G0–G4d、G6、G8、H1、H3、H4 均为 `PASS` 并引用真实回执 | 停止，不封包 |
| D4 升级 | H3/H4 对两个 N-1 基线、两个夹具均升级成功并回滚到升级前镜像 | 停止，不封包 |
| D5 封包 | `package`／`verify` 成功；原生 K6/G7 通过；包内镜像配置 ID 与导入一致 | 失败保留，新修订号重来 |
| D6 披露 | 台账、说明文件与 Release 正文写明三项内容缺口和 `productionReady=false` | 不得上传 |
| D7 交付 | 两份 Release 可下载、摘要与台账一致、Latest 未变 | 保持未发布 |

## 完成定义

- 外层包、独立 Chart、`delivery-manifest.json` 与全部回执留存在 `inbox/delivery/20261224-r1/`。
- `v0.44.2.json` 记录实际制品与门禁结果，未执行项写明原因。
- 两份 Release 链接写入台账；若中途停止，写明停在哪一批及原因。

## 风险与回退

| 风险 | 应对 |
|---|---|
| 补丁的稳定性效果未经 RS／RG 验证，客户可能把包当成已修复版本 | 说明与 Release 正文第一段写明；客户先在隔离环境验证；需要正式放行请先完成 RG-01 至 RG-07 |
| 候选镜像在 tag 跑批里有 1 个失败的服务端用例 | 披露；批准后重跑失败任务取证；若复现为稳定失败则停止出包，先修测试再重新打 tag |
| 重打 tag 会改变产品提交 | 本计划只绑定 `6f59e66d`；若提交变化，P1 起整体重做，不沿用旧证据 |
| 本机拉取镜像慢或失败 | 重试；不改为本机重建后沿用 CI 证据 |
| 公共仓误设 Latest | 上传命令显式 `--latest=false`，上传前后读回 Latest |
| 现场升级失败 | 回滚到 `20261223-r1`（0.44.1）镜像与 Chart；PVC 保留；不要直接降到 0.42 |

## 执行结果（2026-12-24）

| 项 | 结果 |
|---|---|
| P1 | 封包提交 `eeae2c26`（`v0.44.2` 的子提交，只含 6 个允许文件）；`plan`／`preflight` 通过，批准表外的修订号被拒绝 |
| P2 | 按摘要 `sha256:ac991f7c…` 拉取并 `import`，未重建；九项 CI 门禁绑定该摘要。G6 示例 10/10、隔离合成密钥严格 10/10，直接严格检查失败如实记录；H1 PASS |
| H3/H4 | [51494041796](https://github.com/Forrest219/project-lucy/actions/runs/51494041796)：N-1 `20261223-r1` 与 `20261215-r5`，uid0／uid10001 共 4 种组合，回滚后镜像 ID 回到升级前 |
| P3 | 外层包 1075414891 字节，SHA256 `c0e4ab164202340011295d6ad3b6bf7435b04b95c0cda17cac9d1ff2426337b0`；Chart `34b338e7…6c2a`。本机 K6/G7 PASS（跳过 ktx），原生 [51499283074](https://github.com/Forrest219/project-lucy/actions/runs/51499283074) PASS（ktx 已执行） |
| P4 | `20261224-r1`、`lucy-k8s-integration-20261224-r1` 均非 Latest，各 7 个资产摘要读回一致；Latest 仍为 `20261211-r2` |

偏差：首次上传被会话回收，留下两个无 tag 草稿，已删除一个，另一个由重传接续完成，最终无残留草稿。标签跑批 `spec-and-webui` 的 1 个失败用例未重跑（整次跑批因 `real-e2e` 排队仍未结束），台账按先例记为 `notExecuted` 并写明原因。
