# REQ-0317 UAT 防 503 洗绿与进程连续性硬门禁 S2 独立对抗终审记录

| 字段 | 记录 |
| --- | --- |
| 日期与基线 | 2026-12-25，隔离 worktree `inbox/wt-fix-uat-greenwash-gate`（分支 `fix/uat-greenwash-and-process-runid-gate`，基准 `origin/main @ c902d0d1`） |
| 审阅对象 | [Spec v1.1](../specs/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md) · [Plan v1.1](../plans/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-plan.md) · [需求正文](../backlog/entries/REQ-0317-uat-greenwash-and-process-continuity-gate.md) · [UAT 套件](../qa/uat/suites/uat-greenwash-and-continuity-gate/suite.md)（`UGCG-R0, 01–08`） · [错题记录](../lessons/2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md) · 三台账与索引 |
| 审阅方式 | 独立只读对抗性审阅代理（S2 Independent Spec Reviewer）执行三轮源码级与治理级对抗终审：逐项核验现网服务端源码、既有伴随脚本与 CI 契约测试、落盘清单 1–24 与四画像 §6.1 五问，修订方逐项闭环后复核 |
| 轮次结论 | Round 1 `BLOCKED`（4 Blocker + 4 Major + 3 Minor） → Round 2 `BLOCKED`（10 项闭合，新检出 1 项 Blocker `B2-r2`） → Round 3 全部闭合，裁决 **`READY`（S2 终稿已确权）** |
| 授权边界 | 仅完成 S2 终稿确权与设计冻结；**未获 S3 开发授权，未改产品运行代码（`webui/server/`、`webui/src/`）**；S2 提交须严格执行物理隔离（仅含 `docs/`，严禁夹带工作树内 8 个 S1 预研 `scripts/uat/` 文件）；UAT 状态保持 `NOT RUN` |

## 1. 三轮对抗性审阅发现与闭环记录

