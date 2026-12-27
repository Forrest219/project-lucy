# 单实例一致恢复点与安全恢复 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 配对实施 Plan／v0.3 |
| 日期 | 2026-12-25 |
| 稳定 ID / 台账号 | REQ-0174／无 |
| 状态 | S4.2｜UAT FAIL 返工，v0.3。单体、分进程 WAL 在线冻结及独立卷恢复实测通过。关联 MIP 的真实问数未完整交付，保留原判并返工。[集成裁决](../reviews/2026-12-27-req0174-integration.md) · [UAT FAIL](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-candidate/report.md) |
| 目标版本 | v0.45.0（计划） |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-C |
| 授权边界 | 保留 2026-12-25 S3 开发授权。12 月 27 日获准继续开发与本机隔离验收，限合成身份及专属卷，不涉及客户环境或发布。 |
| 验收 | [Spec](../specs/lucy-20261212-instance-consistent-backup-recovery-spec.md) SC-01–SC-08；整套实测判定 FAIL |
| 评估补遗 | 2026-12-27 [收口前评估](../reviews/2026-12-27-ops-governance-recovery-preclosure-assessment.md) F05，[UAT-SUITE-INSTANCE-CONSISTENT-BACKUP-RECOVERY](../qa/uat/suites/instance-consistent-backup-recovery/suite.md) · FAIL |
| 需求正文 | [REQ-0174](../backlog/entries/REQ-0174-instance-consistent-backup-recovery.md) |

## 目标

让CIO能核对恢复后的权限和凭据边界，让系统运维拿到可证明一致的恢复点、独立卷恢复及明确终态，让数据部门核对同代语义和固定问题，让Explorer按原客户端完成合法任务。Before是复制卷不证明一致／安全；After是捕获、恢复、完整性、安全准入、执行层与业务结果分别有证。职责与故事以[总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md)和配对Spec为准，不新增站点角色。

本轮交付包括恢复命令、隔离卷演练和专项故障证据。单体、分进程 WAL 在线冻结及独立卷恢复实测通过。关联 MIP 的真实问数未完整交付，保留原判并返工。

## 开工前置

1. 消费配对 Spec v0.3 D1 已冻结的 `main @ 2a8feae9` 全量权威载体与 6 个 SQLite 库闭环清单（必纳：`.ktx-ui/security.sqlite`、WAL 模式的 `.lucy-access/access.sqlite` 或 legacy 模式的 `access.yaml`、`.ktx-ui/audit.sqlite`、`.ktx-ui/eval/runs.sqlite` 及 `admins.yaml`、`ktx.yaml`、连接密码、内容根全量资产与发布代次状态文件；显式排除／可重建：`.ktx-ui/detail-fetch.sqlite`、`.ktx/db.sqlite`、`runtime/**`、`compiled-manifest-store`、`.ktx-ui/webui-session-secret` 与任务账本自身），统一复用 `.ktx-ui/semantic-instance-id`；等待 `REQ-0251` 先行落地 `admins-store.ts` 根级字段保留。
2. 消费配对 Spec v0.3 D2/D3 冻结的跨进程／多线程统一写冻结屏障（覆盖 control-plane、split-process proxy、`ktx-daemon`、`wal-role-commit-worker.ts`［复验独立目录日志路径］、写入与只读 `worker_threads` 及后台定时器），并采用 `db.backup()`/`VACUUM INTO`、解包清 `-wal`/`-shm`、`0700`/`0600`/`nlink===1` 校验与 `sync_runtime_mirror` + KTX reload + `serving-generation.json` 核验。
3. 消费配对 Spec v0.3 D4 冻结的带外 `security_baseline.json`（temp-write + `fsync` + rename 原子写入、按单调代次与摘要比较）、历史 WebUI Session 零复活双保险（禁继承/轮换密钥 + 离线 SQL 吊销 `admin_sessions` & 递增 `session_epoch`）、本地密码 Owner 新鲜登录 SC-05 恢复路径（严禁重开 `bootstrap.ts`）及 `audit.sqlite` 操作账本 `restore_epoch` 隔离。
4. 对照REQ-0171、0143、030073的既有范围，不借此推进WAL／守卫v2、修改监督器、改变已收口合同或启动REQ-0139。
5. 既有开发授权及工程核验见头部。按后续实际差异复核跨进程冻结、准入和问数影响，以独立套件取证。客户环境、出包和发布另行授权。

## 设计与后续实施步骤

