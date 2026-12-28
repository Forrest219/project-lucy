# 502/503 稳定性收口总纲（REQ-0319 / REQ-0327 / 腾讯云日测套件）

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | 502/503 稳定性收口总纲（REQ-0319 / REQ-0327 / 腾讯云日测套件） |
| 文档类型 | 规划路线图（Program Roadmap，非功能 Spec） |
| 版本 | `v1.1` |
| 状态 | S5｜按实测结果收口（2026-12-28：W4/REQ-0333 S5；W1/REQ-0319 S5（r10 7/7 + 10 分钟混部压测 PASS；M7 Docker 臂/UAT-MIP accepted gap）；W2/REQ-0327 范围裁剪 S5（工程治理不绑版本，现场重投入项取消/延后）；腾讯云两轮平滑升级+压测完成；W5 总收口） |
| 授权边界 | 2026-12-27 委托人明示：推进 REQ-0319（S3）、REQ-0327 v0.5 与腾讯云日测套件收口；本次放弃分阶段授权限制，以功能合同收口为核心；允许按主仓库规范在测试发现问题时新立必要 Spec 套件并推进落地。不包含导航 IA 变更、正式发布与客户交付放行 |
| 撰写日期 | 2026-12-27 |
| 撰写人 | KSXC 主会话（deepseek-v4.1-flash-1214） |
| 委托人 | zhangxingchen |
| 基于材料 | REQ-0319 Spec/Plan/S2 终审；REQ-0327 v0.5 Spec/Plan/终审与 `origin/dev/req0327-lead`；腾讯云日测 v0.5 runs；Codex CLI 只读评审（gpt-6.3-astra，结论 BLOCKED，5 项阻塞）；`main@b352f3be7` 源码核对 |
| 适用范围 | 统筹 REQ-0319、REQ-0327 v0.5 与腾讯云日测套件的多 Agent 收口、验证门禁与三台账登记；不替代各功能 Spec/Plan |
| 输出位置 | `docs/roadmap/lucy-20261227-502-503-stability-closure-program.md` |
| 覆盖版本 | `v0.45.0` 预览列车（main）与既有腾讯云 0.44.2 现场 |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| 关联需求 | [REQ-0319](../backlog/entries/REQ-0319-reload-zero-disruption-and-session-resilience.md) · [REQ-0327](../backlog/entries/REQ-0327-tencent-daily-deploy-continuous-qa.md) · [REQ-0314](../backlog/entries/REQ-0314-audit-sql-pagination-and-large-window-guardrails.md) · [REQ-0316](../backlog/entries/REQ-0316-runtime-stall-watchdog-and-telemetry-hygiene.md) |
| 独立评审 | Codex CLI 只读计划评审（2026-12-27，BLOCKED → 已按 B1–B5 修订）；后续 Spec/Plan 与 PR 由 Codex CLI + `tl` 复审 |
| 更新日期 | 2026-12-28 |

## 1. 目标与非目标

### 目标

1. **REQ-0319 收口至 S5**：短重载 `503 = 0`；长重载/排空返回标准 `Retry-After` 与结构化 `retryable`/`retryAfterMs`；通用准入缓冲覆盖 `POST`/`GET /mcp`；多管理员并发写入去抖合批 `<= 2` 次；重启孤儿执行态收敛；`MCP_SESSION_EXPIRED` 单次自动重建（写工具零自动重放）。
2. **REQ-0327 v0.5 收口**：`origin/dev/req0327-lead` 的 25 个提交经最新 main 同步、冲突处理与全量测试后以新集成分支合入；`UAT-SUITE-REQ0327-TENCENT-DAILY-QA` v0.5（TQ-01–24）适用项与连续 7 日证据齐备后 S5。
3. **502/503 用户可见稳定性收敛**：稳态无未知 5xx；腾讯云旧审计 `/api/admin/audit/turns` 503（`AUDIT_QUERY_BUSY` / `AUDIT_TRACE_READ_TIMEOUT`）归零；main 月窗 8 秒级 `AUDIT_TRACE_READ_TIMEOUT` 残差经受控复验并收口；计划升级期 502/503 仅限预登记受控维护拒绝并单列。
4. **交付可本地复验的候选与证据**：腾讯云现场单次升级与 7 日定时复测由专人承接；本部交付候选镜像/提交、本地 Docker `lean` 证据与现场执行清单。

