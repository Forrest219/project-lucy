# 定稿 main 到客户双 Release

发布任务从[定版、打标到客户下载链接](lucy-release.md)进入，默认只读，按当次授权分阶段执行。

[出包 SOP](lucy-customer-image-delivery-sop.md) · [批次清单](lucy-customer-image-delivery-checklist.md) · [REQ-0313](../backlog/entries/REQ-0313-fast-customer-delivery.md) · [手动工作流](../../.github/workflows/lucy-offline-delivery.yml)

仅适用于隔离集成验证。沿用 `npm run delivery` 的版本、身份、门禁及封包合同。客户仓仅限 Forrest219/lucy-customer-delivery。禁止改产品 tag、产品 Latest、上线或分发私有引导材料。完整 G5、C14b、RS、RG 和现场验收按原清单分别登记。自动结果只覆盖执行过的检查。

## 1. 先判断是否需要新包

在干净的定稿 main 上执行。版本取自 VERSION，REV 为上海日期加未用修订号，SHA 为完整提交。默认从对应版本台账读取 customerPublication.productCommit。可通过 `--base <已核对的完整产品 SHA>` 显式指明对比基线。

```bash
VERSION=$(cat VERSION)
SHA=$(git rev-parse HEAD)
npm run delivery -- plan "$VERSION" "$SHA" "$REV"
npm run delivery -- impact "$VERSION" "$SHA" "$REV"
```

| 判断 | 操作 | 验收 |
|---|---|---|
| L0 仅过程文档、测试或工作流调整 | 人工复核 changed 及原批适用性。可继续使用原包，保留旧提交、版本、日期、摘要和链接 | 有台账的原批用 verify，不创建新附件。若客户要求新 SHA，改走 L2 |
| L1 同 SHA 且已有可信候选 | 指定原准备 run，换新修订号 repack | 恢复加密候选，复核原构建回执和归档摘要，重跑镜像门禁、两版升级回滚和完整封包 |
| L2 不同 SHA 需要新包，或缺少可信候选 | 用 prepare 新建原生候选 | 只构建一次，所有后继作业加载同一归档。不得把旧摘要改标成新提交 |

impact 只提供建议。未知变更、帮助正文、打包脚本和部署示例进入 reviewRequired。改名按删除和新增处理。查重须覆盖本地失败记录、远端标签、草稿和 Actions 记录。未登记的旧批次不能凭 SHA 推断已发布。

## 2. 一次性配置

- 仓库管理员将 lucy-customer-build、lucy-customer-publish、lucy-customer-latest 三个 GitHub Environment 的部署分支限制到受保护的 main。为发布与 Latest 分别设置审核人，禁止自批。构建前取得委托人对指定 SHA、批次的镜像和封包授权，只有构建授权时走原 SOP，停在封包前。
- build 与 publish 的环境密钥 `LUCY_DELIVERY_KEY` 使用同一个高熵随机单行值（至少 32 字符）。只在传输步骤注入，严禁放入命令参数、仓库、日志或公共附件。发布和 Latest 环境分别配置仅限客户仓 Contents 写权限的 `LUCY_CUSTOMER_TOKEN`，不设置为全仓密钥。未配置时保留手工 SOP，禁止降级到明文。
- 版本负责人在定稿前审核 [版本说明和两条基线](../../scripts/release/offline/config/0.45.0.json)。在 `scripts/release/offline/config/<产品版本>.json` 维护交付输入。开发中不改 `docs/releases/` 发布保留区。两条基线使用 `产品版本@修订号`，须为两个不同的旧版本。仅 0.44.2 继续读取[原配置](../releases/offline/0.44.2.json)，新版本缺少配置即停止。按修订号核对历史台账中的归档名、SHA256 和配置 ID。若选中 customerPublication，须与 offlineDeliveryPreparation 的来源、修订和归档记录一致。禁止动态取 Latest 或退回其他修订。新版本须复核三份说明的术语、限制与适用客户。检查原生 amd64、并行 runner 配额、存储、GitHub 连通性和人工恢复计划。

## 3. 操作与审批

