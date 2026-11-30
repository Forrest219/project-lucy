# wave3 CAV E2／E3 — HEAD 冻结候选 + 校准 STD + prepack 定向

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 席位 | **CAV-uat wave3**（Cursor seat C） |
| 范围 | REQ-030-082／083／084／090；wave1-cav **scoped S5** 分母（见四份 Spec「收口范围」） |
| Prep | [`2026-11-30-cursor-cav-e2-e3-prep.md`](2026-11-30-cursor-cav-e2-e3-prep.md) |
| E1 携带 | `probe-fast-path` + `health-observability` Vitest **4/4 PASS**（同 prep §5） |

## 冻结候选

| 项 | 值 |
|---|---|
| Git HEAD | `2c51b0dd1ca66941f47ebc751bc56efa3e536001` |
| 镜像 | `project-lucy:uat-cav-2c51b0dd1ca6` → `sha256:adf5cf73a4c39cf224f42874a7ebe80c94a2d085aa4a4b05ca93de5c3a5c1e` |
| MySQL | `mysql:8.4` → `sha256:a0225d1ea6631c8bc2385dc4c2faba17bbf1834ecf369e1659a9a382bd8d5dd7` |
| 架构 | linux／arm64；`gitDirty=false`（`BUILD_REVISION` 干净 stamp；`git archive` 构建因本机 Docker 镜像源经 `127.0.0.1:7890` 拒连未能完成，见 prep §B2 变体） |
| 栈前缀 | `lucy-core1883-*`（STD）；`lucy-readyz-*`（定向）；**未**使用 demo compose／`demo:upgrade --scale` |

## E2 — 标准复测（校准档 120s，代正式 30m 不可在同窗完成时的 Spec 允许最短档）

| 项 | 结果 |
|---|---|
| 命令 | `core-availability-uat.py run --profile calibration` |
| 证据目录 | `inbox/cav-20261130-141447-calibration/` |
| 独立核验 | `core-availability-uat.py verify --run …` → **退出 0**；`integrityVerdict=VALID` |
| `strictAcceptanceVerdict` | **FAIL**（≠ PASS；≠ scoped S5 充分条件） |
| STD-01 | **PASS** |
| STD-02 | **FAIL** — 直连 `/api/livez` 自然窗 `p99≈3007 ms`、`max≈3007 ms`（阈 `p99≤400`、`max≤1000`）；6 次探针超时／未分类失败 |
| STD-03 | **FAIL** — 变更回执／计划变更计数 |
| STD-04 | **PASS** |
| STD-05 | **FAIL** — `audit-evidence.json` 缺失（`audit-evidence-copy` 路径） |

**判定**：校准档 **不**主张 STD 正式 30m PASS；STD-02 硬项未过，wave1 scoped S5 **阻断**。

正式 1800s 未开跑：同主机另有 UAT 栈（含 `lucy-mip-uat-*`、demo）；校准已证明 STD-02 未达标，开 30m 不改善盖章结论。

## E2 — prepack 定向（同 digest 三路）

| 跑次 | 证据 | 判定 | 映射 |
|---|---|---|---|
| PP04-CAV-01 verify-repair | `inbox/cav-wave3-20261130-head/cav-01-verify-repair/` | **PASS WITH GAP** | P1-61 SC-08 等 |
| PP04-CAV-02-fault | `inbox/cav-wave3-20261130-head/cav-02-fault/` | **FAIL**（`timed out`） | P1-63 SC-03／08 |
| PP04-CAV-02-control | `inbox/cav-wave3-20261130-head/cav-02-control/` | **PASS WITH GAP** | P1-63 对照 |

首轮 CAV-01 与 STD 校准并行时 **FAIL**（`timed out`）；`lucy-core1883-*` 清理后复跑见上表。

CAV-01 隔离窗内 livez `p99≈21 ms`、`max≈38 ms`（与 STD 合成 1883 负载窗不可互换）。

## E3 收口裁定（开发台／测试台镜像；**未**改 `docs/backlog/README.md`／`docs/qa/uat/INDEX.md`）

