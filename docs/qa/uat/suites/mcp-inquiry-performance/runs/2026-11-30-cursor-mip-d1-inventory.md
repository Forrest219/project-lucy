# Wave3 MIP D1 — 题组／测程 readiness 清点（REQ-030-099／REQ-030-100）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 席位 | Wave3 `mip` D1（Cursor MIP inventory） |
| 范围 | **清点 only** — 不实跑 ≥30 分钟正式臂、不启动 IRR／`target-3m` 2C/2Gi 栈、不改 `docs/backlog/README.md`／`docs/qa/uat/INDEX.md` |
| 需求 | **REQ-030-099**（P1-78）MCP 问询端到端性能基准与持续门禁 · **REQ-030-100**（P1-79）长追问题组 |
| 套件 | [`UAT-SUITE-MCP-INQUIRY-PERF`](../suite.md) · [`cases.md`](../cases.md) · [`fixtures.md`](../fixtures.md) |
| 合同 | [P1-78 Spec](../../../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md) · [P1-79 Spec](../../../../specs/lucy-20261123-long-followup-question-pack-spec.md) |
| 本文性质 | **D1 清点留证**；**≠ S5**；**≠ UAT PASS**；**≠ 正式臂判定**；**≠ 功能合同收口** |

---

## 1. 套件与 Spec 落位

| 项 | 路径／ID |
|---|---|
| 套件根目录 | `docs/qa/uat/suites/mcp-inquiry-performance/` |
| Suite ID | `UAT-SUITE-MCP-INQUIRY-PERF` |
| P1-78／REQ-030-099 | 性能测程、判定器、证据、CI workflow、隔离栈编排 |
| P1-79／REQ-030-100 | 长链题组正文与校验器（由 P1-78 消费） |
| 跑次叙事槽 | [`runs/`](README.md)（本文件） |
| 冻结候选基线 | [`baselines/1-lucy-mip-uat-capB-5593add992d7994a-b4bc7c6ef1c17c3b310a68da0fb89fcfef521e78.json`](../baselines/1-lucy-mip-uat-capB-5593add992d7994a-b4bc7c6ef1c17c3b310a68da0fb89fcfef521e78.json)（`status=SEED_ONLY`，`releaseReady=false`） |
| 预算冻结材料 | [`baselines/2026-11-26-budget-freeze-brief.md`](../baselines/2026-11-26-budget-freeze-brief.md)（选项 2；C50 initialize 仍为优化目标） |
| `LATEST.json` | **不存在**（待正式臂全绿＋委托人具名接受） |

### 1.1 已有跑次留证（非今日新跑）

| 日期 | 文件 | 摘要 |
|---|---|---|
| 2026-11-26 | [`2026-11-26-claude-baseline-seed.md`](2026-11-26-claude-baseline-seed.md) | MCP lane `nightly`；runId `mip-mwwwsrq0-k8cgto`；**SEED_ONLY** 收口；SOAK／LONG_FOLLOW **未执行** |
| 2026-11-26 | [`2026-11-26-kimi-optimization-ab-list-sources.md`](2026-11-26-kimi-optimization-ab-list-sources.md) | optimization-ab；相对门禁 FAIL（环境归因）；不作基线晋级 |
| 2026-11-27 | [`2026-11-27-claude-formal-attempt-aborted.md`](2026-11-27-claude-formal-attempt-aborted.md) | 正式臂首次尝试**中止**（宿主负载＋哨兵 FAIL）；**不作判定依据** |

---

## 2. 编排与「正式臂」脚本清单

### 2.1 入口（npm）

| 命令 | 脚本 | 用途 |
|---|---|---|
| `npm run uat:mcp-inquiry-performance` | `scripts/e2e/run-mcp-inquiry-performance.mjs` | 主 runner：`--trigger pr\|nightly\|release\|upgrade-*\|optimization-ab\|soak\|long_follow` |
| `npm run uat:mcp-inquiry-performance:uat` | `scripts/uat/mcp-inquiry-performance-uat.mjs` | 隔离栈 seed＋规模断言＋R0 自检＋（可选）调 runner |

### 2.2 隔离 Docker（compose 项目名）

| 项 | 值 |
|---|---|
| **Compose project** | **`lucy-mip-uat`** |
| Compose 文件 | `deploy/compose/docker-compose.demo.yml` ＋ `scripts/uat/lib/mcp-inquiry-performance-capacity-override.yml`（裁定 B 舱壁） |
| 编排库 | `scripts/uat/lib/mcp-inquiry-performance-docker.mjs` |
| 默认端口（fixtures §12） | WebUI **55276** · MCP Proxy **57981** · MySQL **54306** |
| 卷 | `lucy-mip-uat_lucy-demo-data`（`down -v` 可幂等重建） |