| 步骤 | 应形成的产物 | 后续验证映射 |
|---|---|---|
| P1-C-1 状态盘点 | 列权威／投影／凭据引用、写者、数据库快照能力、文件代次、捕获任务与排除项 | SC-01／02／03 |
| P1-C-2 捕获状态机 | 意图持久化、默认30秒／最多60秒冻结、在途写收敛、WAL一致副本、前后代次、原子完成、按任务释放部分或全部冻结、异常重试 | SC-01／02／06 |
| P1-C-3 恢复与安全比较 | 独立空卷恢复、实例／格式／私有材料检查、执行层确认、独立安全基线比较与已知较新撤权保留 | SC-02／03／04 |
| P1-C-4 未知状态补偿 | 隔离范围、可信合法所有者入口、导入凭据持久禁用、明确重授／重签、旧拒绝新成交；不新开bootstrap | SC-04／05／07 |
| P1-C-5 回执与脱敏 | 捕获／目标恢复／安全／执行／业务分项状态、原因与下一步、实际耗时；私有备份权限及哨兵检查 | SC-06／08 |
| P1-C-6 局部合同证伪设计 | 冻结真值、正常／损坏／较新撤权／未知基线／中断／重放等场景，获授权后在隔离环境验证 | SC-01–SC-08 |

[Wave-3](../reviews/2026-12-25-v045-batch2-s3-wave3-uat-evidence.md) 已有部分引擎核验。后续全进程冻结、权威清单、持久隔离和恢复命令见头部跑次。沿用运维受控入口，不增加通用 MCP 工具或导航。

### 2026-12-27 验收交接补遗

按 Spec D6 依次核对运维捕获、所有者安全准入、治理方确认代次、业务人员原题复问与切换前人工交接。采用同一业务真值分别测试匹配基线、备份后撤权、同样过期的备份与基线、缺基线、无可信所有者及中途重启。隔离结论必须通过真实服务的请求证明，先证明旧会话与被吊销凭据拒绝，再按获准路径补证或重签，全局隔离时所有导入历史凭据均须拒绝。受控重签后证明新身份成功，局部隔离另验经独立核准的无关范围可用。记录源端和目标的写入资格，禁止共享卷和自动切换。SC-04/05/06/07 缺证分别保留。

按 suite-faces 的 linked 关联受影响场景，冻结、恢复前后记录同身份的正常与拒绝问数、等待、重试与恢复耗时。适用的性能专项缺证不得宣称通过，双轨原始判定与功能结论分列。

## 验收设计

最低充分档 **lean**，复用已有底座，使用独立Compose项目、独立目标卷和合成安全／业务哨兵。夹具不要求规模数据；已有规模卷不得清空或默认ensure万表。水位只引用[scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。含凭据的备份仅落Git／inbox／公共目录之外的私有目录0700／0600，普通证据只留ID、摘要与脱敏结果。

- Day-0设计：正常捕获恢复、恢复点后撤权、未知安全基线及合法补偿四臂；先证明被吊销凭据拒绝，再证明原合法问题按正确路径成交。
- 局部故障设计：冻结超时、WAL／文件变化、清单损坏、缺私有材料、任务中断／回包丢失／重放。每臂同时核对源卷不变、无主冻结、唯一写者和终态。
- 独立真值：冻结捕获时业务结果与状态摘要、安全基线来源及恢复后期望；不能用源／目标两次产品读数相等代替正确性。
- 回执设计：逐项区分已完成、未验证与隔离；记录实际冻结／捕获／恢复及首个合法MCP结果时间，不预设RTO／RPO或SLA通过线。
- 发布层只引用功能证据和恢复点标识；整版本升级、系统级灾难演练或客户验证不塞回本功能出口。

## 浏览器验证

不适用：本条内部状态机／纯MCP范围不改变用户可见 WebUI 表面，本轮无页面变更、无验证执行。若实施需要修改既有登录／治理／恢复用户可见面，先修订Spec及交互合同，另设计真实前台浏览器＋即时计时并与API分列，不能只用HTTP通过宣称页面已验。

## 完成定义

本轮完成定义是Spec／Plan、四类用户收益、D1–D5、SC-01–08和状态边界可逐项对照，文档门禁及独立CR完成；索引／需求阶段镜像由需求台同步。本轮套件 FAIL，不覆盖发布许可。

功能收口须全部必做SC有独立跑次，特别SC-05不能因合法所有者恢复入口缺失只记BLOCKED后仍收口；整包发布取证仍独立。执行会话通过显式项目名Compose，任务run --rm、结束down保卷；专属目标卷弃用须确认并清理，不删共享底座。

## 风险与回退边界

- 旧备份中的账户／Token也可能过期：完整性与安全新鲜度分判；未知即隔离，按SC-05可信恢复路径恢复业务，不依赖备份中的旧所有者权限自证。
- 冻结参与方或存储载体未查全：禁止带缺口签发完整恢复点。复制文件的方便不能替代唯一写者和一致数据库快照。
- 中断／回包丢失：持久任务归属和清单完成标记决定重查／重试；不覆盖完成备份、不自动切线上路由，不把命令停止当自动回滚。
- 主机root与数据库高权仍是基础设施信任边界；本功能不承诺隔离这些特权或让本机审计不可篡改。
- 单实例恢复不等于多副本HA；REQ-0139保持原条件触发及授权门槛，新部署支持和客户现场恢复不在本次范围。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 沿用配对Spec登记的“一致恢复点”“安全状态新鲜度”“恢复隔离”；不另造同义状态或把隔离写成恢复成功。