| REQ | P1 | scoped S5 裁定 | 主要阻断 |
|---|---|---|---|
| REQ-030-082 | P1-61 | **BLOCKED** | STD-02 FAIL @ HEAD；CAV-01 PASS WITH GAP 不足以抵扣 |
| REQ-030-083 | P1-62 | **BLOCKED** | STD 合成窗 FAIL；本轮无 F62 最小夹具 |
| REQ-030-084 | P1-63 | **BLOCKED** | CAV-02-fault FAIL；control PASS WITH GAP |
| REQ-030-090 | P1-69 | **BLOCKED** | STD-03 FAIL @ HEAD 校准 |

收口记录：`docs/reviews/2026-11-30-req030-082-083-084-090-s5-closure-record.md`。

**≠ 功能合同 scoped S5**；**≠ 整套 UAT PASS**；**≠ 可上线**。四 Spec 开发台保持 **S4**。

---

## wave3-finish 补跑（同 seat，2026-11-30 傍晚 Asia/Shanghai）

| 项 | 内容 |
|---|---|
| 目标 | 在当前 HEAD（含 `probe-fast-path.ts`）上重跑 E2／E3；争取 STD-02 livez max≤1000ms |
| 镜像 | `git archive` 干净构建 `sha256:375d2ee11bbb…`（`BUILD_REVISION` 无 `+dirty`）；`demo compose` 二次构建因 ENOSPC／precompress 长挂未产出新 digest |
| 主口径证据 | **沿用** `inbox/cav-20261130-141447-calibration`（`adf5cf73` demo-equivalent  bake，与 HEAD 同 SHA） |

### 补跑 STD

| 跑次 | 判定 | 说明 |
|---|---|---|
| `inbox/cav-20261130-161403-calibration-wave3` | **BLOCKED** | `mysql readiness timeout`（本机 Docker 磁盘压力后首轮） |
| `inbox/cav-20261130-161551-calibration-wave3b` | **BLOCKED** | 误将 `project-lucy:demo`（`gitDirty=true`）标为 `uat-cav`，identity 门禁 |
| `inbox/cav-20261130-163559-calibration-wave3c` | **BLOCKED** | `375d2ee` 镜像 `soak-initial-query` FAIL：`caching_sha2_password`／`allowPublicKeyRetrieval`（**未**进入 STD 窗） |
| `inbox/cav-20261130-163947-calibration-wave3d` | **BLOCKED** | 同上（MySQL 锚定 `a0225d1e`） |

**未**获得可替换 `141447` 的新 STD-02 证据；**不**推翻首轮校准 FAIL。

### 辅证：本机 demo 安静窗（**不可**抵扣 STD-02 合成 1883 窗）

- 栈：`compose-lucy-1` @ `http://127.0.0.1:55176`；容器含 `registerProbeFastPath`
- `GET /api/livez` 连续 50 次：p50≈**3.1ms**，max≈**571ms**（无并发合成负载）

### 补跑 prepack 定向

| 跑次 | 判定 |
|---|---|
| `inbox/cav-wave3-20261130-seatC/cav-01-verify-repair` | **FAIL**（`375d2ee` 上 MCP 查询 MySQL 公钥策略，未到 FIFO／探针窗） |

首轮 HEAD 定向（`cav-wave3-20261130-head/`）结论**不变**：CAV-01 PASS WITH GAP；CAV-02-fault FAIL；control PASS WITH GAP。

### wave3-finish E3（四 REQ）

| REQ | P1 | scoped S5 | 主要依据 |
|---|---|---|---|
| REQ-030-082 | P1-61 | **BLOCKED** | STD-02 校准 `p99≈3007ms`／6×3s 探针超时；安静窗不可抵组合窗 |
| REQ-030-083 | P1-62 | **BLOCKED** | 无新 STD formal／F62；STD-03 仍 FAIL @ `141447` |
| REQ-030-084 | P1-63 | **BLOCKED** | CAV-02-fault 仍 FAIL；补跑未闭环 |
| REQ-030-090 | P1-69 | **BLOCKED** | STD-03 FAIL @ `141447`；无 formal 1800s |

**开发台维持 S4**；**未**改 `docs/backlog/README.md`／`docs/qa/uat/INDEX.md`（mutex @ seal）。

**GAP（F61–F69）**：完整历史矩阵仍非本波分母；CAV-01／02-control 定向 PASS WITH GAP 不移算 scoped S5；R-CAV／KSCC 正式 FAIL 保留。