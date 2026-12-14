# Lucy 客户镜像交付 Checklist

[统一 SOP](lucy-customer-image-delivery-sop.md) · [G/H/K 门禁判据](customer-amd64-image-build-checklist.md) · [C01–C20](customer-v2-upgrade-release-checklist.md)

每批复制本清单留档。每格记录 PASS / FAIL / BLOCKED / NOT RUN / N/A、执行人、时间、环境、证据路径和异常处置。仅当有本批 PASS 证据或明确不适用依据时打勾。执行检查与批准分开记录，失败后保留原结果。

| 身份 | 本批实际值 |
|---|---|
| 产品 / 全 SHA / 修订号 / 复用来源 | 待填 |
| 操作人 / 复核人 / 确认原文与时间 | 待填 |
| Docker context / builder / buildx / Helm / KTX 版本 | 待填 |
| 镜像 tag / Docker ID / config / platform manifest / index digest | 待填（未提供的摘要如实注明） |
| 外层包及 Helm 文件名、版本、字节数、SHA256 | 待填 |
| 归档和短链 URL / 原 Latest / 交付台账链接 | 未发布 |
| 已知风险 / 例外审批 / 回滚负责人 | 待填，productionReady=false |

## A. 开工前

- [ ] 运行 plan 与 preflight。版本、独立 Chart 版本、全 SHA、KTX 与实际来源一致，工作区干净，帮助白名单和 .dockerignore 合格。
- [ ] 查重本地制品、公共仓两个 tag 和 Release。核实旧版基线及备份可恢复，固定环境和性能阈值。核实工具、空间、原生验收机，禁止修改其他会话。
- [ ] **正式生成镜像前确认**。未获委托人确认停止。仅授权构建时，完成镜像验收及登记后停止。

## B. 镜像与封包前证据

- [ ] G0 记录实际 builder 和 TARGETPLATFORM / TARGETARCH。G1 linux/amd64，G2 node 与 tini 的 ELF 均为 x86-64。
- [ ] G3 入口可启动，G4 KTX 版本正确，G4b 内置 Python、断网 KTX、离线 Python 与 sl validate 可用。
- [ ] G4c 产品版本，G4d BUILD_REVISION 全 SHA 且无 dirty。G5b 仓库冒烟记录结论，G6 配置冒烟按清单通过。
- [ ] G5 核 `build/g5.json` 为 PASS，镜像 ID 对应，violations 与 missing 都为空。检查全层和最终视图，无 UAT、研发文档、测试代码、样例库、内部证据及未批准应用文件。
- [ ] 对照前一版应用文件数、解压体积和各层大小，说明增量。检查冷启动、旧卷重启、帮助、MCP 合法和拒绝路径，故障注入路由不可用。
- [ ] G8 UID 10001、空卷初始化、运行时路径。H1 `npm run gate:k8s-static`。H3/H4 在隔离 amd64 环境用 `npm run gate:k8s-kind-h3` 验旧 PVC 升级及回滚。绑定实际新旧镜像和匹配 Chart，设置 K8S_GATE_SKIP_BUILD=1、K8S_GATE_SKIP_H4=0，核实两版 config ID，保留 uid0 和 uid10001 的数据、权限及回滚证据。
- [ ] 复核 image.json、image.log 与 gates.json。原生缺证据时停，禁止用跳过项补齐。复用镜像也须按构建清单重跑门禁并单独留证。
- [ ] **确认封包授权**。检查 C01/C05 公共包无私密资料，公共包 C20 记 N/A。指定客户实例首次管理员须由供应方同次签发或复用密钥并验证 C20，已有管理员核验原状态且不重开认领。

## C. 归档验收与交付

- [ ] package、verify 成功。K6 目录与外层 tar、最终升级入口回归通过。G7 在原生 amd64 对原归档执行 `bash scripts/gates/verify-k8s-package.sh --tar "$TAR" --outer-sha256 "$TAR.sha256"`，不得跳过。核对内部 `*.g5.json` 与内层 tar 摘要，重载后按清单补齐 G1–G5 和 G8，核对全部身份。
- [ ] 镜像内无 docs/qa 等过程文件，handbook 非空、user-guide 文件集与源码一致。外层包与独立 Helm 均小于 2147483648 字节。Chart 元数据、依赖、模板和配置与外层包一致，同参数渲染无差异。离线 pullPolicy 为 Never，digest 留空。
- [ ] 两份 SHA256 与旁路、内部台账相符。每阶段更新台账并执行 `npm run lint:version`、`npm run lint:release-ledger`。未获上传授权停在此处。
- [ ] **确认公开分发授权**。只上传外层包、独立 Helm、两份 .sha256、脱敏说明、差异和必填 values 清单。检查归档及短链均为 `--latest=false`。不覆盖、无私有附件，不自动创建产品 tag。
- [ ] 从两个 Release 分别下载复算摘要和字节数，确认 Latest 未变。单边失败停止并报告，禁止改写已发资产。回报链接、摘要、与上版体积差、风险和现场待办。

## D. 真实服务器（另需授权）

- [ ] R01 同一归档在原生 amd64 导入、断网启动，核实实际镜像。R02 先留旧版对照、备份，原地升级。R03 核验管理员、角色、配置、语义资产、物理结构和合法 / 拒绝路径。
- [ ] R04 真实 DQC 首次及两次重发，对照独立 SQL，记录扫描量、分区、缓存、并发。R05 明细、NULL、重复、全量续取、类型负控。R06 真实 Agent 追问及纯 MCP 合法路径。按对应版本发布清单逐项回填，禁止以小样本替代实际负载。
- [ ] R07 对比同环境两版数据库、MCP 和用户端耗时。R08 观察重启、OOM、503/504 与 P99。R09 在可恢复副本核验回滚和数据一致性。R10 登记问题归因、责任人、Hotfix 和复验条件。
- [ ] 静默错数、漏行、越权、合法主路径中断、显著退化或持续故障立即停止扩量，按获准预案恢复并复核。生产推广与 Latest 另行决策。
