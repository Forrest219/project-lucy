# REQ-030-096／P1-75 — 剩余缺口收口草案（**非 S5**）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能合同剩余缺口草案（**不得**当作 `s5-closure-record`） |
| 日期 | 2026-11-30（Asia/Shanghai） |
| 席位 | P096／wave2-g2-mix |
| 开发台现值 | **S3｜实现进行中**（[`lucy-20261123-interactive-read-resilience-spec.md`](../specs/lucy-20261123-interactive-read-resilience-spec.md) 头部「状态」行） |
| 需求台现值 | **S3**（[`docs/backlog/README.md`](../backlog/README.md) REQ-030-096） |
| 跑次指针 | [`2026-11-30-cursor-wave2-g2-mix.md`](../qa/uat/suites/interactive-read-resilience/runs/2026-11-30-cursor-wave2-g2-mix.md) |
| 阻塞清单 | `inbox/uat-096-wave2-g2-mix-2026-11-30/blocker-inventory.json` |

## 裁定

| 问题 | 答案 |
|---|---|
| **096 是否 S5？** | **否** |
| 可否撰写正式收口记录 | **否** — 禁止 `docs/reviews/*-p175-s5-closure-record.md` |
| 可否将 Spec／backlog 提至 S5 | **否** — 保持 S3 |
| 可否主张 UAT INDEX PASS／可上线 | **否** |

功能合同出口要求 SC-01–10 **全部**必做（Spec「闭口层级」）。本候选在 `target-3m`＋`2C/2Gi`（`compose-lucy-1`）上仅有部分 G1／09 子窗与测程校准，**不能**闭合 SC-07／09-C…F／10，亦不能完成 G1 正式封存。

---

## 已有证据（可继承，不抬 S5）

| 层次 | 项 | 判定 | 证据路径 |
|---|---|---|---|
| 环境 | R0／`target-3m` check | PASS | [`2026-11-30-cursor-wave2-g1-progress.md`](../qa/uat/suites/interactive-read-resilience/runs/2026-11-30-cursor-wave2-g1-progress.md)；`inbox/uat-096-wave2-g1-2026-11-30/r0-identity.json` |
| G1 子项 | G1-02 暖态 `initialize` | PASS | [`2026-11-30-cursor-wave2-g1-02-pass.md`](../qa/uat/suites/interactive-read-resilience/runs/2026-11-30-cursor-wave2-g1-02-pass.md) |
| SC-09 子窗 | 09-A 无压冷读 | PASS | [`2026-11-30-cursor-wave2-09a.md`](../qa/uat/suites/interactive-read-resilience/runs/2026-11-30-cursor-wave2-09a.md) |
| SC-09 子窗 | 09-B 具名扣留 | PASS | [`2026-11-30-cursor-wave2-09b.md`](../qa/uat/suites/interactive-read-resilience/runs/2026-11-30-cursor-wave2-09b.md) |
| A3 测程 | 判定器校准 21/21 | PASS | `node scripts/uat/interactive-read-resilience.mjs calibrate` |
| A3 测程 | 单测 36/36 | PASS | `node --test scripts/uat/interactive-read-resilience.test.mjs` |
| 实现侧 | X1 503 登记表对账单测 | PASS | `scripts/uat/check-503-registry.mjs`（随 root 门禁） |
| 实现侧 | MCP 指引合流单测 31/31 | PASS | `vitest run mcp-proxy-instructions.test.ts` |

### SC-01–10 诚实勾连（功能合同口径）

| SC | 本候选可否勾选 | 说明 |
|---|---|---|
| SC-01 | **部分** | R0 PASS；A1–A3 测程绿；**G1-01 取证校准未跑** |
| SC-02 | **部分** | G1-02 暖态 PASS（`demo_agent` bearer）；**正式 `lucy_admin` 全矩阵／变更窗未封存** |
| SC-03–06 | **否** | G1 对应子项未封存 |
| SC-07 | **否** | G2 live 跑器缺失；同窗 50 路＋WebUI 保存重叠 **BLOCKED** |
| SC-08 | **否** | G1-08 v1.4 多页回归未跑 |
| SC-09 | **部分** | 仅 09-A／09-B；**09-C…F NOT RUN／BLOCKED**；≠ X6 混压 |
| SC-10 | **否** | 独立卷＋安全注入 harness **NOT RUN** |

**结论：** 单元测／判定器／09-A/B **不能**替代 SC-07／09-C…F／10 或完整 G1 封存来提 S5。

