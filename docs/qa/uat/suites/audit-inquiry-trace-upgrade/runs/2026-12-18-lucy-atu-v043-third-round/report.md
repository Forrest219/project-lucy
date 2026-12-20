# ATU-v043 第三轮隔离栈执行报告（2026-12-18）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-18 |
| 结果槽 | `ATU-v043` |
| 规格 / 套件 | [Spec](../../../../../../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md) · [Suite](../../suite.md) v1.3.2 |
| 判定 | **BLOCKED**（0.43 必做 15 项＝ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E 全部 BLOCKED；ATU-10 已移出本版，不计入亦不执行） |
| runId | `atu-v043-20261218-f55b9b68-r3` |
| 候选镜像 | `project-lucy:uat-candidate-arm64-0.43.0-20261218-f55b9b68` · digest `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42` · commit `f55b9b68d73bdbdc9fa166d2360e2c946cb6f05e`（v0.43.0／KTX 0.16.0） |
| 改前 Base | `project-lucy:uat-baseline-atu-arm64-0.42.3-20261218-cdca3651` · `sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3` · commit `cdca3651794ff2c2c7f34adbfc78cc33eed8def6`（改前 Base 在隔离卷写入 3 条 legacy 问询／7 条调用并冻结 Base 首屏与两份 CSV；本冻结链不重启 Base 栈） |
| 隔离 compose 项目 | `lucy-atu-v043-iso-20261218`（WebUI 56120／MCP proxy 58120／MySQL 54120；`2C/4Gi`，compose override ＋ customer-stability 叠加；override sha256 `c31ba20501489876f21a383cdf61ac844bb6787d2d7b593234f6b9153076ecee`） |
| 隔离卷 | `lucy-atu-v043-iso-20261218_lucy-demo-data`（scale 档克隆；结束后保留）；MySQL 数据位于 demo-db 匿名卷（本次 up 实例为 `e12f1d79a4e6…`），`uat_scale_mysql` 在其上重新播种 |
| 真实浏览器 | 前台 Chrome `159.0.8154.107`，headed 1920×1080；4 个粗步骤 `overallPass=true`（非用例级证据，见 G6） |
| 依据 | [Q1–Q6 裁决记录](../../../../../../reviews/2026-12-18-req0218-req0220-closure-decisions.md) · [Q5 镜像冻结记录](../../../../../../reviews/2026-12-18-req0218-req0220-image-freeze.md) |

## 本轮落地（host-side UAT 夹具与镜像文档，未改产品运行代码与冻结镜像）

- `scripts/uat/atu-fixtures.mjs`：真实写库分支先调用 `cleanupSeededRows(db)` 再播种，receipt 增加 `removedBefore`；`atu-seed.mjs` 清理顺序将 `evidence_events` 置于 `trace_events` 之前，修复重复播种时的外键清理失败。
- `scripts/uat/atu-expected-scenarios.mjs`：新增 `collectNullPaths` 与 `NESTED_NULL_REASONS`，为嵌套 null 字段自动写入 `nullReasons`（suite 第 123 行要求「不适用字段明确 null 并写原因，不能整行省略」）。
- 镜像文档（spec／plan／suite／INDEX／backlog／`v0.43.0-scope`／e2e-ledger／handoff／README）同批登记第三轮状态与 scale 数值；文档口径变更会改变 spec／plan／suite 的冻结哈希，因此**先完成全部镜像文档修订，再重建最终冻结链**（见下）。
- 未改产品运行代码、未重打镜像；`atu-suite-runner.mjs` 的 v1.3.2 15 项同步沿用前轮落地。

## 最终冻结链与哈希

| 产物 | sha256 |
|---|---|
| `prepare-manifest.json` | `6e478145aed958d739946104c788fbcbb7b59be6ca7e36cf3b96a9b527a1adba` |
| `oracle/resolved-manifest.json` | `14be635e4037f5e7264864405484f8cd6cd1f51b74b55fe39ce5a832107525c7` |
| `expected.json`（＝ `fixture-output/expected.snapshot.json`） | `6f15727e5d73b041102cccb577eff9066a0482597d6707337a77caf5d4c0e66d` |
| `fixture/scenario-plan.prewritten.json` | `566d0f33ff932de01280eed6616828568425ed1ea1e4e72f6817d2359c095ac3` |
| `fixture-output/object-bindings.json` | `97155070055220eeec2c40482309a258253fe8542fcc1062423c6dfcc73aa878` |

