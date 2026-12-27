# 单实例一致恢复点与安全恢复 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 单实例一致恢复点与安全恢复 |
| 文档类型 / 版本 | 功能 Spec／v0.3 |
| 日期 | 2026-12-25 |
| 稳定 ID / 台账号 | REQ-0174／无 |
| 阶段 | S5 |
| 状态 | S5｜UAT PASS 已收口，v0.3。五种在线拓扑及独立卷恢复通过。MCP 340/340，真实问数 33/33，权限检查 61/61。[集成裁决](../reviews/2026-12-27-req0174-p154.md) · [UAT PASS](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-p154/report.md) |
| 架构对齐 | AUTH-01 · AUTH-03 · AUTH-05 · AUTH-07 · 治理面 §2 · AR-01 · AR-02 · AR-04 · AR-05 |
| 目标版本 | v0.45.0（计划） |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-C |
| 授权边界 | 保留 2026-12-25 S3 开发授权。12 月 27 日获准继续开发与本机隔离验收，限合成身份及专属卷，不涉及客户环境或发布。委托人另批准使用 P1-54 现有只读角色独立复验，保留原专用角色负控。 |
| 评估补遗 | 2026-12-27 [收口前评估](../reviews/2026-12-27-ops-governance-recovery-preclosure-assessment.md) F05，[UAT-SUITE-INSTANCE-CONSISTENT-BACKUP-RECOVERY](../qa/uat/suites/instance-consistent-backup-recovery/suite.md) · PASS |
| 需求正文 | [REQ-0174](../backlog/entries/REQ-0174-instance-consistent-backup-recovery.md) |
| 配对 Plan | [实施计划](../plans/lucy-20261212-instance-consistent-backup-recovery-plan.md) |
| 设计依据 | [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) STORY-05／08、SYS-02／03；[REQ-0251 v0.2 (S2)](lucy-20261212-ops-duty-separation-spec.md)；[REQ-0262 v0.4 (S2)](lucy-20261212-system-contracts-decodenaming-spec.md) |
| 测试台 | [正式验收 PASS](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-p154/report.md)。[既有工程核验](../reviews/2026-12-25-v045-batch2-s3-wave3-uat-evidence.md)之后追加[在线冻结](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-online/report.md)、[中断](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-interruption/report.md)和[分离权限库](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-wal/report.md)专项。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：单实例可生成一份具有可校验状态边界的恢复点，并在独立目标卷上按安全状态新鲜度决定恢复准入；无法证明安全状态时不重新放行历史凭据，同时给合法恢复操作者可执行的隔离核验与重签路径。
- 本条出口：SC-01–SC-08，覆盖本条备份／恢复状态机的真实进程、独立卷、局部故障、安全负控与合法 MCP 对照。同候选证据见测试台。
- 不在本条出口：整版本升级旅程、跨模块系统故障演练、客户现场恢复及发布证据等级；多副本接管、PostgreSQL 外置、KTX 池化、自动灾备切换、重新设计管理员认领或密码找回。
- 上线关系：本条收口不表示可上线。

## 1. Before / After 与四类核心用户

现有卷备份、镜像回退、权限载体迁移分别提供局部操作路径，但一组文件是否来自同一可恢复状态、恢复后是否复活较新已吊销凭据，仍需本条的独立合同。不能把“备份文件存在”或“新实例 health 为 200”当成安全恢复成功。

| Before：当前缺口 | After：本条承诺的具体行为 |
|---|---|
| 热库文件与语义／权限文件分别复制，缺少统一状态边界证明 | 有界停止相关写者、取得一致数据库副本及固定文件代次，生成带完整性和排除项的恢复点清单；失败产物不标记完成 |
| 旧卷可恢复启动，但撤权与凭据状态可能落后 | 恢复点完整性与安全状态新鲜度分别判断；旧安全状态不自动重获服务资格，已知较新撤权必须保留 |
| 备份成功、恢复成功与业务可用混为一谈 | 目标卷验证、执行层状态、安全准入及合法原任务逐项核对，未知原因与下一步可见 |

| 核心用户 | 工作故事 | 本条应交付的证据 |
|---|---|---|
| CIO | 交接后恢复旧备份，仍须拒绝离职人员的旧 Token | SC-04／05 的较新撤权与恢复准入负控；授权不因备份回退放大 |
| 系统运维 | 在维护窗口取得恢复点，并在独立卷证明能恢复 | SC-01／02／06 的边界、完整性、恢复步骤及实测耗时 |
| 数据部门 Ops | 恢复后原语义和发布代次一致，核对已知问题即可 | SC-03／07 的固定业务 oracle 与配置／激活对照，不要求接管主机恢复 |
| Explorer | 合法身份恢复后原客户端能继续原问题，未知状态有下一步 | SC-05／07 的纯 MCP 正向路径及明确安全隔离原因，不要求提供宿主 attestation |