### 非目标

- 不改变 WebUI 导航 IA 与页面路由。
- 不改变 `/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY` 限流合同（REQ-0317 `UGCG-04` 负控保持有效）。
- REQ-0327 不修改运行期热重载协议；不自动启用腾讯云定时任务或宣称可上线。
- 不把功能合同收口等同发布放行或客户交付。

## 2. 基线与历史首败（2026-12-27）

| 对象 | 现值 | 关键证据 |
| --- | --- | --- |
| `main` | `b352f3be7`（0.45.0 预览开线） | PR #273 合入；工作区干净 |
| REQ-0319 | 文档 S2 → 本次 S3 授权；PR #241 的 4 个 standalone 模块已入库未接线（51 单测 PASS） | `b3e5436fa` → `170f13aa9` |
| REQ-0327 | `origin/dev/req0327-lead@20799da26`，25 ahead / 192 behind main；124 文件 +21,762/-136；merge-tree 预览 8 文件冲突 | `main-8443`、`v05-offline`、`write-paths`、`first-entry` 等 runs |
| 腾讯云现场 | 多轮读数不一致：13:xx 为 `6f59e66d6` dirty；`main-8443` 记录 15:21 实际换版到 `3da0b0fcc` clean，首次恢复 ≥422.9 秒并再次出现子进程替换 | 现场基线已变化，必须只读重验；原单次授权可能已消耗 |
| 审计 503 | 旧版 `/api/admin/audit/turns` 126 次 503（94 条 3.0–3.3s、28 条 ≥8s、4 条其它）；main 月窗在资源争用下复现 8.05s `AUDIT_TRACE_READ_TIMEOUT` | `write-paths/report.md`、`p0-gates/report.md` |
| 已合入稳定修复 | REQ-0314 / REQ-0301 / REQ-0316 / REQ-0328 / REQ-0330 均 S5 合入 main | 见各自 S5 收口记录 |
| 工作树条件 | 本机无需外接硬盘；采用本地 `.worktrees/` | 2026-12-27 委托人裁定 |

**保留首败**：`manual-01`、`p0-gates`、`first-entry`、`write-paths`、`main-8443` 原结论不改写；后续窗口一律新 `runId` 并保留历史失败。

## 3. 授权与冻结矩阵

| 事项 | 授权状态 | 约束 |
| --- | --- | --- |
| REQ-0319 S3 | 2026-12-27 委托人明示授予 | 允许改运行代码；覆盖 S2 终审中“0316 合入 + G-K8S 发布后授权”的建议前置；G-K8S 仍是发布门禁 |
| REQ-0327 v0.5 | S3 已获（套件开发/CR/本地离线验收） | 合入 main 与本地 Docker 复验纳入本计划；腾讯云现场升级由专人复测 |
| 本次授权限制 | 委托人明示“本次放弃限制，以收口为核心目标” | 不再按阶段等待授权；仍须遵守主仓库三台账、导航独立确认、禁止伪绿与证据留存纪律 |
| 故障冻结（v0.5 SC-10） | 审计 503 为已知故障 | 关闭前不得自动换版/晋升；故障关闭须有责任人、修复提交、同输入回归、健康连续性证据与解除决定 |
| 正式发布 / 交付 | 未授权 | 本计划出口仅为功能合同收口 |

## 4. 跨需求合同边界

| 范围 | 归属 | 本计划处理 |
| --- | --- | --- |
| MCP `EXECUTION_RUNTIME_RELOADING` / `SERVICE_DRAINING` 503、SSE 断流、会话失效 | REQ-0319 | 改造代理准入缓冲、`Retry-After`、SSE 排空、合批重载与会话自愈 |
| `/api/admin/audit` 的 `AUDIT_QUERY_BUSY` / `AUDIT_TRACE_READ_TIMEOUT` | REQ-0314 / REQ-0301 / 新专项 | 只在 W4 处理；不并入 0319 `Retry-After` 合同，不改 0317 负控 |
| 计划换版/排空 502/503、维护写闸 `DAILY_WRITE_UNAVAILABLE` 503 | REQ-0327 | 0319 Spec 显式排除；`guardDailyMcp` 位于 0319 准入外层，需验证不吞并、不重复计数 |
| 进程非计划替换 / 主线程阻塞 | REQ-0316 / REQ-0310 / REQ-0330 / REQ-0328 | 已在 main；W3 候选复验无回退 |
| 高水位 503/504 长周期压测 | REQ-0213 / REQ-0202 / REQ-0204 | 不扩入本计划代码面；只引用已收口门禁与专项 |

