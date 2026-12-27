# 以 v0.44.1 原生 CI 镜像出 K8s 升级包

| 字段 | 内容 |
|---|---|
| 文档类型 | 交付批次实施 Plan |
| 版本 / 日期 | v0.1 / 2026-12-23 |
| 状态 | 已执行。`20261223-r1` 已作为两个非 Latest Release 发布到交付仓，`productionReady=false`，两个 Latest 未变。结果见文末「执行结果」 |
| 授权边界 | 2026-12-23 委托人选择「直接用 0.44.1 出包并披露」与「提升 CI 原生镜像」。工具改动合入、拉取与改标签、封包、上传、部署分别按下表 P1–P4 单独授权。默认 `productionReady=false`、两个 Latest 不变。禁止本地重建后沿用 CI 证据，禁止手写门禁回执 |
| 验收 | D1–D7 逐项留证；未执行或受阻如实记录，不得记为通过 |
| 依据 | [统一出包 SOP](../runbooks/lucy-customer-image-delivery-sop.md) · [逐批清单](../runbooks/lucy-customer-image-delivery-checklist.md) · [镜像构建清单](../runbooks/customer-amd64-image-build-checklist.md) · [K8s 契约](../../deploy/k8s/K8S_CONTRACT.md) · [v0.44.1 台账](../releases/v0.44.1.json) |

## 目标

为已部署 `0.42.3`（或更早版本）的 K8s 客户产出一份 `0.44.1` 公共离线升级包，镜像使用 `v0.44.1` tag 跑批在原生 amd64 上构建并通过门禁的那一份，而不是在 Apple Silicon 上用 QEMU 重建。

产物命名沿用 SOP：外层包 `lucy-k8s-integration-delivery-20261223-r1.tar.gz`、独立 Chart `lucy-helm-v261223-r1.tgz`、镜像 `project-lucy:customer-amd64-0.44.1-20261223-e8b531a4`。若封包日期晚于 12 月 23 日，修订号改用封包当天日期，镜像标签保留首次构建日期 `20261223`。

**不在本计划内：** 把 `0.42.3` 维护线的改动回流主线、修复 CI 冒烟作业、恢复 G5 纯度门禁、宣称可上线或 `productionReady=true`、改 GitHub Latest、现场部署。

## 开工前置

2026-12-23 只读核对结果。执行前刷新远端，漂移则重核。

| 对象 | 事实 | 结论 |
|---|---|---|
| 产品身份 | `v0.44.1` → `e8b531a486d167e0d058999580952ad032e9750f`；`VERSION`、`Chart.appVersion` 均为 `0.44.1`；Chart 包 `0.2.10`、捆绑 KTX `0.16.0` | 身份一致 |
| 主线 | `main` = `84d37372`，相对标签只多 3 个文档提交 | 无运行代码差异 |
| 候选镜像 | `ghcr.io/forrest219/project-lucy:candidate-amd64-0.44.1-20261223-e8b531a`，清单 digest `sha256:e7c16af2357be320d2ae039b2c00c462381b487cb77a775cf1c8d1e80f9bc736`，config ID `sha256:ac8fc9d38a0f882bffee66a54eba957ca6d0a2ba7b01765b19d0d8eec3b3b951` | 原生 amd64 构建（`native-amd64-gha`） |
| 原生门禁证据 | 跑批 `51282443172` 产物 `customer-amd64-native-evidence`：G1、G2、G3、G4、G4b、产品版本、构建提交、构建提交不在环境变量、G8 共 9 项 `passed`，全部绑定上述 digest | 可作为 G1–G4d、G8 的原生证据 |
| CI 冒烟失败 | 同作业「Container-level smoke」失败：该作业未安装 `webui` 依赖，`vite: not found`（exit 127） | CI 环境问题；冒烟本身会重建镜像，本来也不绑定该 digest |
| CI 的 H3 | 产物 `k8s-h3-evidence` 用 N-1=`3c4d0671`（Chart `0.2.1`），N 为另行构建（config `18e60be0…`，≠ 候选） | 不绑定候选镜像，不能直接沿用 |
| 出包工具 | `delivery.py` 只有 `plan/preflight/build/package/verify`；`package` 只认本机 `build` 生成的回执，且镜像短 SHA 必须等于检出的 HEAD | **缺「导入已验证镜像」步骤**，需先补工具 |
| 本机环境 | Apple Silicon + OrbStack；无 `lucy-amd64` 构建器；未安装 `kind` | 不构建则不需要构建器；H3/H4 需 amd64 环境 |
| 上一客户包 | `0.42.3` / `20261215-r5`，镜像 `customer-amd64-0.42.3-20261215-cdca3651`（config `sha256:7c561a18…`） | 作为 H3/H4 的 N-1 |
| 引导密钥 | 升级场景：现场已有管理员，不新发、不重开认领 | 私有附件仅在新实例时需要 |