### 2.3 Seed／规模（full seed 顺序，见 `mcp-inquiry-performance-uat.mjs`）

| 步骤 | 脚本 |
|---|---|
| 大 Schema（P1-34） | `scripts/uat/seed-large-schema-fixtures.sh mysql` |
| access 人口 | `scripts/uat/seed-scale-access.mjs` |
| MCP-PERF 50 身份 | `scripts/uat/seed-scale-mcp-perf-identities.mjs` |
| P1-54 compat 11 身份 | `scripts/uat/seed-scale-compat-identities.mjs` |
| Wiki／Skill | `scripts/uat/seed-scale-wiki-skills.mjs` |
| 审计行 | `scripts/uat/seed-scale-audit-rows.mjs` |
| 规模断言 | `scripts/uat/check-uat-scale-baseline.mjs`（默认档＋`--profile mcp-perf`） |

### 2.4 测程／判定／证据（e2e lib，已入仓）

| 模块 | 路径 |
|---|---|
| 场景合同 | `scripts/e2e/contracts/mcp-inquiry-performance.yaml` |
| P1-54 题库引用 | `scripts/e2e/contracts/mcp-upgrade-journeys.yaml` |
| 判定／分位 | `scripts/e2e/lib/mcp-inquiry-performance.mjs` |
| 证据／verifier／基线 IO | `scripts/e2e/lib/mcp-inquiry-performance-evidence.mjs` |
| 确定性 MCP lane | `scripts/e2e/lib/mcp-inquiry-performance-client.mjs` |
| 真实 Agent lane | `scripts/e2e/lib/mcp-inquiry-performance-agent.mjs` |
| SOAK／LONG_FOLLOW 编排 | `scripts/e2e/lib/mcp-inquiry-performance-soak.mjs` |
| 长链真实宿主执行器 | `scripts/e2e/lib/mcp-inquiry-performance-chain-executor.mjs` |
| 发布聚合输入 | `scripts/uat/write-mcp-inquiry-performance-release-input.mjs` |
| 伴随稳定性哨兵 | `scripts/uat/stability-sentinel.mjs`（uat.mjs 可选伴随；需 `LUCY_SENTINEL_*`） |

### 2.5 CI（Task 6，已接线）

| 项 | 路径 |
|---|---|
| 每日全矩阵 workflow | `.github/workflows/lucy-mcp-inquiry-performance.yml`（SOAK ≥1800s 墙钟在 job 预算内） |
| PR／release 族清理 | `lucy-ci.yml`／`lucy-release.yml` 内 `docker compose -p lucy-mip-uat ... down -v` |

### 2.6 单元测试（root-test-registry 已登记，7 个 `mcp-inquiry-*` 测试文件）

`node --test scripts/e2e/__tests__/mcp-inquiry-*.test.mjs`（含 `mcp-inquiry-question-pack.test.mjs`）。

---

## 3. 题组（REQ-030-100／P1-79）

| 项 | 状态 |
|---|---|
| 题组正文 | `scripts/e2e/contracts/mcp-inquiry-long-followups.yaml`（2370 行） |
| 链模板 | `QB-LONG-01` … `QB-LONG-05`，各 **21 轮** |
| `packDigest` | `sha256:41ce9d18a3a1508d21e909c2a1609eabaee644bfd7776e4b33b1404bb890a091` |
| 校验器 | `scripts/e2e/lib/mcp-inquiry-question-pack.mjs` |
| **2026-11-30 本机校验** | `node …/mcp-inquiry-question-pack.mjs --pack …/mcp-inquiry-long-followups.yaml --validate` → **exit 0**（5 链×21 轮） |

消费方用例：**`UAT-MIP-15`**（SC-15）复用 **`UAT-MIP-14`（SOAK）** 同一 `runId` 内长链证据；题组自检 ≠ UAT 跑次 PASS。

---

## 4. REQ-030-099 readiness（P1-78）

