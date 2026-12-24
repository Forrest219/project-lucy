# Lucy 0.44.2 · 20261224-r3 出包验收

2026-12-24 · 操作及交叉复核由 Codex 执行，未另设人工复核。适用客户离线集成验证。已在客户仓公开，未部署，productionReady=false。原产品标签 v0.44.2 仍指向 6f59e66d，公开交付 r1 保留。产品 Latest 为 v0.44.1，交付 Latest 已从 20261211-r2 切至 20261224-r3。

[r2 首败](20261224-r2-checklist.md) 已保留。本批补齐 WebUI 依赖，将封包预演客户端固定为与历史包相同的 kubectl 1.33.9，再于构建前运行全部部署和出包回归。没有复用旧镜像或旧回执。

## 来源与授权

本批获准构建、独立封包并对照历史包复验。按[出包 SOP](https://github.com/Forrest219/project-lucy/blob/002f3af4/docs/runbooks/lucy-customer-image-delivery-sop.md)和[逐批清单](https://github.com/Forrest219/project-lucy/blob/002f3af4/docs/runbooks/lucy-customer-image-delivery-checklist.md)执行。源码及封包均为 `002f3af4897319efca0dcf8e1ea293dcd4e6dac2`，干净检出。独立[证据分支](https://github.com/Forrest219/project-lucy/commit/1d343a3b20edd6744ca3b3747298a93cfb472faa)只负责调度和复核，未进入产品源码。[原生 CI](https://github.com/Forrest219/project-lucy/actions/runs/51522507001/job/159229436863) 使用 Ubuntu 24.04、linux/amd64、lucy-amd64。Chart 0.2.10，appVersion 0.44.2，KTX 0.16.0。未向镜像仓库推送。

- 镜像 `project-lucy:customer-amd64-0.44.2-20261224-002f3af4`
- Docker ID `sha256:ad77218bc4abf24c19e8a47a6fac3e2af9d27b2ccb62081078a5811dd87e1e03`
- 配置 ID `sha256:ad77218bc4abf24c19e8a47a6fac3e2af9d27b2ccb62081078a5811dd87e1e03`
- 平台清单 `sha256:32e4083eb98c5e9887b30bb7e8d700ac7d0d295bd007510fc71a4b0f569ed8f4`
- 索引 `归档未提供`
- 镜像 tar SHA256 `2a9f24fe84365345c45dc0f06ed07e3ffd02007ee942919671516a9fc912f262`

## 交接清单

只交接 customer 目录。其他文件含内部证据。历史长短入口核对 20261214-r1、20261215-r5、20261223-r1、20261224-r1，共 28 对附件名称、字节和摘要相符。另重算 0.44.1 和 0.44.2 r1 本地 14 件并与远端比对。外层包较 r1 变化 -9,375,535 字节。

| 文件 | 字节 | SHA256 |
|---|---:|---|
| `CUSTOMER-VALUES-MUST.md` | 2,031 | `20b5e72d9cb90f58d44a21fceec0bb7fada4605768686981e5f569dc22468884` |
| `RELEASE_NOTES.md` | 3,481 | `dd264a9ee726e5626eac96bf0a75d9fdef50ad428792c1cf1fd27de9b0160fec` |
| `VERSION-COMPARE.md` | 1,958 | `93ff07033e9a6dc203a7c8d5d6c929d275a20a38b63a568e7fce41a724e87570` |
| `lucy-helm-v261224-r3.tgz` | 37,601 | `39a21edb0ce938dbb86330edc996891e22a7de10b3e5a35cb8d29002d9032fab` |
| `lucy-helm-v261224-r3.tgz.sha256` | 91 | `33e5e33def433cbd7f706ddbdcf18e5737a755b4db085c5c35c052b5e9d63359` |
| `lucy-k8s-integration-delivery-20261224-r3.tar.gz` | 1,066,039,356 | `f8ccff2c35078117e5b87ae72c9134afd52866568e29d0124ab02531ca0c5eff` |
| `lucy-k8s-integration-delivery-20261224-r3.tar.gz.sha256` | 115 | `55f8539701fddefd231fe38958b1bb869625108d75be49c9e3930f9a613976f9` |

## 已执行与限制

| 项目 | 结果与证据 |
|---|---|
| plan、preflight、版本及台账 | PASS。锁定 SHA，源版本与样例一致。 |
| G0–G4d、G8 | PASS。image.log、build/buildx-metadata.json 和 evidence/tools.log 可复核。Node 与 tini 的 ELF、断网 KTX、内置 Python 和语义校验、版本、构建提交、UID 10001 与空卷初始化均通过。 |
| G5 | [相同 SHA 日常 docker-smoke](https://github.com/Forrest219/project-lucy/actions/runs/51509415088/job/159187036409) PASS，WebUI 测试由另一作业执行。完整独立 G5 未重跑，该命令会另建测试镜像。 |
| G6 | 样例 10/10、隔离合成值严格检查 10/10。原样例直接严格检查 FAIL 9/10，缺少示例外置数据库密码文件。未使用客户密码。 |
| H1 | Helm 静态检查 PASS。 |
| H3/H4 | 已发布旧包 SHA256 和配置 ID 验证通过。两版各两种旧卷，升级、数据哨兵、健康、故障回退、回滚与再升级通过。详见下表。 |
| 公共包 C01/C05 | 公共模式及引导附件回归通过。未签发客户凭据，C20 在此模式 N/A。 |
| package、verify、K6/G7 | PASS。两份压缩包小于 2 GiB，校验和、构建信息、归档重载、断网运行、帮助内容和独立 Helm 同参数渲染通过。HTTP/HTTPS 安装及升级仅模拟集群读取，使用真实客户端预演。 |
| C02、C03、C04、C06、C11、C17 | 合成配置与自动回归通过，现场实例、登录与运维行为待核。 |
| C07–C10、C18 | PASS。源码、离线架构、内外摘要、六类资源解析和归档文件集均在本批校验。 |
| C12–C16 | 未做实际客户升级、认领、带业务数据的 PVC 恢复和再升级。C14b BLOCKED，缺少候选兼容性报告和实例私有基线，POST 和 ROLLBACK_VERIFY 均为 SKIPPED。 |
| C19 | r3 另占修订，r2 无成品。同日同提交按统一工具生成同名本地标签，临时机构建互相隔离，两次配置 ID 不同。只采用 r3 摘要。 |
| 现场验证 | H5、R01–R10、真实用户端到端未执行。RS-00 至 RS-13 及 RG-01 至 RG-07 未完成。旧标签 spec-and-webui 和正式性能作业失败。客户回退人和实例备份须在现场操作前确定。 |
| 已知差异 | 缺少 0.42.3 的五个维护线提交。归档 CUSTOMER-UPGRADE.md 第 3 行沿用旧版本 0.40.0，已在外部说明勘误。未演练 r1 到 r3。 |
| 分发 | 按委托人单独授权发布客户双入口，分别回读七件并验证摘要。仅短入口设为客户仓 Latest，保留长入口和原有批次。未改产品标签，未部署。 |

| 历史批次 | 旧卷 | 升级前 | 升级后 | 回滚与升级前 |
|---|---|---|---|---|
| 20261223-r1 | uid0 | `docker.io/library/import-2026-12-24@sha256:475d3f0f30cbb70e9ecf6fe1ef37f06717fa15d4f6d05ecdec8150ca8211f1ce` | `docker.io/library/import-2026-12-24@sha256:32e4083eb98c5e9887b30bb7e8d700ac7d0d295bd007510fc71a4b0f569ed8f4` | 一致 |
| 20261223-r1 | uid10001 | `docker.io/library/import-2026-12-24@sha256:475d3f0f30cbb70e9ecf6fe1ef37f06717fa15d4f6d05ecdec8150ca8211f1ce` | `docker.io/library/import-2026-12-24@sha256:32e4083eb98c5e9887b30bb7e8d700ac7d0d295bd007510fc71a4b0f569ed8f4` | 一致 |
| 20261215-r5 | uid0 | `docker.io/library/import-2026-12-24@sha256:66de5926e15570f4a93bbcb0e6c32c25e5db8546cf0b63d0179f1eb8a2c802d9` | `docker.io/library/import-2026-12-24@sha256:32e4083eb98c5e9887b30bb7e8d700ac7d0d295bd007510fc71a4b0f569ed8f4` | 一致 |
| 20261215-r5 | uid10001 | `docker.io/library/import-2026-12-24@sha256:66de5926e15570f4a93bbcb0e6c32c25e5db8546cf0b63d0179f1eb8a2c802d9` | `docker.io/library/import-2026-12-24@sha256:32e4083eb98c5e9887b30bb7e8d700ac7d0d295bd007510fc71a4b0f569ed8f4` | 一致 |

## 公开分发复核

- [20261224-r3](https://github.com/Forrest219/lucy-customer-delivery/releases/tag/20261224-r3) · [七件匿名下载校验与原生归档复验](https://github.com/Forrest219/project-lucy/actions/runs/51536503376/job/159274949504) PASS。
- [lucy-k8s-integration-20261224-r3](https://github.com/Forrest219/lucy-customer-delivery/releases/tag/lucy-k8s-integration-20261224-r3) · [七件匿名下载校验与原生归档复验](https://github.com/Forrest219/project-lucy/actions/runs/51536503376/job/159274949819) PASS。

20261224-r3-offline.json 和 offlineDeliveryPreparation 保留生成时快照。公开状态以 v0.44.2.json 的 customerPublication 记录为准。Latest 只标识客户验证包下载入口，生产放行限制继续生效。