- `expected.json`：117 场景＝113 个 0.43 必做场景＋4 个非出口 PERF 调试场景（`caseIds:[]`、`exitScope:"non_043_debug"`、`deferredCaseRef:"ATU-10"`）；`caseIds` 恰为 15 必做项；`deferredCases:["ATU-10"]`；官方 `validateExpectedManifest` 通过；所有 null 字段（含嵌套）均带 `nullReasons`；组直方图 15／6／24／9／6／7／25／9／4／5／7。
- `resolved-manifest.json`：`prepareManifestSha256` 等于上表 prepare；官方 `validateResolvedManifest` 通过；`preparedArtifacts` 全部存在且哈希一致。
- 独立审计（`audit/audit-script.mjs` → `audit/expected-resolved-audit.json`／`.md`）：**46/46 AUDIT_PASS**（`auditedAt 2026-12-18T11:45:04.316Z`）。审计覆盖 expected 校验、哈希闭环、117 场景结构与 nullReasons、caseIds／deferred 合同、baseline CSV／指纹、五个身份指纹与行为证据、contract 三方哈希（spec／plan／suite 与工作树一致）、preparedArtifacts、outputSlots、对象绑定 117 项、隔离库原始行对账（60 turns／101 access_log／9 spans／9 trace_events／6 maintenance；逐组计数；expectedCounts 数值字段逐场景与库行相等）、verify 行 8 行仍在。**AUDIT_PASS 仅表示 expected 与 resolved 结构合法、哈希自洽且有库行支撑，不是 UAT PASS。**

## 环境与 scale 档实测

- 最终活栈容器：`lucy-atu-v043-iso-20261218-lucy-1` ＝ `bad62fb86ef891a34232f5ecb9da73aced0ec92daceb141485e49fd49a7235e3`，`demo-db-1` ＝ `57fd0809576861408ee3fb465a2e5974aaf06c039cb6d607ae51fb2e4375aea0`；镜像 digest ＝ 候选冻结 digest；HostConfig Memory `4294967296`（4Gi）、NanoCpus `2000000000`（2C）；`/api/health` 与 `/api/readyz` 均 200（readyz：`lucyVersion=0.43.0`、`gitSha=f55b9b68…`、`ktxRuntime.ready=true`）；`/mcp` 未鉴权探测 HTTP 401（未绕过鉴权）。
- 本轮为「文档契约修订后重建冻结链」在**同一 compose 项目、同一 override、同一端口、同一冻结镜像**上重修 `up -d --no-build`；named 卷保留、MySQL 匿名卷换新；身份 5 类重新注入并复验（`permissionFingerprint` 与上一实例完全一致：auditReader `sha256:ed55aaf5…`、noAuditReader `sha256:6ae1fa94…`、interactiveMcp `sha256:645e428f…`、integrationMcp `sha256:0a3e9640…`、probeMcp `sha256:7866ac91…`；`capturedAt 2026-12-18T11:42:47.573Z`，8 条 `atu-r3-verify-*` 行；auditReader login 200／audit turns 200／`traceRead=true`；noAuditReader MCP 200／审计 API 401 `AUTH_REQUIRED`；三类 MCP 观察类别 interactive／integration／probe，probe `eval_mark=1`）。
- MySQL scale 夹具在当前实例重新播种：`bash scripts/uat/seed-large-schema-fixtures.sh mysql` exit 0（`uat_scale_mysql` 0 → 1201 表，含 `w_1000`；见 `environment/scale-seed.txt`）。
- `node scripts/uat/check-uat-scale-baseline.mjs` **exit 0**（`environment/scale-check.txt`／`scale-check.exit.txt`）：MySQL 夹具表 1201 PASS、`w_1000` 1000 列 PASS、业务种子 1000／60／4 PASS、正式角色 224 PASS、配置 Agent 568 PASS、足凭据 Agent 563 PASS、凭据总量 1694 PASS、Wiki 501 PASS、Skill 128 PASS、审计调用行全历史 1,010,742 PASS、30 天 195,093 WARN、30 天活跃 Agent 507 PASS；2 项 Hive 检查 SKIPPED（`lucy-uat-hive-hs2` 未运行）。**未抬 target-10k**。
- 隔离卷 7 天 `inferred_turns` ＝ **18,394**（≥10,000，`threshold:10000`、`targetRaised:false`，`capturedAt 2026-12-18T11:43:28.158Z`，窗口起点 `2026-12-11T11:43:28.158Z`）；全量 `inferred_turns` ＝ 165,444（`environment/inferred-turns-7d.json`）。
- 浏览器证据（`browser/atu-v043-browser-evidence.json`，`runAt 2026-12-18T09:41:29.477Z`，为同一 runId／同一冻结镜像与 compose 项目前序实例上采集并由冻结链复用，未在最终重起实例重新抓取）：`initialLoad` pass（首屏加载，导航链接 29）、`turnsAllList` pass（行数 2）、`turnDrawerAndNoTableFlicker` pass（`drawerHasTraceContent=true`）、`callsTab` pass（行数 3），`overallPass=true`；console／page 错误与失败请求均为空。仍只覆盖 4 个粗步骤，**不是用例级证据**（G6）。