| 编号 | 轮次 / 严重度 | 问题与源码实证 | 修订与闭环验证 | 状态 |
| --- | --- | --- | --- | --- |
| `B1` | R1 / Blocker | **`GET /api/admin/ops-steps` 契约失实与 `ops-step-suite.mjs` 入口冲突**：`ops-step-journal.ts:76-88` 与 `ops-steps.ts:76-96` 将 `stdoutWriteFailed`、`stdoutDroppedCount`、`fileWritable` 直接平铺于 `data` 顶层（无 `data.writeHealth` 对象）；`ops-step-suite.mjs:14-35, 755` 仅认 `--only=07`、硬编码 `/private/tmp/lucy-p168-ops-step-uat` 且顶层直调 `playwright` 与 `main()` | Spec §1.4/§3.5、Plan Wave 2.3、`suite.md`、`cases.md` `UGCG-06` 统一改为断言顶层平铺字段（`stdoutWriteFailed === true && stdoutDroppedCount > 0`、`fileWritable` 枚举合法）；要求重构支持 `--only=07`/`--only 07`、延迟按需加载 Playwright、支持 `LUCY_DEMO_ADMIN_*` 与 `isMain` 守卫 | CLOSED |
| `B2` | R1 / Blocker | **`AAGC-04` 串行排队超时算术漏算**：`audit.ts:491-493, 4989-5028` 无单飞、`heavy-work-capacity.ts:13-17, 352` 仅 `HEAVY_MAX_RUNNING_PER_CLASS = 1` + `deadlineMs = 5000`（5.1s），叠加 1M 行历史 p50 1.3–1.7s，60s 压测窗内 4 并发同时 miss 必触 503；且凭据硬编码 `uatowner0296`、缺 `UAT_TRACE=1` 兼容 | 补齐 `LUCY_DEMO_ADMIN_*` 凭据兼容与 `UAT_TRACE=1` 分支，并引入单路预热；R2 进一步检出 `B2-r2` 后彻底闭环 | CLOSED（经 `B2-r2`） |
| `B2-r2` | R2 / Blocker | **`auditSummaryCache` 固定 30s 非滑动 TTL 导致同键续热失效**：`audit.ts:504-518` 命中缓存时不延长 `expiresAt`，对同一 `anchorMs` 每 20s 续热为 no-op，第 30s 过期瞬间 4 并发仍会惊群触发 503 | Spec v1.1（§1.3、§3.3.3、伪代码、`SC-03`、`OQ-02`）、Plan v1.1（Wave 2.1、Wave 3.3、§6）、`suite.md`、`cases.md` `UGCG-03` 全部升级为**双缓冲分钟桶 Epoch 轮换预热**：`t=0s` 单路预热 `anchor_0`，每 20s 递增 `epoch` 构造新键 `anchor_0 - epoch * 60_000` 单路串行预热全部目标窗口（`3 × 2.4s = 7.2s < 10s`，冷未命中并发严格 = 1）后原子切换 `activeAnchorMs` | CLOSED |
| `B3` | R1 / Blocker | **哨兵伴随封装与既有无凭据调用方漏纳入**：`scripts/uat/lib/soak-sentinel-companion.mjs:17-50` 未透传连续性参数，`integration-mcp-capacity-run.mjs:229-239` 无凭据调用 `--mode=gate`，升级 `exit 2` 会直接打断既有压测及 `stability-sentinel.test.mjs` 原无凭据夹具 | Spec §2/§3.2、Plan Wave 1、`cases.md` `UGCG-02` 纳入 `soak-sentinel-companion.mjs` 透传改造、`integration-mcp-capacity-run.mjs` 迁移与 `stability-sentinel.test.mjs` 夹具更新 | CLOSED |
| `B4` | R1 / Blocker | **CI 契约门禁漏列**：`scripts/gates/lucy-ci-workflow.test.mjs:403-407` 对 `run-spec-suite.sh` 做精确命令数组断言；`scripts/gates/root-test-registry.test.mjs:25-39` 强制要求 `git ls-files scripts` 下全部 `*.test.mjs` 登记在 `root-test-registry.json` | Spec §1.5/§3.6/`SC-08`、Plan Wave 2.4/§4/§5、`fixtures.md`/`cases.md` `UGCG-08` 明确要求同步更新 `root-test-registry.json`（5 个新单测）与 `lucy-ci-workflow.test.mjs`，并将 `npm run test:ci-workflow-contracts` 列为必跑验收 | CLOSED |
| `M1` | R1 / Major | **连续性库时钟公式与规则表不一致**：`Math.min(sinceMs, serverNowMs)` 会在宿主机落后时引入历史误报；`unclean_exit_detected_before_window` 未列进规则表；`allowPreexistingUnclean` 语意倒置；容器通道应优先 `e.tsMs` 并注明 5s 心跳边界 | Spec §3.1 与伪代码改为纯服务端 `before.serverNowMs` 优先锚定、统一 6 条红线规则表与 `allowPreexistingUnclean`（默认 `false`）语义、容器通道优先数字 `tsMs` 并标注 5s 心跳兜底边界 | CLOSED |
| `M2` | R1 / Major | **哨兵服务端时钟锚点、401 重登失败契约与 `roles-agent-scale-stress.mjs` 顶层副作用**：哨兵 `startedAt` 混用宿主机时钟、401 重登失败未明确落 `sample.login` 与清 cookie；`roles-agent-scale-stress.mjs:58,487-500` 无 `isMain` 守卫阻碍单测导入 | Spec §3.2.2 补齐首次 `runtime-summary` 锚定 `serverStartedAtMs` 与 401 重登失败清 cookie + 双重违规契约；Spec §3.4 / Plan Wave 2.2 明确为 `roles-agent-scale-stress.mjs` 加 `isMain` 守卫与导出 | CLOSED |
| `M3` | R1 / Major | **静态防回潮扫描范围与豁免语法未定型**：仅扫 `scripts/uat/*.mjs` 遗漏子目录及 `.py` 脚本；缺唯一机读豁免注释；Rule 1 需排除 `.filter(...)` 预筛避免误报 `req0296-0297-lean-uat.mjs:175` | Spec §3.6 扩至 `scripts/uat/**/*.{mjs,js,mts,ts,py}`（排除测试），定型唯一语法 `// anti-greenwash-allow: <rule> (<non-empty reason>)`（已治理 5 文件断言行零豁免，仅 `apiRetry` 退避 1 行可用），显式区分 `.filter(...)` 预筛 | CLOSED |
| `M4` | R1 / Major | **工作树混放 8 个 S1 预研脚本需物理提交隔离**：当前分支留有 8 个未修复的 S1 预研 `scripts/uat/` 文件，若误随 S2 提交将违反 S2≠S3 且打红 CI | Spec §1.6/`OQ-04`、Plan 授权边界/§2.3/§6 明确 S2 冻结提交仅含 `docs/`（提交前核验 `git diff --cached --name-only`），严禁夹带预研脚本 | CLOSED |
| `N1`–`N2` | R1 / Minor | 源码行号微差、错题本改前行号与套件总数标注、`P4` 子面拆写粒度 | 全部源码行号与 `origin/main @ c902d0d1` 精确对齐；错题本标注 `144 已绿 / 174 总套件`；Spec §2 `P4` 细化为 `P4·口径质量面 ↑／P4·业务结果面 ＝` | CLOSED |