## 2. 适用范围与事实源

目标是单实例、单副本，在 Docker Compose 的独立项目与目标卷上验证；开发／功能环境以 Docker 为准，不新增客户部署支持。恢复操作由企业授权的基础设施操作者执行既有受控运维入口，不新增通用 MCP 宿主机备份／恢复工具，也不因具备主机权限自动授予 Lucy Admin。

- REQ-0171 继续拥有权限载体迁移、共同提交、撤权及其回退合同；本条消费其已经确认的权威载体，不推进 WAL 迁移或旧保护退场。
- REQ-0143 继续拥有监督器与业务活性合同，本条不改自动恢复策略。
- [REQ-030-073](lucy-20261118-customer-upgrade-reliability-gate-spec.md) 只组合候选升级／恢复发布证据，不替代本条局部一致性合同。
- REQ-0139 仍为条件触发、暂缓的多副本预案；本条不触发其立项、实施或 PostgreSQL 迁移。

恢复点中的“当前”只指捕获时刻，不承诺备份后发生的业务写入自动存在，也不承诺零数据损失。RTO／RPO 应在后续授权跑次中按实际范围测量，本稿不预设 SLA 数字。

## 3. 决策与状态边界

### D1 一份清单绑定一个恢复点（含 `main @ 2a8feae9` 全量权威载体与排除清单）

恢复点清单（`schema_version: 1`，未知主版本一律 fail-closed 拒绝；兼容矩阵须显式登记 [REQ-0262 v0.4 (S2)](lucy-20261212-system-contracts-decodenaming-spec.md) §2.3 根级 `builtin_id_schema_version` 与中性／旧式 Role 及连接 ID 映射，防止恢复窗内别名碰撞）至少包含：格式版本、逻辑实例 ID（**统一复用现网 `.ktx-ui/semantic-instance-id`**，锚点 `webui/server/semantic-release-snapshots.ts:25,115-141`，禁止另造第二套实例 ID）、恢复点 ID、源产品／镜像与配置身份、捕获起止时间、全部权威载体及确认代次、数据库一致副本元数据、业务资产文件摘要、撤权／凭据和账户安全检查点摘要、预算／审计边界、可重建投影、未包含项及原因、完整性摘要和完成状态。

**冻结的权威载体与写冻结参与方清单（`main @ 2a8feae9` 全量实核）：**
1. **核心安全、认证与会话权威库（第一类必纳）**：
   - `.ktx-ui/security.sqlite`（`webui/server/security/schema.ts`、`security/store.ts`、`auth/account-state.ts`，WAL + `synchronous=FULL` + `0700`/`0600`）：承载 `bootstrap_state`（引导已消费标记；缺失重建空库会默认 `'open'` 静默重开 bootstrap）、`admin_account_state`（`session_epoch` 与停用／墓碑状态）、`admin_sessions`、`role_id_tombstones`、`security_events`（append-only 安全主账本）、`pending_operations` 与 `wiki_access_*`。
   - `admins.yaml`（`webui/server/auth/admins-store.ts`，含 `REQ-0251` v0.2 `duty_policy`/`duty_grants`/`mcp_delegations`，S3 须先改造 `admins-store.ts` 保留根级字段防擦除）。
   - **密钥边界（明确分列）**：`.ktx-ui/webui-session-secret`（`webui/server/auth/session.ts:14,40-87`）**明确列为「恢复时强制不继承／强制轮换」**，严禁将其与旧 `security.sqlite` 一起恢复；`.ktx-ui/ktx-internal-token`（`admin/mcp-runtime-reload.ts:496`）与 `.ktx-ui/rejection-fingerprint.key`（`proxy/rejection-guard.ts:17`）在独立目标卷恢复时按实例独立重生成或显式声明轮换策略，避免与源实例共享内部通信密钥。
2. **访问治理与持久吊销权威**：
   - legacy `access.yaml` 或 WAL 权限库 `.lucy-access/access.sqlite`（`webui/server/access-store/wal-schema.ts`、`wal-write-service.ts`、`wal-location.ts`、`runtime/wal-role-commit-worker.ts`、`admin/access-config.ts`、`access-recovery.ts`），以及恢复门控文件 `.ktx-ui/access-recovery.json`、`.ktx-ui/access-write-recovery.json`。注：`wal-rollback-bundle.ts` 仅作 WAL→legacy 离线回退工具，非在线全量备份；恢复落盘须严格满足 `wal-location.ts:10-32` 的 `0700`/`0600`、`nlink === 1`、非 symlink 校验。