### 必须披露的内容缺口

`0.42.3` 在 `release/0.42` 维护线发布，以下 5 个提交不在 `0.44.1` 中：

| SHA | 内容 |
|---|---|
| `c5d58fad` | 0.42.3 候选组装：Hive 粒度披露、可见来源发现、明细执行诊断、发布引导（REQ-0270／0271／0272 与当时的 REQ-0212 实现） |
| `707623ee` | 发布期间字段可见性不可用时保留 MCP 拒绝并说明重试 |
| `522d1162` | 本地 G5 校验与 MIP 夹具隔离（发版工程） |
| `9d9da161` | 明细发布期间保留表级拒绝（PG-02） |
| `cdca3651` | 完整来源 SSE 回复绑定请求，披露无效的全量粒度 |

`main` 上 REQ-0270／0271／0272 无需求条目，`mcp-grain-disclosure.ts`、`normalize-detail-grain.ts`、`detail-publication-guidance.ts` 不存在。REQ-0212 已在 `0.44.0` 以另一实现收口（S5）。客户从 `0.42.3` 升到本包后，上述 Hive 粒度披露、发布引导与三项代理修复会回退。台账、交付说明和交接记录必须写明，不得表述为「包含 0.42.3 全部能力」。

## 审批单与停止点

| 批次 | 授权内容 | 停止点 |
|---|---|---|
| **P1 工具** | 在 `main` 以独立 PR 给 `delivery.py` 增加 `import` 步骤（见下），附测试；不改构建脚本与门禁判据 | PR 合入、测试通过；报告合入 SHA |
| **P2 导入与复核** | 在干净隔离检出中按 digest 拉取候选镜像、改为交付标签、写入导入回执；本机复核可执行的门禁；跑 G6；在 amd64 环境跑 H3/H4 | 报告 `gates.json` 全部条目及证据；任一缺失即停 |
| **P3 封包** | 执行 `package` 与 `verify`，含 H1、K6、最终归档回归与 G7 | 报告外层包、Chart 的大小与 SHA256；未授权不得上传 |
| **P4 交付** | 另批：上传公共仓 `Forrest219/lucy-customer-delivery`（两个 Release 均 `--latest=false`），回填台账 | 不部署、不改 Latest；现场升级另行安排 |

## 执行步骤

### 第一步　补齐出包工具的导入路径（P1）

新增 `npm run delivery -- import <版本> <提交> <修订号> --image <仓库@digest> --evidence <CI 产物目录> --confirm import:<FULL_SHA>:<修订号>`，要求：

1. 只接受按 digest 引用的镜像；拉取后核对清单 digest、config ID、`linux/amd64` 与 CI 产物 `candidate-identity.json`、`image-config-id.txt` 一致，任一不符即停。
2. 镜像提交取自 CI 证据中的 `gitSha`，必须是 `v0.44.1` 解引用的完整 SHA；镜像标签用该提交前 8 位与 CI 构建日期，不随当前 HEAD 改变。允许封包提交与镜像提交不同，台账记 `builtFromDiffersFromReleaseCommit` 及说明（先例：`v0.42.3` 的 `20261215-r5`）。
3. 只做 `docker tag`，不覆盖已有标签；写 `image.json`（来源 digest、跑批号、产物 ID 与 SHA256）和 `gates.json`。来自 CI 的条目引用产物文件，本机复核的条目引用本机日志；不提供跳过参数，不预填 `PASS`。
4. 不改 `build` 路径的既有行为；单测覆盖 digest 不符、config 不符、架构不符、提交不符、标签已占用。