## 官方流水线执行记录

| 步骤 | 命令 | 退出码 | 结果 |
|---|---|---|---|
| prepare 校验 | `node scripts/uat/atu-fixtures.mjs check --phase prepare --manifest <run>/prepare-manifest.json --out <run>/prepare-check` | 0 | `verdict=READY`、`prepareManifestSha256=6e478145…`、errors=[] |
| seed | `docker exec … atu-fixtures.mjs seed --manifest /tmp/atu-r3/prepare-manifest.json --expected /tmp/atu-r3/expected.json --out /tmp/atu-r3/fixture-output` | 0 | `removedBefore=0`、`seeded=185`（60 turns／101 access_log／9 spans／9 trace_events／6 maintenance）；`real-seed-receipt` `live=0`、`blocked=45`（G4） |
| oracle | `node scripts/uat/atu-fixtures.mjs oracle --manifest <run>/prepare-manifest.json --expected <run>/expected.json --out <run>/oracle` | 0 | resolved manifest sha `14be635e…`；`prepareManifestSha256=6e478145…` |
| preflight（resolved） | `node scripts/uat/atu-fixtures.mjs check --phase resolved --manifest <run>/oracle/resolved-manifest.json --expected <run>/expected.json --out <run>/preflight` | 0 | `verdict=READY`、errors=[]；probes：`webuiHealth` 200、`mcpProbe` reachable 401 |
| 独立审计 | `node <run>/audit/audit-script.mjs <run>` | 0 | `AUDIT_PASS` 46/46（`auditedAt 11:45:04.316Z`） |
| 15 项严格 runner | `node scripts/uat/atu-suite-runner.mjs --profile v043 --manifest <run>/oracle/resolved-manifest.json --expected <run>/expected.json --case all --strict --out <run>/runner` | **2** | `verdict=BLOCKED`；15 案例全 BLOCKED、E1–E20 全 BLOCKED；`deferredCases=["ATU-10"]`；绑定 resolved `14be635e…` |
| 官方 cleanup CLI | `node scripts/uat/atu-fixtures.mjs cleanup --manifest <run>/oracle/resolved-manifest.json --expected <run>/expected.json --out <run>/cleanup` | 0 | 仅写回执 `status=CLEANED`（不删行、不 down；G11） |
| 实际清理 | 容器内 `actual-cleanup.mjs`（调 `cleanupSeededRows`） | 0 | 移除 185 行：`60／101／9／9／6 → 0／0／0／0／0`（`cleanup/actual-cleanup-result.json`） |

## 逐案结果（0.43 必做 15 项全部 BLOCKED）