3. **数据源连接与私有凭据材料**：
   - `ktx.yaml`（`webui/server/project.ts:684-700`、`paths.ts:152`）及数据库连接私有密码目录 `.ktx/secrets/<connId>-password`、`.lucy/hive-secrets/<connId>-password`（`webui/server/fs-safe.ts:31,503-651`、`hive/connection-runtime.ts:6`）。
   - 卷外只读安全／集成私有材料引用清单（校验存在性与权限，不打日志、不进公开清单）：`LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE`、`LUCY_OIDC_CONFIG_FILE`/`LUCY_OIDC_CLIENT_SECRET_FILE`（须满足 `oidc-runtime.ts:31,70` 权限硬校验 `0400/0440/0600/0640`）、`LUCY_SMTP_PROFILE_FILE`/`LUCY_SMTP_PASSWORD_FILE`/`LUCY_SMTP_CA_FILE`。
4. **内容根业务资产、指标目录与发布代次状态机**：
   - `<contentRoot>`（默认 `config/` 或 `.`）下全部权威业务资产：`semantic-layer/**`（含 `_exposure/*.yaml`）、`wiki/**`（`wiki.ts`）、`skills/**`（`skills/writer.ts`）、`caliber-bindings/**` 及 `.caliber-binding/active-generation.json`（`proxy/caliber-binding-registry.ts`）、`semantic-tasks/**`（`proxy/context-delivery.ts`）、`metrics/**`（`metric-store.ts`，捕获前须确认无未决 `.metric-move-*.json` 跨域移动日志，否则拒绝签发完成点）、`evals/**`（`eval/cases.ts`），以及站点品牌 `webui/config/branding.yaml` 与 `branding/*`（`branding.ts`）。
   - 发布代次权威状态文件：`.ktx-ui/publish-workbench/**`（`publish-workbench-state.ts`）、`.ktx-ui/semantic-instance-id`、`.ktx-ui/semantic-asset-releases.json`、`.ktx-ui/semantic-release-snapshots/**`、`.ktx-ui/semantic-release-snapshot-leases.json`（`semantic-release-snapshots.ts`）、`.ktx-ui/semantic-execution-stale.json`（`semantic-execution-settle.ts`）、`.ktx-ui/field-exposure/{expected-ledgers,serving-generation.json,drafts/**}`（`proxy/field-exposure.ts`，为 `publish-authority.ts:144` 验证执行层激活的必要依据）、`.ktx-ui/semantic-recovery-journals/**` 与 `.ktx-ui/semantic-idempotency.json`。
5. **预算、审计、评测与操作历史库（全仓 6 个 SQLite 库闭环分类）**：
   - **必纳权威库（WAL 模式 4 个，legacy 模式以 access.yaml 代替第②库）**：① `.ktx-ui/security.sqlite`（见第 1 类）；② `.lucy-access/access.sqlite`（见第 2 类）；③ `.ktx-ui/audit.sqlite`（主写者 `webui/server/proxy/audit.ts`、`admin/audit.ts`、`ops/ops-idempotency.ts`、`notifications/outbox.ts`、`trace/evidence.ts`，含 `question_budget_state`、`question_budget_idempotency`、`revoked_tokens`、`config_change_log`、`access_log`、`ops_operations`、`notification_outbox`、`trace_events` 等）及冷产物 `.ktx-ui/audit-cold/query-artifacts/*`；④ `.ktx-ui/eval/runs.sqlite`（`webui/server/eval/db.ts`、`field-questions.ts`）与 `.ktx-ui/eval/{runs/*.json,monitor-config.json}`。注：`proxy/question-budget-lifecycle.ts` 为纯内存回调、`sqlite-metadata.ts` 为外部业务数据源只读探测器，均不属于本地权威载体。
   - **显式归类为可重建／可排除的 2 个 SQLite 库与投影**：⑤ `.ktx-ui/detail-fetch.sqlite`（短期分页续取会话，恢复时显式排除并自动建空库）；⑥ `.ktx/db.sqlite` 与 `<projectRoot>/runtime/**`（KTX 内部运行库与同级资产镜像，恢复落盘后强制执行 `sync_runtime_mirror` + KTX reload + 核验 `.ktx-ui/field-exposure/serving-generation.json` 重建并验证执行层就绪）。另显式登记为可重建投影／排除项：`compiled-manifest-store.ts` YAML→JSON 编译缓存、`.ktx-ui/{policy-snapshot,object-types,live-table-*}.json`、临时会话目录（`caliber-binding/sessions`、`source-ambiguity/journeys`）、`ops-steps.jsonl`/运行日志、以及本条独立任务账本本身。未来若落地 Live Report / Report Viewer 独立账户与 Session（当前源码无持久化实现），须作为新权威载体并升格 manifest 主版本。
   - **操作账本恢复边界**：`audit.sqlite` 中已提交的历史 `ops_operations`／`shared_operations` 记录随恢复点保留只读可追溯性，同时目标实例在恢复激活时递增 `restore_epoch`（并纳入操作 `instance_binding`），确保恢复前旧 `idempotency_key` 不会与恢复后新操作发生跨恢复点碰撞。

