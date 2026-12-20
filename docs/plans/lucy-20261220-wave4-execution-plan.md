# Wave 4 执行计划（P0 S2 裁定落地 + 统一校验信封 PR + 交接）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 日期 | 2026-12-20（Asia/Shanghai） |
| 来源分支 | `docs/wave4-s2-decisions-and-handoff`（`f7e280b3`，基于 `5575f860`，与 `PR #172` 独立） |
| 状态 | 已记录 S2 裁定并交由 Claude Code 执行（Wave 4）；`PR #172` 仍 `open`，尚未合入 `main` |
| 授权边界 | 仅按 §0 S2 裁定执行 §2 任务；仅文档与台账（Task CC-4 可选小项除外）；`REQ-0288` Phase 0 取证未齐前不改运行代码 |
| 验收 | 各 Task 验证出口（`npm run typecheck` exit 0 + Node `v24.14.1` 定向 vitest 全绿 + 独立 PR） |

> 创建日期：2026-12-20（Asia/Shanghai）
> 仓库路径：`/Users/forrest/GitHub/project-lucy`
> 工作分支：`docs/wave4-s2-decisions-and-handoff`（基于 `docs/wave3-p0-spec-drafts` @ `5575f860`，不污染已开的 **`PR #172`**；`main` 干净 @ `c4b60e02`）
> 裁定来源：委托人 2026-12-20 明示裁定

---

## 0. 目标与已拍板裁定汇总（2026-12-20）

| 项 | 裁定 | 约束 / 边界 |
|---|---|---|
| **`PR #172`**（Wave 3 文档分支） | 已发 PR | 保持独立，等待门禁复核与合入 `main` |
| **#1 `REQ-0292`**（`LUCY-031`，P0） | **按推荐** | ① 先在隔离栈验证既有发布/reindex SOP，仅在无法重建 `ktx.yaml` 时补最小 Owner-only `rebuild` 端点；② 扩展 `StaleStore` 记录等待 `digest/generation`（同步两套读侧）；③ 冻结 `manifestViolationDetail` / 重载窗披露边界 |
| **#2 `REQ-0289`**（`LUCY-021`，P0/P1） | **按推荐** | ① 复用现有导出增加 `export?pack=closure_v1`；② 定义业务方／助手／表／资产四维审计映射与脱敏口径；③ 本 Spec 豁免 WebUI（仅 API/CSV） |
| **#3 `REQ-0288`**（`LUCY-027` 伴生，P0） | **按推荐** | 收敛 `upstreamCategory` 枚举、脱敏 SQL 指纹/后端查询 ID 披露边界与 `mysql` 连接能力披露；**保留 Phase 0 现场三笔对齐取证门**，证据补齐前不改运行代码 |
| **`REQ-0227`**（`LUCY-029`，P1） | **事实纠偏** | **Lucy 无内置 embedding 模型**，核心检索为 `sqlite-fts5`；移除 `all-MiniLM-L6-v2` 误述，仅聚焦 FTS5 中文分词/召回 |
| **`REQ-0291`**（`LUCY-028`，P1） | **合并 PR** | 与 `REQ-0279` + `REQ-0284` 合并为**一套前置校验 + 统一错误信封 PR**（见配对 [合并 Plan](lucy-20261220-req0291-0279-0284-unified-validation-envelope-plan.md)） |
| **`REQ-0231`**（`LUCY-030`）、**`REQ-0247`**（`LUCY-032`）、**`LUCY-007`/`008`** | **待定** | 本轮暂缓，不派发代码改动 |

---

## 1. Gemini 已完成部分（本分支 + Nutstore 台账）