## 5. 依赖图与合并顺序

```text
D0 只读重验（现场基线 / 0327 冲突 / 审计 503 探针 / 孤儿存储）
        │
        ▼
W0 治理基线（0319 Spec/Plan/UAT 更新 + 授权登记 + v0.45 范围补录 + 终审）
        │
        ├──────────────▶ W4 审计 503 专项（入池 → Spec → 24h/720h 隔离验证 → 故障关闭）
        │
        ▼
W2 REQ-0327 v0.5 集成分支同步 main、解冲突、全量测试、CR → 先合入 main
        │
        ▼
W1 REQ-0319 实现（基于 W2 后 main rebase）+ 单测 + 隔离 Docker lean UAT + MIP + CR → S5
        │
        ▼
集成复验（W2 + W1 + W4）冻结候选 SHA（本地 Docker 复验，供腾讯云专人复测）
        │
        ▼
W3 腾讯云现场由专人复测（候选交付与执行清单；本计划仅记录现场回执）
        │
        ▼
W5 总收口报告 + 三台账 S5 登记
```

- **顺序裁定**：W0 → W2 → W1 → 集成复验 → W3 → W5；**W4 在 W0 后并行启动，审计 503 故障关闭是 W3 升级前置**。
- **合并策略**：共享文件（`mcp-proxy.ts`、索引文档）同一时间只允许主控一个写者。W2 同步 main 后先合，W1 在最新 main 上 rebase 再合，避免二次冲突与旧代次策略风险。

## 6. 分阶段实施与文件归属

### W0 治理基线

- 0319 文档更新：源码锚点（`mcp-proxy.ts:15853-15883`、`:6244-6317`、`mcp-process-work.ts:41`、`semantic-execution-settle.ts:490`、`ktx-mcp-reload.ts:286`、`admin/mcp-runtime-reload.ts:746`、`index.ts:278`、`response-cleanup.ts:45`）；PR #241 已落库模块基线；真实写入口清单；与 0327/0314 边界；R-04.1 A 方案。
- R-04.1 裁定（委托人 2026-12-27）：孤儿收敛对象为 `semantic-batch-tasks` 持久化 `queued`/`running` 记录，新增 `interrupted_by_restart` 终态与运行代次标识；不新建无生产者的 `execution_records` 表。
- 同步 S3 镜像：Spec / Plan / Backlog 正文 / `docs/backlog/README.md` / `e2e-ledger.md` / `docs/qa/uat/INDEX.md` / `docs/README.md` / `docs/plans/README.md` / `docs/roadmap/README.md` / 本总纲。
- `docs/releases/v0.45.0-scope.md` 补录 REQ-0319 与 REQ-0316（同列车现场稳定性）。
- Codex CLI + `tl` 对更新后的 0319 Spec/Plan 与本总纲评审。

### W4 审计 503 专项（并行启动）

- 承载需求：[REQ-0333](../backlog/entries/REQ-0333-audit-trace-month-window-timeout.md)（2026-12-27 新建）。
- 用 `webui/server/__tests__/fixtures/req0314-turns-probe.mjs` 在隔离环境复现 main 月窗 8 秒级 `AUDIT_TRACE_READ_TIMEOUT`（冷/热、双 720h 路径、权限对照、`--inject-event-lag` 负控）。
- 若确认未被 REQ-0314/0301/0330/0328 覆盖：**先入常青需求池立新 REQ** → Spec/Plan → S2 终审 → S3 授权 → 修复/验证 → 故障关闭记录。
- 禁止修改 `/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY` 合同；保留首败与无法复现的事实。

### W2 REQ-0327 v0.5 集成分支