清单不得输出 Token、数据库口令、引导密钥或结果单元格。含安全状态的备份本体由操作者在 Git、inbox、公共上传及构建上下文之外的私有目录保存（目录 0700、文件 0600），日志只输出恢复点 ID、摘要和非敏感结果。源凭据引用与必要私有材料是否齐备须明确登记，不能以重发同名密钥代替一致性核对。

### D2 有界冻结与一致捕获

1. 开始前确认唯一写者、存储模式与恢复点涉及的全量写面（以上述 5 类权威载体及当前模式的权威 SQLite 库为闭环），先在**独立于被捕获业务状态边界之外的持久任务账本**（独立 SQLite／JSONL，位于备份排除项清单内，避免捕获日志自我突变导致摘要永不收敛）记录本次捕获意图和所有者标识，再建立**跨进程／多线程统一写冻结屏障**（覆盖 `lucy-control-plane`、split-process 下的 `lucy-mcp-proxy`、`ktx-daemon`、独立 `fork()` 子进程 `wal-role-commit-worker.ts`［Wave-2 已隔离日志路径，独立测试卷仍须核验］、后台写入/维护 `worker_threads`［`audit-rebuild-write-worker`、`trace-maintenance-worker`］与定时器［notification/discovery/retention］，并排空会阻断 WAL checkpoint 的只读 workers［`audit-trace-read`/`audit-summary`/`agent-statistics`］）；不以单进程内 Promise 链或 `.ktx-ui/semantic-publish.lock` 假装控制全量写者。
2. 冻结窗口总预算由内部任务参数给出，默认 30 秒、上限 60 秒；超时必须失败退出并释放本操作可证明持有的冻结，不留无主锁。业务读若仍可按当前已确认权限处理则继续；需要等待的写按既有可重试信封说明未受理及下一步，不伪装成功。
3. 等待相关已受理写操作到可证明边界（含 `.metric-move-*.json`、Wiki 批处理与访问治理共同提交窗口收敛），刷新必要持久状态。对当前模式的全部权威 SQLite 库统一使用 `better-sqlite3` 在线一致备份 API（`db.backup()` 或 `VACUUM INTO`），严禁直接复制热库文件而漏掉 WAL；其它文件须在同一写冻结中固定代次和摘要（补齐 `fsync`）。
4. 捕获前后复核权威／文件代次及写者状态，任一不一致、未结束写入、数据库副本或文件校验失败即终止，不生成可恢复完成标记。恢复点清单原子标记完成后释放冻结；不为了完成备份无限延长阻断。
5. 捕获中进程退出、回包丢失或任务重试时，按持久任务／恢复点 ID 查终态；未完成产物隔离，重试不覆盖原始完整备份，不能凭部分文件报成功。任务登记与执行日志不参与业务状态一致边界，不形成自我变化导致永远无法捕获。

### D3 独立卷恢复和代次核对

先验证清单、完整性、实例绑定（`.ktx-ui/semantic-instance-id`）、`schema_version` 兼容及私有材料完整性，再恢复到独立空目标卷；不覆盖运行中的源卷，不共享两份可写配置。恢复落盘时必须：① 对全部 SQLite 库清除残留 `-wal`/`-shm` 文件、采用独立文件复制（禁止硬链接以保证 `nlink === 1`）并恢复 `0700`/`0600` 属主与权限（满足 `wal-location.ts`、`security/store.ts` 与 `oidc-runtime.ts` 硬校验）；② 将 `<contentRoot>` 与 `ktx.yaml` 落盘后强制执行 `sync_runtime_mirror`、触发 KTX reload 并校验 `.ktx-ui/field-exposure/serving-generation.json` 与 `publish-authority` 一致（业务文件落盘不等于执行层已采用该代语义）。

恢复核对包括：权限权威及账户、`.ktx-ui/security.sqlite` 中的持久吊销／`bootstrap_state = 'consumed'` 状态、语义与发布代次、预算状态与审计边界、连接凭据引用及执行层就绪。缺材料或不兼容明确失败；不自动重开 bootstrap、不签发新实例身份绕过原绑定。旧备份与当前业务／安全状态不同须分别披露，不能只比较目录文件数。

### D4 安全状态新鲜度与凭据不复活

恢复点自己的摘要只能证明“这份备份未损坏”，不能证明“它包含最新撤权”。恢复准入必须另取得同一逻辑实例的**独立可信安全基线**：
- **冻结来源与保留方式**：由在线或最近一次已确认的安全权威导出的独立带摘要检查点文件（`security_baseline.json`，保存于备份归档之外的操作者私有带外目录，权限 `0700`/`0600`，写入采用 temp-write + `fsync` + rename 原子替换，缺失或不可解析一律 fail-closed 进入 `isolated`），绑定 `logical_instance_id`（`.ktx-ui/semantic-instance-id`）、单调递增的 `admins.yaml` `duty_policy.generation/digest`、活跃／停用账户与 `security.sqlite` `admin_account_state.session_epoch` 摘要、`access-store` `policy_revision`、持久吊销账本摘要及 `bootstrap_state = 'consumed'` 状态。
- **比较规则**：严格按单调 `generation`/`policy_revision` 与完整性摘要比较，不得把恢复点自带摘要循环当成独立新鲜度证据，也不以 wall clock 较大推断新旧。