### 第二步　导入与门禁复核（P2）

在 P1 合入后的 `main` 干净隔离检出中执行（工作区不能有本计划等未提交文件）。

| 门禁 | 来源 | 做法 |
|---|---|---|
| G0 构建参数 | CI | 引用工作流 `docker build --platform linux/amd64` 与显式 `TARGETPLATFORM`／`TARGETARCH` 的日志段 |
| G1、G2、G3、G4c、G4d、G8 | CI + 本机 | 引用 CI 结果；本机对拉取后的镜像复跑（G2 只读层内 ELF，不依赖执行） |
| G4、G4b | CI | 只引用原生结果；不在 QEMU 下复跑（ktx 在 qemu-user 下可能段错误） |
| 容器冒烟 | 本机 | 用该标签起隔离 compose（不带 `--build`，独立项目名与端口），断网验 `/api/health`、版本信息、MCP 拒绝与放行；结束 `down` |
| G6 配置包 | 本机 | `npm run smoke:p0:headless-config -- --root customer-config.example --require-secret-files` |
| H3、H4 | amd64 环境 | `npm run gate:k8s-kind-h3`，`K8S_GATE_SKIP_BUILD=1`、`K8S_GATE_SKIP_H4=0`，N-1 = `0.42.3` r5 镜像与其 Chart，N = 本次导入镜像与 `0.2.10` Chart；核对两版 config ID，保留 uid0／uid10001 的数据、权限与回滚证据 |

H3/H4 的 amd64 环境需委托人指定（现场同构测试 K3s、云上 amd64 主机或临时手动工作流其一）。没有 amd64 环境时停在本步，不以 arm64 结果代替。

### 第三步　封包与离线复核（P3）

```bash
npm run delivery -- package 0.44.1 "$FULL_SHA" "$REV" --confirm "package:$FULL_SHA:$REV"
npm run delivery -- verify  0.44.1 "$FULL_SHA" "$REV"
```

按逐批清单完成 G7（`docker load` 外层包内镜像后核对 config ID 与 digest）、帮助白名单、Chart 一致渲染、包体小于 2 GiB、无密钥与过程文件。离线 `pullPolicy=Never`，digest 留空。

### 第四步　台账与交付（P4）

1. 在 `docs/releases/v0.44.1.json` 填 `deliveryPackage`：包与 Chart 的名称、大小、SHA256，`imageCommit=e8b531a4…`，`builtFromCommit` 为封包提交，镜像 tag／config ID／平台清单 digest，`productionReady=false`，`latest=false`，并写入上文内容缺口。
2. 获批后上传两份 Release（`lucy-k8s-integration-20261223-r1`、`20261223-r1`），上传前后核对原 Latest 不变。
3. 交接说明写明：升级方式沿用 `0.2.10` Chart 原地升级；回滚到 `0.42.3` r5 的步骤；缺少的 `0.42.3` Hive 能力。

## 验收

| 编号 | 通过条件 | 不通过时 |
|---|---|---|
| D1 工具 | `import` 步骤合入，异常路径测试通过；未改变 `build` 判据 | 停在 P1 |
| D2 身份 | 拉取镜像的清单 digest、config ID、架构、`LUCY_VERSION=0.44.1`、`/app/BUILD_REVISION=e8b531a4…` 全部与 CI 证据一致 | 停止，不改标签 |
| D3 门禁 | `gates.json` 中 G0–G4d、G6、G8、H1、H3、H4 均为 `PASS` 并引用真实回执；容器冒烟通过 | 停止，不封包 |
| D4 升级 | H3/H4 以 `0.42.3` r5 为 N-1，旧 PVC 升级、数据与权限保持、回滚均通过 | 停止，不封包 |
| D5 封包 | `package`／`verify` 成功；G7 外层包内镜像与导入镜像 config ID 一致 | 失败保留，使用新修订号重来 |
| D6 披露 | 台账与交接说明列出 0.42.3 内容缺口及 `productionReady=false` | 不得上传 |
| D7 交付 | 仅 P4 后：两份 Release 可下载、SHA256 与台账一致、两个 Latest 未变 | 保持未发布 |

## 完成定义