| 能力 | Ready？ | 说明 |
|---|---|---|
| Spec／Plan／UAT 设计 v1.0 | ✅ | 终稿已确权；S3 测试基建已落地（已提交） |
| 隔离栈编排＋seed 脚本 | ✅ | `lucy-mip-uat` 路径清晰 |
| MCP lane 全矩阵 runner | ✅ | baseline-seed 已跑通 2920 尝试（SEED_ONLY） |
| 冻结候选基线＋预算选项 2 | ✅ | C50 initialize 仍可能 FAIL（设计内） |
| 真实 Agent lane（release 分母） | ⚠️ | 基建在 `mcp-inquiry-performance-agent.mjs`；**正式 release／nightly 全绿 Agent 证据仍缺** |
| 相对门禁正式臂（对冻结基线） | ⚠️ | 2026-11-27 尝试**中止**；`LATEST.json` 未接受 |
| SOAK（`UAT-MIP-14`） | ❌ **NOT RUN** | 编排已接线；需 ≥1800s 有效窗＋50 身份＋`MIP_CHAIN_EXECUTOR` |
| LONG_FOLLOW（`UAT-MIP-13` 题组引用 ＋ **`UAT-MIP-15` 链级判定**） | ⚠️ | 试点轨迹在 `evidence/longfollow-*.json`；**非 SC-15 PASS**（oracle 非 exact 未全覆盖、墙钟超线，见 baseline-seed §Task 7） |
| 连续两次无人值守每日跑次 | ❌ | UAT-MIP-10 持续门禁前置未满足 |
| 本机 `lucy-mip-uat` 栈（2026-11-30 清点时刻） | ❌ **未运行** | `docker compose -p lucy-mip-uat ps` 空；与本机 `compose-lucy-1`、`lucy-uat-p18182-*`、Hive 栈并存 |

---

## 5. REQ-030-100 readiness（P1-79）

| SC／交付 | Ready？ | 说明 |
|---|---|---|
| 题组合同（5 链×21 轮、digest、D9 指代词表） | ✅ | 校验器本日 exit 0 |
| 消费方只读守卫（runner 内） | ✅ | `packDigest` 不符 → BLOCKED 路径存在 |
| `UAT-MIP-15` 真实跑次证据 | ❌ | 依赖 SOAK 同 `runId` 长链＋机检 oracle 全覆盖 |
| 链执行器 oracle 缺口 | ❌ | `independent-query`／`invariant`／`deny`／`privacy` 多数轮仍为 `not machine-checkable`（2026-11-26 试点结论） |
| GAP-UAT-P1-79 关闭 | ❌ | 仍缺正式消费方跑次与 INDEX 级收口（**本 D1 不写 INDEX**） |

---

## 6. 正式臂与 UAT-MIP-14／15 仍缺什么

### 6.1 正式 MCP `nightly`／`release` 臂（相对冻结基线）

- [ ] **专用栈 healthy 且独占**：`lucy-mip-uat` `up`＋`waitHealthy`；清点日栈**未起**。
- [ ] **仓外 Token（0600）**：`../.lucy-secrets/mcp-perf-tokens-uat.json`、`mcp-compat-tokens-uat.json`、`mcp-perf-pool-uat.json`（本机 forrest 默认路径 **不存在**，需 seed 或从授权备份恢复）。
- [ ] **红灯窗**：宿主 load 静默（2026-11-27 反面教材）；暂停并行 UAT／Agent 会话。
- [ ] **伴随哨兵口径**：`LUCY_SENTINEL_ADMIN_ID`＋`LUCY_SENTINEL_PASSWORD_FILE`（或先与委托人校准 seed 全程 vs 暖态窗阈值）。
- [ ] **候选人指纹**：容器 `BUILD_REVISION` 与跑次记录一致（禁止 `+dirty` 漂移作主结论）。
- [ ] **命令参考**（不作今日执行）：
  - 全量 seed：`node scripts/uat/mcp-inquiry-performance-uat.mjs seed --trigger nightly`
  - 正式相对门禁：`node scripts/e2e/run-mcp-inquiry-performance.mjs --trigger nightly --baseline docs/qa/uat/suites/mcp-inquiry-performance/baselines/1-lucy-mip-uat-capB-5593add992d7994a-b4bc7c6ef1c17c3b310a68da0fb89fcfef521e78.json`

### 6.2 SOAK（`UAT-MIP-14`）

- [ ] `--trigger soak` 或 CI nightly 第二步；墙钟 **≥30 min** 有效压力（fixtures §9：≈1500 轮期望）。
- [ ] `MIP_CHAIN_EXECUTOR=claude`（或委托人指定宿主）＋`MIP_CHAIN_TOKEN_FILE`＋可选 `MIP_CHAIN_IDENTITIES_FILE`。
- [ ] 本机链执行器默认 binary 指向他人路径：`MIP_CHAIN_HOST_BIN` 须设为可用 CLI（清点日：`/Users/forrest/.local/bin/claude` 存在；**`kscc` 默认路径不存在**）。
- [ ] 50 路真实宿主会话（非单 token 轮换）；fixtures §9.4 登记 50 路额度成立，但 **SOAK 全窗仍 NOT RUN**。