| 安全判定 | 行为 |
|---|---|
| 可证明安全基线完整覆盖恢复点以后相关安全变更 | 按既有共同提交／恢复规则保留较新撤权与禁用状态，核对后才开放获授服务；不得用旧 Token 文件覆盖持久吊销 |
| 已知基线较新但缺少适用变更／材料不一致 | 隔离受影响授权范围，给出需要补齐的基线／变更；无证据部分不返回业务数据 |
| 基线缺失、来源不可信、无法比较或恢复任务中断 | 保持隔离，不激活导入的历史 MCP Token 或登录 Session，不伪称已恢复安全状态 |

**历史 WebUI Session 零复活双保险（强制）：** 无论安全基线判定如何，恢复到独立目标卷时均须在实例对外提供服务前执行两道强制隔离动作：① **严禁继承旧 `.ktx-ui/webui-session-secret`**（删除并重新生成；若通过 `LUCY_WEBUI_SESSION_SECRET` 环境变量注入，启动恢复检查必须核验已轮换为区别于源实例摘要的新密钥）；② **离线对目标卷 `.ktx-ui/security.sqlite` 执行原子 SQL 吊销全部导入的 `admin_sessions`（`SET revoked_at = <restore_ts>`）并递增所有 `admin_account_state.session_epoch`**。由此保证即使误复用环境变量，任何历史 Cookie 均 100% fail-closed 返回 `401`。

**SC-05 既有合法所有者恢复入口可达性（冻结路径）：** 独立目标实例处于全局 `isolated`（恢复隔离）状态时，所有导入的历史 MCP Token（数据面与控制面）及全部历史 WebUI Session 一律 fail-closed 拒绝，**但允许带外核验确认的当前有效本地密码 Owner 经新鲜认证登录控制面既有治理入口**（`/admin/accounts`、`/admin/tokens`、`/admin/agents`、`/admin/roles`，代码锚点：`webui/server/auth/admins-store.ts`、`webui/server/admin/tokens.ts`、`webui/server/admin/agents.ts` 及 [REQ-0251 v0.2 (S2)](lucy-20261212-ops-duty-separation-spec.md) 的 Owner 可信治理支路；严禁自动重开 `webui/server/auth/bootstrap.ts` 认领）。合法 Owner 登录后在独立目标实例完成对受影响导入凭据的持久禁用／吊销、必要的明确重新授权，再使用既有签发流程重签；新签发前先证明旧受影响凭据已拒绝，纯 MCP 用户更新凭据后原问题应成交。缺有效合法本地密码 Owner 身份时如实保持隔离，指明缺哪项身份／基线材料；不能从旧备份中的过期权限推导新的所有者资格。本条不新增密码找回、管理员认领或绕过身份核验入口。

无论使用安全基线补齐还是隔离后重签，都必须保留引导认领消费状态和已知持久吊销。已吊销 Token 不得因恢复旧卷、重发密钥、改实例 ID 或重启而复活；无证据时不将“原 Token 可用”作为恢复成功条件。仅在可独立证明边界和安全状态时转入局部隔离，逐项开放已核准的范围。范围不可分或全局证据缺失时保持全局隔离。历史 WebUI 会话在两种状态下均无效。

### D5 恢复回执与诚实终态

任务回执至少区分捕获完成、目标恢复完成、完整性通过、安全准入通过／隔离、执行层确认和业务正控结果，附恢复点 ID、可执行下一步与实际测量起止。未知或未验证不写 success；文件复制成功不代替用户可用。重复查询／重试同一任务 ID 返回既有终态或下一步，不产生第二个可写实例或自动替换线上路由。

### D6 运维、所有者与业务方的交接（2026-12-27 评估补遗，目标合同）