| Case | 状态 | 阻塞依据（详见 `case-evidence.json`） |
|---|---|---|
| ATU-R0 | BLOCKED | 无用例级 R0 证据包把候选 digest、Chrome 版本、视口、readyz 与 `traceSchema=1` 就绪串成一个 R0 工件（health／readyz 200、MCP 401、粗步骤浏览器与身份验证存在） |
| ATU-01 | BLOCKED | SRC 10 turns／43 access_log 已播种，但前台 Chrome 默认 interactive 筛选、类别切换合计、混合问询／调用分类、来源类型筛选与新开页筛选一致性未执行；G1／G2／G3／G7 |
| ATU-02 | BLOCKED | 水位竞态夹具（Wm-A／B／G／J／K／L／N）与读 token API 探针未执行；25 个 READ 场景无客户端计时、token 失效或独立库动作证据 |
| ATU-03 | BLOCKED | SH 24 turns／32 access_log 已播种但交付终态缺失（G2），Wm-C／D／E／H／I／M 竞态未执行，结果形态筛选与集合无浏览器抓取 |
| ATU-04 | BLOCKED | FU 6 turns 已播种（全文／抑制／过期前驱夹具），但问题文本保真、抑制标签、前驱跳转／快照与过期文案的前台 Chrome 断言未执行 |
| ATU-05 | BLOCKED | STEP 9 turns／9 access／9 spans／9 trace_events 已播种，但 Dto 契约工件待实现（套件夹具表），步骤展开、SQL 复制、三字段 vs 输出摘要、sentinel 泄漏检查与 D7 提示未做浏览器抓取 |
| ATU-06 | BLOCKED | calls 页行展开到问询抽屉的跨链未在前台 Chrome 执行 |
| ATU-07 | BLOCKED | 6 个 GAP maintenance 行已存在（CURRENT／HISTORICAL／METADATA／PENDING／NOEVICTION／EVICTION），但 health／historical／pending／eviction／recovered 文案与 15 分钟消失未做浏览器验证 |
| ATU-08 | BLOCKED | EXP 7 turns／12 access_log 已播种且 Base CSV 哈希已冻结（turns `5fb25361…`／calls `5d4ae1e9…`），但导出 UI／浏览器流（N+1 提示、N 边界、迟到行、cursor、文件名模式）未执行 |
| ATU-09 | BLOCKED | legacy 夹具行已播种（SRC-LEGACY-01：turns=1 calls=0 已核）且 Base legacy 行改前存在，但「改造前记录」占位／未分类渲染与孤儿问询缺席的 SQL／浏览器确认未执行 |
| ATU-11 | BLOCKED | 8 条身份验证 access_log 行存在（`atu-r3-verify-*`），但并发 list／filter／drawer／export 与纯 MCP 查询并行、以及网络面板零写未执行 |
| ATU-12 | BLOCKED | Chrome 整页翻译与 SQL／参数／表／列／工具／inquiryId／correlation／chain ID 保真断言未执行（无 Tr 证据） |
| ATU-13 | BLOCKED | DEEPLINK 4 turns／5 access_log 已播种（KEY／NO／EVENT／CONFLICT／MISSING），但 `lucy_`／`lucy_rec_`／`inf_`／eventId／conflict tab／缺记录文案的深链接浏览器流未执行 |
| ATU-D | BLOCKED | Dto 契约工件（共享类型／schema、mapper、夹具、token 边界、四值 `evidence_tasks.status`、旧客户端兼容）待实现；Wm 竞态／历史／下限／预算 oracle 未跑；ATU-10 已列 deferred／excluded |
| ATU-E | BLOCKED | 元素清单 E1–E20 无任何用例级前台浏览器证据（仅 4 粗步骤探针），ATU-E 汇总为 BLOCKED |

## 夹具缺口披露（G1–G11，如实保留，不得据此伪造 PASS）

| 编号 | 缺口 | 证据 |
|---|---|---|
| G1 | seed 未写入 `call_access_class` | `atu-atu-%` 的 101 条 `access_log` 行 `call_access_class` 全为 NULL（seed 写入了非迁移列名 `access_class`） |
| G2 | 交付／账本终态事实缺失 | 101 条 seeded `access_log` 的 `delivery_status`／`primary_status`／`transport_status`／`execution_status`／`usability_status`／`authorization_status` 全 NULL；SH-07/08/09 与 STEP 交付终态场景缺 REQ-0219 事实 |
| G3 | object-bindings 全 `planned` | 117 项绑定状态均为 `planned`，无行级对象引用，runner 无法从绑定解析每对象 id |
| G4 | `real-seed-receipt` 标 45 个 live 场景 blocked、`live=0` | `probeLiveStack` 未鉴权探测 MCP（401）判 `mcp=false`，READ／TOKEN／MISC／PERF 标记被列入 blocked |
| G5 | 故障注入端点未启用 | compose override 未设 `LUCY_AUDIT_TEST_FAULTS=1`，FAULT-* 场景无法取得 503／500 合成证据 |
| G6 | 浏览器证据仅 4 个粗步骤 | `browser/atu-v043-browser-evidence.json` 为 page-load／list／drawer／calls-tab 粗探针（`overallPass=true`），无用例／元素级断言 |
| G7 | 用例级驱动（Wm／Dto／Tr／Browser）未实现 | 无 `fixture-evidence/<scenario>.json` 或 `runner/case-results/<case>.json`；ATU-D 的 Dto 工件待实现 |
| G8 | Base legacy 行在新 schema 下 `call_access_class` 默认 `interactive` | `request_id LIKE 'atu-base-%'` 的 5 行落在已迁移卷内，不是未分类 NULL 的物理证据 |
| G9 | seed receipt 记录容器内路径 | `fixture-output/seed-receipt.json` 的 `seedPlanPath`／`objectBindingsPath` 指向容器内 `/tmp/atu-r3/fixture-output/…`；host 回传件哈希一致 |
| G10 | seed 产出的 `scenario-plan.json` 与预写 plan 字节不同 | seed 会重写运行时字段；冻结契约为 `fixture/scenario-plan.prewritten.json`（`566d0f33…`），产出件仅为播种副产物 |
| G11 | 官方 cleanup CLI 仅写回执，不实际删行／不 down | `atu-fixtures.mjs cleanup` 分支未调用清理逻辑；实际清理由 host 侧容器脚本完成（`cleanup/actual-cleanup-result.json`） |