---

## 近似脚本盘点（**≠** 正式分母）

以下资产可辅助造数、冒烟或历史对照，**不得**记入 SC-07／09-C／10 正式 PASS：

| 目标 | 仓库内最接近资产 | 与正式缺口 |
|---|---|---|
| G2／SC-07 | `scripts/uat/interactive-read-resilience.mjs`（仅 `calibrate`／`judge <receipts.json>`）；`scripts/uat/interactive-read-resilience.test.mjs`（合成 50 同步点） | **无 live driver**；无三浏览器会话 A/B/C；无 `irr-receipts` 生产跑器 |
| G2 缩窗 | [`emergency-smoke.md`](../qa/uat/suites/interactive-read-resilience/emergency-smoke.md) S4；历史 [`2026-11-24-cursor-emergency-smoke.md`](../qa/uat/suites/interactive-read-resilience/runs/2026-11-24-cursor-emergency-smoke.md) | 单身份并发；Non-claim 明确 **≠ UAT-READ-RES-07** |
| 09-C T2 15min | 历史叙事 [`2026-11-24-codex-f5e4b14d-pressure.md`](../qa/uat/suites/interactive-read-resilience/runs/2026-11-24-codex-f5e4b14d-pressure.md)；`inbox/p175-pressure-f5e4b14d/` **已缺失** | **无** `run-09c.mjs`／npm 入口；无宿主隔离账本 |
| 09-A/B | 09-A 跑器在 `inbox/uat-096-wave2-09a-2026-11-30/`（**不在** `scripts/uat/`） | 仅覆盖 09-A／B |
| 09-E 写后首读 | 无矩阵 Playwright 跑器 | NOT RUN |
| 09-F 三臂 | [`09f-prechange-arm-rerun.md`](../qa/uat/suites/interactive-read-resilience/09f-prechange-arm-rerun.md) | 改前臂账本缺失 → **BLOCKED until rerun** |
| SC-10 | 无 `scripts/uat/*` harness | 须隔离 Docker 卷＋10-A…J 注入 |
| 混压参考（异套件） | `scripts/uat/integration-mcp-capacity-run.mjs --profile high-pressure`；`scripts/e2e/run-mcp-inquiry-performance.mjs` | 不同 UAT 合同；**不能**勾 SC-09／X6 |
| 名册／展示读辅助 | `scripts/uat/agent-roster-summary*.mjs` | 非 G2 同窗运维分母 |
| 进程内故障 | `scripts/uat/inferred-rebuild-*.mjs` | 非 SC-10 安全存储 fail-closed 矩阵 |

---

## 本席复验（安静窗，`compose-lucy-1`）

| 项 | 结果 |
|---|---|
| 容器 | `compose-lucy-1` healthy |
| `env -u UAT_T3M_RELAX_RESOURCE npm run uat:scale-baseline:check:target-3m` | **PASS**（P096 复验） |
| `interactive-read-resilience.mjs calibrate` | **21/21 PASS** |
| `interactive-read-resilience.test.mjs` | **36/36 PASS** |
| G2／09-C／10 正式臂 | **未开跑**（跑器缺失；09-C 须独占高压窗＋宿主隔离） |

原始摘要：`inbox/uat-096-wave2-g2-mix-2026-11-30/prep-check.log`（P096 追加行）。

---

## 解锁 S5 的最短工件链（下一席）

1. **`run-g2.mjs`**（或等价）：生产 `irr-receipts/1`；50 Token 同步点；三 WebUI 会话；`judge` 入口；正式 `lucy_admin` mint＋Source 冻结表。
2. **`run-09c.mjs`＋npm script**：`f5e4b14d` T2 口径；宿主隔离 ledger；接 09-D 同窗 PID 停压观察。
3. **09-E** Playwright 写后首读矩阵；**09-F** 三臂（含改前镜像／账本重建）。
4. **G1 余项**：01／03–06／08（v1.4 08-B 降级 200）。
5. **SC-10**：隔离 compose 卷＋`10-A…J` harness。
6. 证据齐套后：**另撰**正式 `docs/reviews/YYYY-MM-DD-p175-s5-closure-record.md`；届时再动开发台 S5 与需求台镜像。

---

## 不可主张

- ≠ 功能合同收口（S5）
- ≠ `UAT-SUITE-INTERACTIVE-READ-RESILIENCE` INDEX PASS
- ≠ P1-75 候选 A 封存（阻塞 098 ctx-default MIX 等）
- ≠ 可上线