| 当前环节 | 谁来操作、查什么 | 失败时用户如何继续 |
|---|---|---|
| 维护前 | 运维从受控任务入口登记恢复点及唯一写者。安全负责人独立保管同一实例的最新授权检查点及可追溯变更，治理方冻结期间、原题与独立参考值 | 无可用恢复点、载体清单不全或无法证明冻结时不签发完成点，释放本任务所持冻结并告知重试条件 |
| 隔离装载 | 运维在目标开放网络业务入口前持久化隔离状态，校验实例、存储模式和清单。按模式核对 legacy 权限文件或 WAL 权威库，以及发布状态、职责、委托关系和吊销记录 | 任务中断或状态不可读时保持隔离，按原任务查进度。原卷不覆盖，禁止自动切流或形成第二个在线写者 |
| 安全准入 | 安全负责人提供独立基线，核对账号、授权版本、吊销及引导状态并落实较新的撤权。已撤凭证、旧会话在执行前与输出前均须受约束 | 全局证据未知时拒绝所有导入历史凭据。仅在范围可分且有独立证据时保留其他已证明范围。技术人员不得自行接管所有者身份 |
| 有限接管 | 经企业带外核验的当前本地密码所有者重新认证，仅进既有治理入口，先持久禁用受影响旧凭据并验拒绝，再按当前授权重签 | 无可信所有者、仅有旧备份中的名字或私有材料不全时停止，显示缺项、任务号和接手方。不得重新开放认领 |
| 执行与业务复验 | 治理方核对执行代次，原业务人员使用经确认的身份在独立目标的受控验证通道复问原题，核对独立参考值，另验已撤身份与无关合法任务 | 验证权限仅限确认范围，禁止通过放开全部历史凭证验证。未通过时保留“业务待核对”及失败环节，正常结果为空与请求失败分开 |
| 可交接 | 任务回执分列 D5 所有状态、实际耗时、责任人和下一步。运维复核唯一写者后才可交给有权切换人员 | 任务就绪不自动执行发布或改路由。重复请求查回原任务，旧操作键不得触发跨恢复点写入 |

**新鲜度与重新开放**　源实例发生撤权、职责收窄、绑定变更、账户禁用或凭据变更后，由安全权威在变更确认时更新带外检查点或可验证的连续变更记录。缺更新证明不得把旧快照和旧基线相等判作最新。基线独立保管方给出最近已确认代次与来源，实例内摘要和时间戳均不能单独作证。若有更新但只有差异摘要、无法重建当前授权，仍按 D4 隔离补证或受控重签。完成补偿只开放明确重新授权、已核验的范围，未证实部分继续隔离。任务重启时复核已持久的决定，重新开放前最后核对授权代次，期间再次撤回须使原结论失效。

**用户提示**　“目标卷已准备，业务访问仍隔离。请联系系统运维核对安全基线，凭证处理由已核验的所有者完成。” 业务客户端只收到必要状态、关联号和同入口重试条件，不披露库存、历史账户或私有路径，不承诺自动通知。

## 核心流程（伪代码）

```text
capture(instance, taskId, deadline):
  verifyUniqueWriterAndDeclaredScope(instance)
  recordCaptureIntent(taskId)
  try:
    freeze = acquireBoundedWriteFreeze(taskId, deadline)
    if not freeze.confirmed: return retryableNotCaptured(nextStep)
    settleAdmittedWritesBeforeDeadline()
    before = pinAuthoritativeGenerations()
    dbCopies = consistentDatabaseSnapshots()  # 含WAL语义
    files = copyPinnedBusinessAndSecurityFilesToPrivateStaging()
    after = readAuthoritativeGenerations()
    if before != after or not verifyCopies(dbCopies, files):
      quarantinePartial(taskId); return notCaptured(reason, nextStep)
    manifest = atomicCompleteManifest(before, dbCopies, files, declaredExclusions)
    return captured(manifest.id, manifest.digest)
  finally:
    releaseOnlyOwnedFreezeByTaskId(taskId)  # 含部分确认、申请抛错及迟到确认，不释放其他任务的冻结

restore(manifest, independentTargetVolume, trustedSecurityBaseline):
  verifyCompleteManifestIdentityIntegrityCompatibilityAndPrivateMaterials()
  requireTargetIndependentAndEmptyAndNoSecondWriter()
  persistAndEnforceIsolationBeforeServingOrRestart()
  restorePinnedStateWithoutActivatingImportedCredentials()
  invalidateAllImportedSessionsAndRotateSecret()
  verifyFilesDatabaseGenerationsBudgetAuditAndExecutionReadiness()
  freshness = compareTrustedSecurityStateWithoutCircularProof()
  if not freshness.proven and not freshness.hasIndependentlyProvenSeparableScope:
    return isolated(reason, existingOwnerRecoveryAndReissueSteps)  # 全局拒绝历史凭据
  persistQuarantineForAllUnprovenScopes()
  applyKnownNewerRevocationsBeforeAdmission(freshness.provenScopes)
  confirmExistingAuthorityAndRevocationState(freshness.provenScopes)
  return restoredPendingBusinessProof(taskReceipt, freshness.provenScopes)

proveUsable(receipt, authorizedMcpCaller, revokedCaller):
  require authorizedMcpCaller.withinVerifiedScope
  require revokedCaller.denied
  require authorizedMcpCaller.originalTaskMatchesIndependentOracle
  recheckLatestAuthorityOrKeepIsolated()
  persistMeasuredOutcomeWithoutClaimingGlobalReleaseReady()
```