## 诚实边界

- **本报告不含任何 PASS**：15 项必做全部 BLOCKED，按 v1.3.2 口径整套不得判 PASS／PASS WITH GAP；`AUDIT_PASS` 46/46 只表示 expected 与 resolved 校验通过，**≠ UAT PASS**。
- **未用替代物冒充**：未以 CR、单测、接口探针、粗步骤浏览器或 12-17 非验收参考跑次代填用例证据；未伪造 expected／resolved／case-evidence；未把 Base 默认值或 bridge 行当作未分类证据。
- **文档契约闭环**：因状态文档更新改变 spec／plan／suite 冻结哈希，本轮重建了最终冻结链（环境重采、身份重验、scale 重播重测、prepare／resolved／seed／审计／runner／清理全量重跑）；报告与 README 不参与哈希冻结，在链完成后写入。
- **敏感信息**：管理员口令、引导 token、身份 token 仅存 `/private/tmp/lucy-uat-20261218/`（目录 0700／文件 0600），未进入本目录、manifest 或任何可跟踪文件；manifest 不含 `password／secret／token／key` 字段名。
- **待补**：用例级驱动（Wm／Dto／Tr／Browser 与 live capture）实现后须在干净冻结链上严格重跑；在补齐前不得将本轮记录当作验收通过。

## 清理回执

- 官方 cleanup CLI exit 0，仅写回执 `cleanup/cleanup-receipt.json`（`status=CLEANED`、`preserveNamedVolumes=true`、`cleanedAt 2026-12-18T11:45:15.225Z`）；G11 已披露。
- 实际清理（`cleanup/actual-cleanup-result.json`）：`removed=185`，`before` 60 turns／101 access_log／9 spans／9 trace_events／6 maintenance → `after` 全 0。
- 临时管理员删除（`cleanup/remove-r3-admin.json`）：`DELETE /api/admin/admins/atu_r3_audit_reader` 200 `{ok:true,data:{deleted:"atu_r3_audit_reader"}}`。
- `access.yaml` 从 `.bak-atu-r3-identities` 还原并 `chown 10001:10001`（`cleanup/access-restore.txt`）。
- `docker compose … down`（**未加 `-v`**）exit 0（`cleanup/compose-down.txt`）；容器已移除；卷 `lucy-atu-v043-iso-20261218_lucy-demo-data` 保留（`cleanup/volumes-retained.txt`）；既有 `lucy-w1a-scale_lucy-demo-data` 未修改。
- 保留卷内残留合成行：改前 Base legacy 行（`atu-base-*`，3 问询／7 调用，G8）与身份验证行（`atu-r3-verify-*` 8 行）保留以维持改前对照与身份行为证据；所有 `atu-atu-*` 播种行已清空。MySQL `uat_scale_mysql` 位于 demo-db 匿名卷，随容器移除不再保留，需要时按 `seed-large-schema-fixtures.sh mysql` 重播。

## 证据索引

- `report.md` · `README.md` · `expected.json` · `fixture/scenario-plan.prewritten.json` · `fixture-output/`（6 文件）
- `prepare-manifest.json` · `prepare-check/check-prepare.json` · `oracle/oracle-report.json` · `oracle/resolved-manifest.json` · `preflight/preflight.json`
- `audit/audit-script.mjs` · `audit/expected-resolved-audit.json` · `audit/expected-resolved-audit.md`
- `case-evidence.json` · `runner/result.json` · `runner/report.md` · `runner/case-results/` · `runner/evidence-index.json`
- `environment/`：`docker-inspect-atu.json` · `docker-ps.txt` · `health-atu.json` · `readyz-atu.json` · `identities-verification.json` · `isolated-volumes.txt` · `scale-seed.txt` · `scale-check.txt` · `scale-check.exit.txt` · `inferred-turns-7d.json` · `captured-at.txt`
- `browser/atu-v043-browser-evidence.json`（及截图）· `baseline/`（Base 首屏、CSV 与哈希、legacy 写入快照）· `cleanup/` · `logs/`