- 在 `feat/req0327-v05-integrate`（基底 `main@b352f3be7`）合并/重放 `origin/dev/req0327-lead`；解决 4 索引文档 + `index.ts`/`audit.ts`/`mcp-proxy.ts`/`projector.ts` 8 处冲突；保留原分支证据。
- 验证：`scripts/qa/daily` Python（193+）、Node（7+）、Worker Vitest（13+）、webui 相关 Vitest、文档与索引门禁、`lint:uat-anti-greenwash`；Codex CLI + `tl` CR。
- 边界：`dailyWriterEnabled()` 默认关闭；`DAILY_WRITE_UNAVAILABLE` 503 不纳入 0319 `Retry-After` 合同；验证 `guardDailyMcp` 与 0319 准入顺序。

### W1 REQ-0319 实现与 S5

- Phase 1：`Retry-After` 503 合同（`mcp-proxy.ts:15853-15883`）+ 通用 `ReloadAdmissionQueue`（`mcp-process-work.ts:41` 泛化覆 POST/GET）+ SSE 优雅排空与 `lucy_runtime_reload` 通知；使用 `onResponseCleanup`。
- Phase 2：`ReloadCoordinator` 接入真实写入口（`index.ts:278` `settleExecutionRuntime`、`semantic-execution-settle.ts:490`、`ktx-mcp-reload.ts:286`、`admin/mcp-runtime.ts:638` 等）；写接口返回 `reloadScheduled`/`targetGeneration`；审计含 `mergedChangeCount`、`actors[]`、`changeTypes[]`、`bufferedRequestsReleased`、`rejected503Count`；不接不触发重载的 `row_policy_update`/`agent_patch`。
- Phase 3：孤儿收敛（A 口径）；`MCP_SESSION_EXPIRED`（`mcp-proxy.ts:6244-6317` 及上游会话失效路径）+ `executeWithSingleSessionReinit` 单次自动重建；写工具零自动重放。
- 专项测试：队列满、客户端断连清理、重载失败、旧代次策略失效、SSE 通知送达、纯 MCP 合法访问、写工具零重放、12 次并发写合批 `<= 2`、二次重启不覆写终态。
- UAT：`scripts/uat` 新驱动接入 `process-continuity-gate.mjs` / `stability-sentinel --mode=gate` / `lint:uat-anti-greenwash`；隔离 Docker `lean` 2C/4Gi 跑 `UAT-0319-R0` + `UAT-0319-01`–`05`；`MIP linked`；证据落该套件 `runs/`。

### W3 腾讯云现场（专人复测）

- 本部交付：可信候选 SHA、镜像/构建清单、本地 Docker 复验证据、现场执行清单、失败分类判据。
- 腾讯云执行人需先只读重验现场基线（可能已为 `3da0b0fcc` clean）与授权余量；完成 v0.5 现场资格（独立加密恢复介质/scratch、异机恢复、四路写保护、签名提供方/观察器、同规模冷启动、逐秒联采、动态放弃线 `min(180, 300−R−M)`）；按 v0.5 授权矩阵执行单次升级与后续 7 日验收。
- 本部不直接操作腾讯云现场；缺失资格一律 BLOCKED。

### W5 总收口

- 指标对照：2h 现场 71 次重载 503 → 短重载 0；腾讯云 126 次审计 503 → 稳态 0；计划外替换 0；计划升级 502/503 仅预登记维护拒绝。
- 证据脱敏归档、SHA-256 校验、三台账与镜像同步、Program 收口记录（非发布授权）。

## 7. 现场资格与回退（腾讯云执行清单）

- 现场资格：单实例唯一性；镜像/提交干净可验证；独立加密预备份与异机恢复演练；写保护四路覆盖；签名提供方与观察器；同规模冷启动；网关与直连逐秒联采；前台浏览器与 API 分列计时；动态放弃线 `min(180, 300−R−M)`；最晚 02:55 开始。
- 回退边界：写保护未解除且数据安全可证明时仅允许一次原地旧镜像回退；开闸后禁止旧快照覆盖新写；任何回退记 RED。
- 纠正换版：绑定故障、实例、runId、attempt、最终 SHA、镜像摘要与隔离修复证明；候选漂移即失效；不得由定时或普通复测隐式消费。