## 2. 逐项审查意见表（含四画像 §6.1 五问与落盘清单）

| # | 审查项 | 结论 | 核对依据 | 意见 |
| --- | --- | --- | --- | --- |
| 1 | 落盘清单（1–24）与形态门禁 | 通过 | `lint-spec.mjs`、`lint-spec-docs.mjs`（含 `--file`、`status-vocab`、`status-funnel`、`inventory-stage`）、`uat-verdict-gate.mjs`、`check-e2e-ledger.mjs` | 全部 0 违规通过；不触及总纲管辖面，无 `arch-align` 告警 |
| 2 | 受影响画像判定（4 画像与 §6.1 五问） | 通过 | Spec §2；`SC-01`–`SC-09`；`soak-sentinel-companion.mjs`、`integration-mcp-capacity-run.mjs` | 4 画像与子面完整无漏检；P3 两子面触发最差口径与产品级复核：不触碰任何产品运行代码（含纯 MCP），不违反「主路径可用性优先」；`P3·交付运维面 ↓` 已补齐容器通道、显式降级开关及 `startSoakSentinel` 透传/调用方迁移补偿并挂 `SC-02`/`UGCG-02` |
| 3 | 闭口层级与交互合同豁免 | 通过 | Spec「闭口层级」「交互合同豁免」；Plan「浏览器验证」 | 功能合同承诺单一可打假，不混写发布取证；纯工程门禁不触及 WebUI，豁免两行与 Plan「不适用：」均合规 |
| 4 | 现网源码与容量模型一致 | 通过 | `diagnostics-incident-bundle.ts:587-710`、`causal-diagnostics.ts:343-385`、`runtime-blackbox.ts:27-92,128-193`、`audit.ts:488-518,4983-5046`、`heavy-work-capacity.ts:13-17,352`、`ops-steps.ts:76-96`、`ops-step-uat.ts:167-211`、`docker-entrypoint.sh:1293-1325,1621` | 全部 12 处源码锚点核对 PASS；`B1`、`B2-r2`、`B3`、`B4` 已彻底闭合 |
| 5 | 三台账勾连与物理提交隔离 | 通过 | `docs/backlog/README.md`、`docs/governance/e2e-ledger.md`、`docs/qa/uat/INDEX.md`、`docs/README.md`、`docs/plans/README.md` | 三台账同码一致（`S2` / `NOT RUN`）；S2 提交须严守仅含 `docs/` 红线 |

## 3. 终审判定与 S3 开工前提示

**正式裁决：`READY`（S2 终稿已确权，设计冻结，可交付开发）。**

- **S2 ≠ S3 开发授权 ≠ UAT PASS ≠ 可上线**：后续启动 Wave 1–Wave 3 代码实施前，须先获得委托人针对 `REQ-0317` 的明示 S3 开发授权。
- **S2 提交提醒**：在隔离 worktree 提交 S2 冻结时，严禁暂存工作树内既有 8 个 S1 预研 `scripts/uat/` 文件；S3 开工后按 Spec v1.1 逐项重写并同步 `root-test-registry.json` 与 `lucy-ci-workflow.test.mjs`。