## 4. 验收标准

| 编号 | 可打假的正向与负向判据 | 验证面 |
|---|---|---|
| SC-01 | 捕获并发有界写时，权威、数据库、文件与清单代次一致；冻结预算到期、写者未确认或代次变化不得产出完成备份；可用读保持、未受理写有重试指引且释放后成交 | 真实单实例局部捕获与独立文件／DB真值 |
| SC-02 | 热库存在 WAL、语义文件和权限更新时，恢复点包含完整一致状态；删文件、损坏摘要、实例错绑或缺私有材料明确拒绝，原源卷不变 | 独立目标卷与完整性负控 |
| SC-03 | 权限、语义／发布代次、预算、审计及凭据引用逐项与独立捕获记录一致；执行层未采用对应语义时不报告业务就绪 | 分项状态与独立业务 oracle |
| SC-04 | 较旧恢复点后发生 Token 吊销、账户禁用／Session失效或权限收窄，恢复时保留可信较新安全基线；原被吊销 Token、新会话与旧 Session均不得恢复旧权限 | 安全变更独立基线＋真实拒绝 |
| SC-05 | 缺安全基线／无法比较时隔离且不出业务数据；当前合法所有者通过既有恢复入口明确接管、持久禁用受影响导入凭据并重签，旧凭据拒绝，新获授纯 MCP 以原问题成交；局部隔离时独立证明的无关范围可用 | 隔离与可达补偿双臂；不能仅BLOCKED结案 |
| SC-06 | 冻结或恢复中断、回包丢失与同任务重试不会留下无主冻结、覆盖完整备份或产生两个写者；重启后未完成任务诚实显示隔离／待核对 | 局部故障／持久任务状态 |
| SC-07 | 原合法身份在安全状态可证明时以原客户端／参数完成已知问题；需重签时按SC-05补偿后成交。原越界和已吊销身份仍拒绝；真实空结果不冒充恢复失败，失败不冒充零 | Docker纯MCP＋独立真值 |
| SC-08 | 回执分列实际捕获／恢复／安全／执行／业务结果与耗时；日志、公开清单和普通报告无凭据及结果哨兵；失败缺证不写成功、HA、SLA或生产放行 | 回执／脱敏与证据范围审查 |

## 受影响画像

事实源：[user-personas.md](../governance/user-personas.md)。四类核心读者映射回既有四画像，不修改画像定义；对应验收证据与局限见测试台。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面恢复旧卷可能误放旧权限或不知何时可用；报告面未触碰 | 恢复准入可核验，合法原问题或明确重签后成交；报告路径不改 | P1·问数面 ↑／P1·报告面 ＝ | SC-04／05／07；Live Report不在范围 | — |
| P2 治理方 | 语义口径与授权状态恢复后是否同代需临时核对 | 分项回执和固定问题核对；未知安全状态必须先完成恢复核验与重签 | P2·语义口径面 ↑／P2·权限授权面 ↓ | SC-03／04／05 | 现有合法所有者恢复入口及持久禁用／明确重授／签发，SC-05必须验证可达；缺此补偿不得收口 |
| P3 运维方 | 交付运维面复制卷不证明一致可恢复；运行观察面恢复结论混杂 | 独立卷、清单和分项结果可复验；冻结／安全核验增加明确步骤 | P3·交付运维面 ↓／P3·运行观察面 ↑ | SC-01／02／06／08 | 有界冻结超时释放、独立卷不动源、同任务重查及SC-05安全补偿；SC-01／05／06验证，不能人工无期限等待 |
| P4 管理层 | 口径质量与“恢复成功”的依据不明，业务结果可读到旧权限数据 | 清楚区分恢复点时刻、安全准入和合法业务结果；不声称零损失／高可用 | P4·口径质量面 ↑／P4·业务结果面 ↑ | SC-03／04／07／08 | — |

P2／P3 的负向是安全核验和维护步骤增加，不得以安全收益抵消。SC-05合法恢复与SC-01／06有界释放是收口前置；纯MCP补偿或合法治理入口若不可达，即违反主路径可用性优先并退回，不把它记为环境前置缺失后仍收口。

## 5. 夹具与验证策略

最低充分档为 **lean**，小批量专属业务／安全状态夹具；复用已有 Docker named volume 底座，恢复目标用独立新卷，禁止清空共享卷或默认 seed target-10k。水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。最低场景包括已确认合法所有者、离职旧Token、较新撤权、真实空表和非空业务哨兵、未完成写任务、WAL与文件代次变化。

先设计约5–10分钟 Day-0（正常恢复、过期安全状态、未知状态补偿与原身份问数），再做局部中断；整版本升级／整实例系统级演练归发布取证。私有备份不进inbox，临时脱敏过程报告可以进inbox；隔离卷不得复用为服务实例。