- [x] 新建独立分支 `docs/wave4-s2-decisions-and-handoff`（避免污染 `PR #172`）。
- [x] 落盘本 Wave 4 执行计划（`docs/plans/lucy-20261220-wave4-execution-plan.md`）。
- [x] 落盘统一校验 + 错误信封合并 PR 设计单（`docs/plans/lucy-20261220-req0291-0279-0284-unified-validation-envelope-plan.md`）。
- [x] 在 `docs/reviews/2026-12-20-wave3-p0-triage.md` 回写 2026-12-20 S2 裁定记录。
- [x] 同步 Nutstore `BUG-TRACKER.md`/`.csv`：纠偏 `LUCY-029`/`REQ-0227`（无 embedding 模型）、登记 `PR #172` 与 `1-3` 裁定、更新 `LUCY-028`/`REQ-0291` 合并 PR 路线、标注 `LUCY-030`/`032`/`007`/`008` 为 `待定`。

---

## 2. 交由 Claude Code 执行部分（宿主机非沙箱；验收与完成定义见各 Task 验证出口）

> 环境提示：运行 vitest 请显式使用 Node `v24.14.1`（`PATH=/Users/forrest/.local/node-current/bin:$PATH`），避免宿主默认 Node 22 的 `better-sqlite3` ABI 冲突。

### Task CC-1：`REQ-0292`（`LUCY-031`）SOP 验证与最小实现（最高优 P0）

- 分支：基于 `main` 或 `docs/wave4-s2-decisions-and-handoff` 切出 `feat/req0292-stale-execution-recovery`
- 执行项：
  1. 隔离 `lean` Docker 按既有正式发布 / 手动 reindex SOP 重放 `semantic_execution_stale`，确认能否更新磁盘 `ktx.yaml` digest 并解闸；
  2. 若现有路径无法重建 `ktx.yaml`，再实现**最小 Owner-only `rebuild` 端点**（鉴权同既有全局重载边界，不绕过 fail-closed）；
  3. 扩展 `StaleStore` 记录等待的 `digest/generation`（同步两套读侧），并补齐 `manifestViolationDetail` / 重载窗诊断字段；
  4. 为 3 条相关 HTTP 路由（`status` / `recover` / `rebuild` 如新增）补集成测试，跑通 Node `v24.14.1` vitest；
  5. 若可达，冒烟验证 `dwd_cost_gpu_server_price_info_dtl.sn`（`dt=2026-12-09`）。

### Task CC-2：`REQ-0289`（`LUCY-021`）证据包实现与分页夹具 UAT

- 分支：`feat/req0289-reconciliation-closure-pack`
- 执行项：
  1. 在既有导出端点落地 `export?pack=closure_v1`，输出业务方／助手／表／资产四维汇总 CSV/JSON（豁免 WebUI）；
  2. 保持 `as-of S` fail-closed，明确区分分页上限／投影滞后／账本上界缺口；
  3. 隔离 `lean` Docker 构造 `168h` 分页（`returned=50/totalMatched=104978`）与 `409`/诊断对照夹具并落盘报告。

### Task CC-3：统一 PR（`REQ-0291` + `REQ-0279` + `REQ-0284`）

- 严格按 [统一校验 + 错误信封 PR Plan](lucy-20261220-req0291-0279-0284-unified-validation-envelope-plan.md) 执行。
- 独立分支：`feat/req0291-unified-validation-envelope`
- 验证出口：覆盖 `valid_rows`（segment 误用）、`install_date`（不存在列）、`install_day`（合法列对照）与 `retryable=false` 统一错误信封。

### Task CC-4（可选并行，无阻塞小项）

- `REQ-0227`：仅针对 **`sqlite-fts5`** 中文分词/召回做一份最小评测基线（**严禁引入 embedding 模型**）。
- `F-04`：小 PR 补齐 demo 模板 `_schema/dataforai.yaml` 中 `superstore_orders.order_year` 声明。

---

## 3. 开工前置与风险：等待外部输入 / 暂缓

- **`REQ-0288`（Phase 0）**：QA 补齐失败 `12:00:55–12:01:29`、成功 `14:17:01`、失败 `14:19:53` 三笔查询的 KTX 发出时间、SQL 指纹、后端查询 ID、错误码与取消方前，**不得进入运行代码实现**。
- **`REQ-0231`（`LUCY-030`）、`REQ-0247`（`LUCY-032`）、`LUCY-007`/`008`**：等待委托人进一步分析/裁定，保持不动。