在 Actions 选 Lucy offline customer delivery，分支 main。每次输入 mode、sha、revision 和 confirm。下表大写项替换为实际值。RUN 始终取 prepare 或 repack 的运行 ID，HASH 为该次 Summary 中七件清单的规范 JSON SHA256，OLD 为操作前客户仓短标签 Latest。多余字段留空。

| mode | 其他输入 | confirm |
|---|---|---|
| prepare | 无 | `prepare:SHA:REV` |
| repack | source_run | `repack:SHA:新REV:RUN` |
| publish | source_run、fingerprint、previous | `publish:SHA:REV:RUN:HASH:OLD` |
| verify | source_run、fingerprint | `verify:SHA:REV:RUN:HASH` |
| verify 已登记的原批 | fingerprint 用 impact 的 publication.fingerprint，revision 填原批，sha 填当前审查提交 | `verify:SHA:原REV:HASH` |
| latest | source_run、fingerprint、previous | `latest:SHA:REV:RUN:HASH:OLD` |

1. prepare 和 repack 要求同 SHA 的 main push 日常 CI、ci-required 和实际 Docker 冒烟步骤成功。安装两份锁文件的依赖，固定 kubectl 并验证摘要。构建前执行 H1、G6 示例和严格合成配置、部署入口和出包回归。最终封包仍执行原测试。
2. 候选留存后，两台 runner 各下载并校验一份历史包，以该包 Chart 和镜像做 H3/H4。两台都跑 uid0 与 uid10001。校验目标 manifest、前后 ID、回滚与哨兵，按批保存证据。合流后才允许 package、verify、K6、G7、重载后的离线探测与帮助文件比对。任何失败都停止后继发布。
3. 审核 manifest、加密 bundle 中的七件、清单和授权范围。候选与包加密保留 7 天，公示的 manifest 只有身份和摘要。用独立安全目录解密核查，不向源码树解压。publish 获批后直接从云端并发上传两个草稿，附件完全符合清单才按长、短顺序公开。两个写入不具备原子性，禁止自动删除已公开批次。
4. 两个独立作业各匿名下载七件，对照大小、摘要、旁车和 Chart，执行原生 K6/G7。latest 另行批准，再做双入口复验和远端清单、原 Latest 检查，只提升短标签。发布与 Latest 串行，期间避免其他人工写入。改动前后均回读，外部并发写入仍有竞争窗口。
5. 下载 customer-publication，人工复核后通过台账 PR 归档至 customerPublication，保留原批信息、失败记录与实测时间。工作流不直接写 main。客户下载地址见 Summary。产品仓 tag、私有凭据、部署状态和正式验收独立管理。

## 4. 故障恢复与计时

- 禁用原批重跑。candidate 作业未成功，换批重新准备。候选成功但后续失败，先定位原因，源码保持不变时可换批 repack。源码改变、换钥、候选过期或证据冲突均回 L2。旧批不得覆盖。
- 网络中断可重新发起 publish 指向同一个成功准备 run 和同一 HASH。仅补齐身份匹配的草稿缺件。已公开的完整匹配入口可复核，异常附件、同名异物、Latest 漂移或目标变化均停止人工裁决。纯下载问题单独 verify。若 main 已前进，旧 SHA 不再接受该工作流写入，按原 SOP 复核锁定制品。
- 从 main 同 SHA 日常 CI 绿灯到两条下载复验完成计墙钟，人工确认、排队、Latest 单列。Summary 给出各作业 UTC 起止，矩阵按最晚结束计。r3 旧路径曾用约 21 分钟串行验收，约 17 分钟回传和 21 分钟本机上传。新路径仍有 Actions 制品和客户仓传输成本。L0 ≤10、L1 约 20、L2 约 30–40 分钟均为待实测目标。

## 离线镜像身份和文档范围

本机 Docker ID 可能对应 config、平台 manifest 或索引。构建证明的 configId 必须从镜像归档中经摘要和长度校验的 linux/amd64 配置取得。逐项复核归档、回执和实际加载身份，禁止用 inspect 的 ID 直接填充 configId。旧批次保留原回执，身份无法核对时停止。

/app/docs 只保留 docs/SYSTEM_HANDBOOK.md 和 docs/user-guide/ 中的受版本控制文件。预检核对构建上下文规则，实镜逐文件比对清单和内容。新增过程目录不得随镜像交付。
