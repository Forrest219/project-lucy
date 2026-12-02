# Wave3 MIP D2 — 栈拉起＋正式 MCP nightly 臂（2026-11-30）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 席位 | Wave3 `mip` D2（Cursor MIP bring-up + formal arm） |
| 范围 | **专用 `lucy-mip-uat`**（非 IRR／非 `target-3m`）；**未**跑 SOAK／LONG_FOLLOW；**未**改 `docs/backlog/README.md`／`docs/qa/uat/INDEX.md` |
| 需求 | REQ-030-099（P1-78）· REQ-030-100（P1-79）题组消费方 |
| 前置清点 | [D1 inventory](2026-11-30-cursor-mip-d1-inventory.md) |
| **≠ S5** · **≠ UAT PASS** · **≠ 可上线** · **≠ 功能合同收口** |

---

## 1. 隔离栈

| 项 | 现值 |
|---|---|
| Compose project | `lucy-mip-uat` |
| 状态（跑次结束时刻） | **Up (healthy)** |
| WebUI | `http://127.0.0.1:55276` |
| MCP Proxy | `http://127.0.0.1:57981/mcp` |
| MySQL 宿主端口 | `54306` |
| 候选人指纹 | `git:2c51b0dd1ca66941f47ebc751bc56efa3e536001+**dirty**`（正式主结论须 clean 指纹复跑） |

**Seed 路径**：全量夹具（P1-34 → access → MCP-PERF 50 → compat 11 → Wiki／Skill → 审计行）完成；默认档＋ `mcp-perf` profile 规模断言 **PASS**（首次 seed 因 30 天审计窗切边差 2 行 FAIL，审计灌库复跑 + WAL checkpoint 后通过）。

**仓外凭据（0600，已生成）**：`../.lucy-secrets/mcp-perf-tokens-uat.json`、`mcp-compat-tokens-uat.json`、`mcp-perf-pool-uat.json`；哨兵口令文件 `mip-sentinel-password.txt`（仅本机，不入仓）。

---

## 2. 正式 MCP `nightly` 臂（相对冻结基线）

| 项 | 值 |
|---|---|
| 命令 | `run-mcp-inquiry-performance.mjs --trigger nightly --baseline baselines/1-lucy-mip-uat-capB-5593add992d7994a-b4bc7c6ef1c17c3b310a68da0fb89fcfef521e78.json` |
| runId | `mip-mx2wddax-y7in6f` |
| 墙钟 | ~33 min（2920 attempts） |
| 证据 | `evidence/mip-mx2wddax-y7in6f/attempts.ndjson` |
| Runner 申报 | `status=FAIL`，`tier=formal`，`lane=mcp` |
| 正确性分母 | correct **2320**／denied **600**；无 `wrong_answer`／`timeout`／`crash` |
| Verifier 复算（同 attempts） | aggregate **`FAIL`**，`releaseReady=false`，`baselineEligible=false` |

### 2.1 相对门禁主要 FAIL 项（非穷举）

| 类别 | 场景示例 | 摘要 |
|---|---|---|
| 并发 Journey | `CONCURRENT_C50_SIMPLE` | 绝对：warm journey **p95 ≈ 19.6s** 超 10s 预算；相对回归 vs 冻结基线 |
| 并发 Journey | `CONCURRENT_C20_*` | **样本 60 &lt; formal floor 100** + p95 大幅回归（宿主争用／并发档疑似未达合同样本量） |
| Journey 回归 | `FILTER_TIME_WARM`、`COLD_SIMPLE` 等 | p95 相对回归超阈值 |
| 拒绝族 + D16 | 多个 `DENIAL_*_WARM` | 相对 p95 回归；部分含 **「denial scenario has no legal control (D16)」** |
| Legal control 臂 | `DENIAL_*__legal_control__*` | 多条相对回归 FAIL |

**对比 2026-11-26 SEED_ONLY 收口**：彼时任期在干净栈＋裁定 B 下 **意外拒绝 0**，唯一预算 FAIL 为 C50 **initialize** P50；本次在 **+dirty** 工作树、本机多栈并存、正式相对门禁下 **大面积 p95 回归 + C50 journey 绝对 FAIL**，**不能**作为晋级 `LATEST.json` 或 S5 证据。

### 2.2 伴随哨兵

- 编排脚本误用 `--mode=companion`（应为 `startSoakSentinel`／`--mode=gate`）；后补 **gate** 哨兵 jsonl：`inbox/mip-sentinel-formal-1732946400/stability-sentinel.jsonl`。
- 登录探活 **400 AUTH_BOOTSTRAP_REQUIRED**（隔离栈管理员口径与 demo 桌面凭据不一致）；**不得**据此宣称哨兵 PASS。

---

## 3. SOAK／LONG_FOLLOW（REQ-030-100）

| 项 | 状态 |
|---|---|
| `UAT-MIP-14` SOAK | **NOT RUN** |
| `UAT-MIP-15` LONG_FOLLOW | **NOT RUN** |
| 题组校验 | `mcp-inquiry-long-followups.yaml` **validate exit 0**（5×21，digest 未变） |
| **S5** | **无** — 无 ≥30min 有效窗、无同 runId 长链证据、无 SC-15 机检全覆盖 |

---

## 4. REQ-030-099／REQ-030-100 阶段建议（D2 出口，非 S5）

### REQ-030-099（P1-78）

| 建议阶段 | 说明 |
|---|---|
| **D2 已推进；正式臂已实跑；仍为 SEED_ONLY 族收口 + 优化目标** | 隔离栈与规模前置 **Ready**；**正式相对门禁 FAIL**（`mip-mx2wddax-y7in6f`）；`LATEST.json` **未**具名接受；下一跳：**红灯窗** + **clean 指纹镜像** + 修正哨兵管理员 + 排除争用栈后 **复跑 nightly／release** |

### REQ-030-100（P1-79）

| 建议阶段 | 说明 |
|---|---|
| **题组合同 Ready；消费方跑次未闭合** | 题组／digest／校验器 OK；**不**提升 S5；SOAK→LONG_FOLLOW 仍阻塞于：① Task 7 全量授权与 50 路宿主；② oracle 非 `exact` 机检；③ 须与 SOAK **同 runId** |

---

## 5. 后继 checklist（SOAK／LONG_FOLLOW）

1. `LUCY_SENTINEL_*` 对齐隔离栈**真实**管理员（或登记本轮刻意无 login 探活）。
2. 红灯窗：停争用栈／降并行 Agent；`BUILD_REVISION` 无 `+dirty` 再跑正式臂。
3. `--trigger soak` → 同 runId `--trigger long_follow`；`MIP_CHAIN_HOST_BIN`／50 路额度按 fixtures §9.4。
4. Oracle 工程补齐后，方可主张 `UAT-MIP-15`／关 GAP-UAT-P1-79。
5. INDEX／backlog 由 mutex 持有方在委托人接受后更新（本席未写）。