## 8. 验收矩阵与判绿规则

| 门禁 | 验收内容 |
| --- | --- |
| `G0` | 0319 Spec/Plan/UAT 与总纲更新；`lint:spec-docs`（涉及文件）/`lint:e2e-ledger`/`lint:inventory-stage` 通过；Codex CLI + `tl` 评审 READY |
| `G1` | 0319 单测（原 4 文件 51 项 + 新增专项）与 `webui` `typecheck` 通过 |
| `G2` | `UAT-0319-R0/01–05` 隔离 Docker `lean` PASS；`process-continuity-gate`；`stability-sentinel --mode=gate`；`lint:uat-anti-greenwash` 零新增；`MIP linked`；CR PASS |
| `G3` | 0327 同步后测试与文档门禁 PASS；冲突清零；CI 通过；CR PASS；合入 main |
| `G4` | 本地 Docker 候选复验：短重载 503=0、稳态审计 503=0、无计划外替换、MIP 无回退；现场升级由专人执行并回传窗口证据 |
| `G5` | 24 项 TQ 适用证据 + 真实 CHANGE + SAME/REVERIFY + 同合同连续 7 自然日 GREEN + 无漏跑；首败保留；三台账登记 S5 |

- 判绿规则：受控维护拒绝与稳态异常分列；未知 502/503、非计划重启、错误授权、稳态超时不得被重试或探针绿掩盖；任何 503/502 归因须带业务错误码、进程代次与时间窗；纯缺证 BLOCKED，已证实失败 RED。
- 独立复核：作者不得兼任 UAT 运行者；UAT 结论由 Codex CLI 或 `tl` 复核。

## 9. 证据、台账与 S5 条件

- 每个证据目录保留 `report.md`、`summary.json`、原始采样/探针、SHA-256 清单；脱敏后方可入库。
- REQ-0319 S5：`SC-01`–`SC-07` 全有本机自动化 + 隔离 Docker `lean` runs + `MIP linked` + CR；同步 `docs/qa/uat/INDEX.md`、`e2e-ledger.md`、`docs/backlog/README.md`、Spec/Plan 状态与收口记录。
- REQ-0327 S5：v0.5 全量 24 项适用证据 + 7 日连续 GREEN；不把本地离线子集当整套通过；现场执行人回执齐备后登记。
- 新 REQ（审计 503 残差）：入池 → Spec/Plan → S2/S3 → UAT → S5，不与 REQ-0319/0317 合同混合。
- 证据留存沿用主仓库与错题本规则；不打包凭据、不上传原始敏感包。

## 10. 多 Agent 分工与写入纪律

| 角色 | 模型 | 职责 | 写入权 |
| --- | --- | --- | --- |
| 主控 | `deepseek-v4.1-flash-1214` | Spec/计划、编码、集成、合并、共享文档与索引 | 唯一写者 |
| `sa` | `glm-5.3-flash`（只读） | 代码锚点/接线图、冲突面、探针分析、现场缺口清单 | 无 |
| `qa` | `deepseek-v4.1-flash-1214` | 单测、构建、Docker lean UAT、日志解析、证据整理 | 仅测试与 run 目录 |
| `tl` / Codex CLI | `glm-5.4` / `gpt-6.3-astra` | Spec/Plan 评审、PR CR、UAT 判定复核 | 只读，评审记录由主控落盘 |

- 每个写入流独立 worktree/branch；禁止并发写同一文件；共享 `mcp-proxy.ts` 与索引文档由主控串行合并。
- 交接协议：候选 SHA + 分支/worktree + 改动文件 + 验证命令与结果 + 证据路径；独立复核人不得兼任运行者。
- 子代理默认模型固定 `glm-5.3-flash`；`glm-5.2` 仅在委托人确认后作为 `tl` 降级替补。

## 11. 风险与待裁定事项