### 6.3 LONG_FOLLOW（`UAT-MIP-15`）

- [ ] **同一 `runId` 内** SOAK 已产生的 ≥5 链实例（`ceil(0.1×50)`），`read_only`／`lucy_admin`／`restricted_A`／`restricted_B` 覆盖。
- [ ] `--trigger long_follow`；证据 `evidence/longfollow-<runId>.json`。
- [ ] **工程缺口**：非 `exact` oracle 的独立 SQL／invariant／deny／privacy 机检（否则 SC-15 仍为 FAIL／不完整）。
- [ ] 试点证据仅供诊断：`longfollow-mip-mwx4r5rp-s920t0.json` 等（非 release PASS）。

---

## 7. 工作树未提交项（MIP 相关）

**2026-11-30 `git status`（限定 `scripts/e2e/*mcp*`、`scripts/uat/*mcp*`、`docs/qa/uat/suites/mcp-inquiry-performance`）**：**无修改、无未跟踪** — MIP 基建与题组正文**已在仓内提交**（例：`28a75f97` Task 6／7 接线）。

> 注：`docs/governance/e2e-ledger.md` 仍写有「未提交」历史表述；以当前 git  scoped 状态为准。本清点**不提交**任何变更。

并行 wave 在改动的路径（`skill-acl.ts`、`display-snapshot.ts`、`seed-target-3m.mjs` 等）**不在 MIP D1 范围**，本次未动。

---

## 8. D1 结论（wave3-mip）

| 维度 | 结论 |
|---|---|
| 套件／Spec／题组资产 | **齐全**（目录、合同、脚本、题组 digest 校验通过） |
| SEED_ONLY 基线 | **已有**；正式 **`LATEST.json` 接受**与 **全绿正式臂** 仍缺 |
| 本机执行前置 | **`lucy-mip-uat` 未运行**；**Token 文件缺失**；多栈占用宿主机 |
| SOAK／LONG_FOLLOW | **编排 Ready，跑次 NOT RUN**；MIP-15 受 oracle 执行器与 SOAK 同 runId 阻塞 |
| 今日动作 | **仅本文清点**；未启动 ≥30 min 臂、未 `demo:upgrade --scale`、未跑 IRR／target-3m |

---

## 9. D2 前置 checklist（给后继席位）

1. **委托人／wave 授权**：正式 `nightly`／`release` 臂＋SOAK／LONG_FOLLOW（Task 7 全量，非试点）— 不与 S5 混称。
2. **栈**：`lucy-mip-uat` 幂等 seed（`mcp-inquiry-performance-uat.mjs seed`）→ 两档规模断言 PASS → R0 PASS；确认端口 **55276／57981**。
3. **凭据**：生成或恢复 `../.lucy-secrets/` 下 perf／compat／pool 三文件（0600）；不在仓内写密码。
4. **环境**：红灯窗；评估暂停 `lucy-uat-p18182`／Hive 等争用栈；配置 `LUCY_SENTINEL_*` 或记录「本轮无哨兵」及理由。
5. **宿主**：设置 `MIP_CHAIN_HOST_BIN`；确认 50 路并发额度仍满足 fixtures §9.4。
6. **正式 MCP 臂**：对冻结基线 JSON 跑 `nightly`；处理 C50 initialize（选项 2）是否仍 FAIL；全绿 → 委托人具名接受 → `LATEST.json`。
7. **SOAK＋LONG_FOLLOW**：同 runId 顺序（cases：14→15）；墙钟与 workflow **150 min** 预算对齐；`long_follow` 证据挂 `UAT-MIP-15`。
8. **Oracle 工程**（P1-79 消费方）：补齐非 exact 轮机检，否则 LONG_FOLLOW 不能关 GAP-UAT-P1-79。
9. **跑次落盘**：`runs/YYYY-MM-DD-*-formal*.md` ＋ `evidence/<runId>/` ＋ verifier 复算；**由 mutex 持有方**更新 INDEX（本席位不写）。
10. **禁止项复核**：不跑 `demo:upgrade --scale`；不启 `target-3m` 2C/2Gi IRR 压力栈（REQ-0138 归其它 wave）。

---

## 10. 快速索引

- Spec P1-78：`docs/specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md`
- Spec P1-79：`docs/specs/lucy-20261123-long-followup-question-pack-spec.md`
- 规模 MCP-PERF：`docs/qa/uat/scale-baseline.md` §1.1
- e2e 台账（只读引用）：`docs/governance/e2e-ledger.md` P1-78／P1-79 行