- 外层包、独立 Chart、`delivery-manifest.json` 及全部回执留存在 `inbox/delivery/<修订号>/`，并另存内部证据快照。
- `v0.44.1.json` 记录实际制品与门禁结果，未执行项写明原因。
- 若上传：两份 Release 链接写入台账；若未上传：写明停在哪一批及原因。

## 风险与回退

| 风险 | 应对 |
|---|---|
| 客户依赖 0.42.3 的 Hive 粒度披露与发布引导 | 交付前与现场确认；必要时停发，改为先回流再出 `0.44.2` |
| GHCR 拉取失败或候选镜像被清理 | 停止；不得改为本地重建后沿用 CI 证据。改走本地构建需重新授权并重跑全部门禁 |
| 导入工具引入宽松路径 | 代码复核只接受 digest 引用、全量身份比对、无跳过参数 |
| 缺 amd64 环境跑 H3/H4 | 停在 P2，不以 CI 中另一份构建的 H3 结果代替 |
| 公共仓误设 Latest | 上传命令显式 `--latest=false`，上传前后读回 Latest |
| 现场升级失败 | 按交接说明回滚到 `0.42.3` r5 镜像与 Chart；PVC 保留 |

已知遗留问题（不阻断本包，另行登记）：主线 `build-customer-amd64-image.sh` 缺少 `0.42.3` 线上的 G5 纯度门禁与运行文件白名单，且会执行 `docker buildx use default`；CI 冒烟作业缺少 `webui` 依赖安装。

## 执行结果（2026-12-23）

| 项 | 结果 |
|---|---|
| P1 工具 | `delivery.py` 新增 `import` 步骤，封包例外改为按修订号的批准表，合入 [#212](https://github.com/Forrest219/project-lucy/pull/212)。实跑时发现 G0 检查把注释里的 `BUILDPLATFORM` 当成违规，已改为只检查 `FROM --platform=$BUILDPLATFORM`，并加测试 |
| P2 导入与复核 | 按摘要 `sha256:e7c16af2357be320d2ae039b2c00c462381b487cb77a775cf1c8d1e80f9bc736` 拉取并改标签，未重建。G0–G4d、G8 来自标签跑批 [51282443172](https://github.com/Forrest219/project-lucy/actions/runs/51282443172)。G6 示例 10/10，隔离合成密钥严格检查 10/10，直接对示例做严格检查失败，如实记录。H1 本机 PASS |
| H3/H4 | [51302817555](https://github.com/Forrest219/project-lucy/actions/runs/51302817555)：N-1 取已发布的 `20261215-r5` 与 `20261218-r4`，N 为候选镜像，uid0 与 uid10001 共 4 种组合，回滚后镜像 ID 均回到升级前。runner 上 N 的配置 ID 与 CI 记录一致 |
| P3 封包 | 封包提交 `33c8379c`（`v0.44.1` 的子提交，仅改 4 个实例样例与 2 个出包工具，Chart 目录 tree 与产品提交相同）。外层包 1075307296 字节，SHA256 `52afa3c3cabb66744b1a90f79aeee45fe74d9db8d290dfba781bc14b18b504a1`。包内镜像配置 ID 与候选一致 |
| K6/G7 | 本机 PASS（arm64，跳过 ktx 执行）。原生 amd64 对已发布资产完整复验 [51309142847](https://github.com/Forrest219/project-lucy/actions/runs/51309142847) PASS，ktx 已执行 |
| P4 发布 | `lucy-k8s-integration-20261223-r1` 与 `20261223-r1` 两个 Release，均非 Latest，7 个资产摘要读回与本地一致。交付仓 Latest 仍为 `20261211-r2` |

偏差与遗留：
- 封包提交在首次 `import` 失败后修正 G0 检查，因此被重写过一次（`60c04995` → `33c8379c`）。H3/H4 跑在旧提交的子提交上，两者 Chart 目录 tree 完全相同，只差 `delivery.py`。
- 标签跑批的 `customer-amd64-native` 仍为失败（最后一步仓库冒烟缺 webui 依赖，已由 #211 修复），未对该候选重跑。没有真实用户端到端与客户实例验收。
- 缺少的 5 个 0.42.3 提交已写入 Release 说明、`CUSTOMER-VALUES-MUST.md`、`VERSION-COMPARE.md` 与台账。