本条覆盖运维内部任务与纯MCP消费，不新增WebUI页面；浏览器默认不适用。若后续实施改动现有登录／恢复可见面，须先修范围、交互合同并安排前台浏览器＋即时计时，不能只用API宣称页面通过。Compose会话显式项目名、一次性任务run --rm、会话结束down保卷；弃用专属恢复卷按当次清单清理。

## 交互合同豁免

- 原因：本条为内部备份／恢复状态机与独立卷核验，不改变用户可见 WebUI 表面。
- 不改变：页面、路由、导航、页头动作、表单、空态、加载态、错误态、确认面；现有合法所有者治理／签发入口只消费其合同，不在本条重做。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- **一致恢复点**：单实例在已确认写边界上捕获、由完整性清单绑定的状态集合；不称“自动灾备”或“零损失快照”。
- **安全状态新鲜度**：恢复状态与独立可信账户／授权／撤权基线的可比性；备份摘要相等不证明最新，不称“自动安全升级”。
- **恢复隔离**：未知安全状态下不开放受影响历史凭据的终态；必须附现有合法恢复入口与下一步，不称“恢复成功”。

未来UI沿用以上全称，工具ID、路径、URL及专业英文按标准添加翻译防御。本轮无DOM变更。

## 6. 落盘清单与设计冻结核对

| 检查 | 本稿处理 |
|---|---|
| 身份／阶段／配对 | 日期 slug 一致，`REQ-0174`，v0.3 已获 S3 开发授权，见头部 |
| 核心流程／闭口层级 | 已定义 D1–D5、伪代码和 SC-01–08；仅本功能局部证伪，发布组合另列 |
| 画像／主路径 | 四画像及 P2／P3 负向补偿已挂 SC；核心读者故事不新建画像 |
| 术语／交互／导航 | 新术语登记于本节；有效豁免，无导航改动 |
| 测试台／证据 | 套件已登记，原工程证据独立保留，SC-01–08 已执行，套件 PASS |
| 夹具与复用 | lean、独立目标卷、复用底座；不重灌规模数据 |
| 设计冻结项（v0.3 已闭合全部源码核验缺口） | ① 全量权威载体与 6 个 SQLite 库闭环分类（补齐 `.ktx-ui/security.sqlite`、`ktx.yaml`、密码文件、内容根、发布状态文件与 `eval/runs.sqlite`，修正 3 处错误代码锚点）；② 统一复用 `.ktx-ui/semantic-instance-id` 与多进程／worker 统一冻结屏障；③ 历史 WebUI Session 零复活双保险（禁继承/轮换密钥 + 离线吊销 `admin_sessions` 与递增 `session_epoch`）＋本地密码 Owner 新鲜登录 SC-05 恢复路径＋操作账本 `restore_epoch` 隔离；④ 恢复落盘 `0700`/`0600`/`nlink===1`、清 `-wal`/`-shm` 与 `sync_runtime_mirror` + KTX reload 闭环 |

已验收范围为独占卷的单实例，在线冻结须显式启用。职责策略及绑定关系适用时须对接 REQ-0251 现行权威，在独立卷核对 SC-01–08。既有实例未启用职责时按原权威验证，不能把缺失或损坏的新策略降格成旧模式。

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.3 | 2026-12-25 | 按二轮源码级独立审阅（`main @ 2a8feae9`）闭合 4 项 Major：① D1 补齐 `.ktx-ui/security.sqlite`、`ktx.yaml`、连接密码、内容根全量业务资产与全仓 6 个 SQLite 库闭环分类，修正 `question-budget-lifecycle.ts`/`sqlite-metadata.ts`/`compiled-manifest-store.ts` 三处错配锚点；② 统一实例 ID 复用 `.ktx-ui/semantic-instance-id` 并补齐 `audit.sqlite` 操作账本 `restore_epoch` 隔离；③ D2/D3 补齐多进程／worker 统一写冻结、只读 worker 排空、解包 `0700`/`0600`/`nlink===1`、清 `-wal`/`-shm` 与 `sync_runtime_mirror` + KTX reload；④ D4/SC-05 冻结历史 WebUI Session 零复活双保险（禁继承/轮换密钥 + 离线吊销 `admin_sessions` & 递增 `session_epoch`）与本地密码 Owner 新鲜登录可达边界；二轮独立终审裁决 READY 并维持 **S2 终稿确权**（未获 S3 开发授权） |
| v0.2 | 2026-12-25 | 补齐头部「架构对齐」字段并衔接 REQ-0251 v0.2／REQ-0262 v0.4；闭合原 §6 全部四项待决设计项；经一轮独立终审推进至 S2 |
| v0.1-draft | 2026-12-12 | P1-C设计首稿；承接REQ-0174的单实例一致备份、独立卷恢复和安全新鲜度；未实现／未执行，不启动REQ-0139 |