| 风险 | 缓解 |
| --- | --- |
| 腾讯云基线漂移与授权余量不明 | 每次窗口前只读重验；保留原始首败；普通升级与纠正换版分轨 |
| 0327 分支体量大（124 文件 / 21.7k 行）且落后 192 提交 | 新集成分支逐项解冲突；保留原证据；0319 后 rebase 并重跑全门禁 |
| 孤儿方案 A 改变 `semantic-batch-tasks` 状态机 | Spec v1.1 重新确权；补持久化、旧代次识别、终态兼容与重复启动测试 |
| main 月窗审计 8s 超时难以复现 | 隔离双 720h 冷热与权限对照；无法复现如实记录，不宣称修复 |
| 腾讯云现场恢复介质/写保护/签名/冷启动缺失 | 由专人复测前签收；缺一项 BLOCKED，不倒逼产品修复 |
| 导航 IA 或发布越权 | 导航变更须独立确认；本计划出口仅功能合同收口 |

待裁定事项均已由委托人于 2026-12-27 明确：本地 `.worktrees/` 不强制外接盘；孤儿选 A；W0→W2→W1→集成→W3（腾讯云专人复测）；放弃分阶段限制以收口为核心；补录 `v0.45.0-scope`；允许按测试发现与仓库规范新立 Spec 套件。

## 12. 执行进展（2026-12-28）

| 工作项 | 当前状态 | 证据 |
| --- | --- | --- |
| W0 治理基线 | 完成；0319 Spec/Plan/UAT、总纲与 v0.45 范围已登记 | `docs/roadmap/…`、`docs/releases/v0.45.0-scope.md` |
| W4 / REQ-0333 审计月窗 | **S5 已收口**：`INDEXED BY idx_al_ts_duration` 修复规划器回表退化；本地 2C/4Gi r10 5/5（scale 720h 四臂、真实 499 取消臂、负控、同进程栈 200k 行 720h 冷 928ms/暖 198ms + 97 采样 sentinel PASS）；腾讯云真实 4.5GB 库 720h 冷 3258ms/暖 1092ms、10/10 与并发 2 路均 200 | [收口记录](../reviews/2026-12-28-req0333-uat-progress-record.md)、[本地 r10](../qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r10/report.md)、[腾讯云第 1 轮](../qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-tencent-r1/report.md) |
| W1 / REQ-0319 重载无损 | **S5 已收口（PASS WITH FINDINGS）**：2C/4Gi r10 7/7 + 10 分钟混部压测（17,000 请求全 200、23 次合批重载、sentinel PASS）+ 真实场景验证；M4/M5/M6/m1/m2 闭合；M7 Docker 臂与 UAT-MIP 为 accepted gap（按实测结果降投入） | [收口记录](../reviews/2026-12-28-req0319-s5-closure-record.md)、[r10](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-28-local-docker-r10/report.md)、[soak-10m](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-28-local-docker-soak-10m/report.md) |
| W2 / REQ-0327 v0.5 | **S5 范围裁剪收口（PASS WITH GAP）**：集成分支已同步 main（PR #276）；v0.5 离线集成 + 本地演练 + 腾讯云两轮平滑升级/压测实测；控制器 CHANGE、SAME/REVERIFY、7 日 GREEN 等现场项按委托人批准取消/延后；工程治理不绑版本 | [收口记录](../reviews/2026-12-28-req0327-s5-closure-record.md)、[TL 裁定](../reviews/2026-12-28-tl-assessment-req0319-req0327-necessity.md) |
| W3 腾讯云实测 | 2026-12-28 委托人授权直接用分支镜像做实战复测（覆盖原“仅专人复测”口径）：第 1 轮平滑升级 `0.44.2 → 0.45.0 / 1e9e29b6`（amd64 同源镜像），保留回退标签；`verify_reuse.py --query` PASS；保留 3 轮上限，第 1 轮后 720h 503 已消除 | [腾讯云第 1 轮](../qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-tencent-r1/report.md) |
| W5 总收口 | 未完成（待 0319 第二梯队/MIP 与 0327 现场 TQ 证据） | — |

> 边界声明（2026-12-28 委托人确认）：腾讯云主机为**纯测试机**（无客户数据、无生产流量），所有现场资格与升级按测试机口径执行，不作为生产合规或客户交付门禁；REQ-0327 按 TL 评估裁剪（详见 [TL 必要性裁定](../reviews/2026-12-28-tl-assessment-req0319-req0327-necessity.md)）。
