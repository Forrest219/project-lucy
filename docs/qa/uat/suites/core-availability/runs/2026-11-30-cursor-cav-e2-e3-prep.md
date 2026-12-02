# E2／E3 Prep — wave1-cav scoped S5（P1-61／62／63／69）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 席位 | **CAV-uat PREP**（Cursor seat C） |
| 范围 | REQ-030-082／083／084／090；波次 **wave1-cav** scoped S5（见四份 Spec 头部「收口范围」） |
| **Prep 判定** | **NOT RUN**（本文仅 E2／E3 脚手架；**未执行** live STD 30m 或新冻结候选；**≠ PASS**；**≠ 功能合同收口**；**≠ 可上线**；**不**主张 STD 正式档 PASS） |

---

## 0. 套件与既有证据索引

| 用途 | 路径 |
|---|---|
| 套件入口 | [`suite.md`](../suite.md) · [`cases.md`](../cases.md) · [`fixtures.md`](../fixtures.md) · [`retest.md`](../retest.md) |
| **prepack 定向**（PP-04） | [`runs/2026-11-22-cursor-prepack-cav-directed.md`](2026-11-22-cursor-prepack-cav-directed.md) · 证据 `inbox/prepack-closure-20261122/04-cav-directed/` |
| **STD 校准**（120s，≠ 30m） | [`runs/2026-11-22-codex-cav-retest-standard.md`](2026-11-22-codex-cav-retest-standard.md) |
| **STD 正式 30m**（历史 FAIL） | [`runs/2026-11-22-kscc-cav-formal.md`](2026-11-22-kscc-cav-formal.md) · STD-02 livez max **1215.47 ms** @ `8fe7cebc` |
| 修复／局部 Docker | [`runs/2026-11-20-codex-readyz-diagnostic-repair.md`](2026-11-20-codex-readyz-diagnostic-repair.md) |
| P1-69 定向（≠ 正式 1800s） | [`runs/2026-11-20-codex-followup-r6-directed.md`](2026-11-20-codex-followup-r6-directed.md) |
| Spec（收口范围 SOT） | [P1-61](../../../../specs/lucy-20261119-memory-probe-diagnostics-isolation-spec.md) · [P1-62](../../../../specs/lucy-20261119-heavy-work-capacity-control-spec.md) · [P1-63](../../../../specs/lucy-20261119-process-drain-lifecycle-spec.md) · [P1-69](../../../../specs/lucy-20261120-runtime-reload-drain-spec.md) |

### 2026-11-30 当日 STD-02 livez 证据

**未发现** 以 2026-11-30 日期落盘的 STD-02／livez 正式或校准跑次（`docs/qa/uat/suites/core-availability/runs/` 与 `inbox/` 检索无匹配）。E3 仍须在当前 **HEAD 冻结候选**上重跑 `formal` 或具名复测档，不能移算 `8fe7cebc`／`8e3e3f24` 历史证据。

---

## 1. 独立 CAV Docker 栈（非 demo compose）

核心可用性 UAT **不**使用 `deploy/compose/docker-compose.demo.yml`（避免与 `compose-lucy-1`／demo 卷争抢端口与 CPU）。隔离模型来自 [`scripts/uat/verify-begin-zero-binding.py`](../../../../../scripts/uat/verify-begin-zero-binding.py) 的 `Rig`：

| 项 | 约定 |
|---|---|
| 资源前缀 | `lucy-zb-{label}-{token}` 或 `readyz` 跑次 `lucy-readyz-{label}-{token}`（`secrets.token_hex(3)`） |
| 容器 | `{tag}-app`（Lucy）、`{tag}-db`（MySQL 8.x） |
| 网络／卷 | 独立 `docker network` + named volume `{tag}-data` |
| 端口 | `127.0.0.1::5174`（Web）、`127.0.0.1::7879`（MCP）；仅 loopback |
| 凭据 | `tempfile.mkdtemp(prefix=tag)`，目录 **0700**；不入库、不写 runs 正文 |
| 清理 | `rig.close()` → `docker rm -fv` 容器／网络／卷 + 删私密目录；证据见各跑次 `cleanup.json`／`summary.json` |
| 冲突检查 | 开跑前 `docker ps -a --filter name=lucy-zb` / `lucy-readyz`；勿与 `demo:upgrade` 栈并行压测 |

**禁止**：`npm run demo:upgrade -- --scale`（本轮 seat 约束）；**禁止**占用 skill-acl／display-snapshot／IRR 压测栈。

### 1.1 冻结候选镜像（STD／定向共用前置）

在仓库根目录（平台按本机 Docker 选 `linux/arm64` 或 `linux/amd64`）：

```bash
git_sha="$(git rev-parse HEAD)"
lucy_image="project-lucy:uat-cav-${git_sha:0:12}"

git archive --format=tar "$git_sha" | docker build \
  --platform linux/arm64 \
  --build-arg "LUCY_GIT_SHA=$git_sha" \
  --build-arg LUCY_GIT_DIRTY=0 \
  --tag "$lucy_image" -

docker pull mysql:8.4
mysql_image="$(docker image inspect mysql:8.4 --format '{{.Id}}')"
lucy_image="$(docker image inspect "$lucy_image" --format '{{.Id}}')"
```

记录：`git_sha`、镜像 ID、`/api/health` 内 `gitDirty=false`、架构。基线镜像参数（定向脚本）可沿用团队惯例标签，**判定只认本轮 `candidate-image` digest**（见 prepack 跑次范式）。

---

## 2. STD-01～05（标准复测档）

合同见 [`cases.md#标准复测档位`](../cases.md#标准复测档位)。执行入口 [`retest.md`](../retest.md)。

### 2.1 前置

```bash
python3 scripts/uat/core-availability-uat.py preflight \
  --image "$lucy_image" --git-sha "$git_sha" --mysql-image "$mysql_image"
```

需：Python 3.9+、本机 Linux 引擎、≥4 CPU／5 GiB 可用内存、≥4 GiB 证据盘；`ZB_SQLITE_DIAGNOSTIC` **未**设置。

### 2.2 校准档（120s，可先于正式）

```bash
run_cal="inbox/cav-$(date +%Y%m%d-%H%M%S)-calibration"
python3 scripts/uat/core-availability-uat.py run --profile calibration \
  --image "$lucy_image" --git-sha "$git_sha" --mysql-image "$mysql_image" --out "$run_cal"
```

退出 0 → `CALIBRATION PASS`（**≠** STD 正式 30m PASS，**≠** scoped S5 盖章充分条件）。

### 2.3 正式档（1800s / 12 周期）— E3 主证据

```bash
run_formal="inbox/cav-$(date +%Y%m%d-%H%M%S)-formal"
python3 scripts/uat/core-availability-uat.py run --profile formal \
  --image "$lucy_image" --git-sha "$git_sha" --mysql-image "$mysql_image" --out "$run_formal"
```

### 2.4 独立重算（E3 交接）

```bash
python3 scripts/uat/core-availability-uat.py verify --run "$run_formal"
```

以 `verdict.json` 的 `strictAcceptanceVerdict` 为准。**STD-02**：直连 livez **p99 ≤ 400 ms、max ≤ 1000 ms**（与历史 FAIL 同口径）。正式 30 分钟全绿前**不得**在收口记录写 STD PASS。

---

## 3. prepack 定向（收口范围内「已通过项」复跑模板）

历史 PASS WITH GAP @ `prepack-8e3e3f24`；wave1 E3 须在 **当前 HEAD 镜像**上复验或显式声明 BLOCKED。

[`test-layers-and-release-gates.md`](../../../../../docs/governance/test-layers-and-release-gates.md) 登记命令：

```bash
baseline_image="${baseline_image:-$lucy_image}"   # 脚本要求双参；可同 digest
out_base="inbox/cav-wave1-$(date +%Y%m%d)"

# PP04-CAV-01 → P1-61 诊断停止／120s 探针／路径恢复
python3 scripts/uat/readyz-diagnostic-repro.py \
  --baseline-image "$baseline_image" --candidate-image "$lucy_image" \
  --out "$out_base/cav-01-verify-repair" --verify-repair --seconds 120

# PP04-CAV-02-fault → P1-63 真实 MySQL sleep + TERM + 同卷恢复
python3 scripts/uat/readyz-diagnostic-repro.py \
  --baseline-image "$baseline_image" --candidate-image "$lucy_image" \
  --out "$out_base/cav-02-fault" --assess-only

# PP04-CAV-02-control（无 FIFO 对照）
python3 scripts/uat/readyz-diagnostic-repro.py \
  --baseline-image "$baseline_image" --candidate-image "$lucy_image" \
  --out "$out_base/cav-02-control" --assess-only --no-fault
```

跑次摘要落 `docs/qa/uat/suites/core-availability/runs/2026-11-30-*.md`（本文件为 prep；执行后另开 **Run** 件）。

---

## 4. 各 Spec「最小 SC」分母（wave1 scoped；完整 F61–F69 **不在**本波盖章分母）

四份 Spec 同句：**prepack 定向已过项 + STD-01～05（含 STD-02 livez≤1000ms）+ 下表最小 SC**。下表从 Spec SC 矩阵 × 已有定向／STD 映射推导 E3 必核对项；**未跑＝NOT RUN**，历史 PASS WITH GAP **不**自动移算到 HEAD。

### 4.1 共享（四 REQ）

| 项 | 最小内容 | 主要跑法 | E2 携带 | E3 待办 |
|---|---|---|---|---|
| STD-01～05 | 全五项 | `core-availability-uat.py` formal | 校准 @ `8e3e3f24` PASS；正式 @ `8fe7cebc` **FAIL**（STD-02） | **HEAD 正式 30m**；STD-02 为盖章硬项 |
| prepack 定向 | CAV-01／02-fault／02-control | `readyz-diagnostic-repro.py` | 2026-11-22 PASS WITH GAP | **HEAD 三路复跑** |

### 4.2 P1-61／REQ-030-082

| SC |  scoped 最小意图 | 证据来源（历史） | E3 |
|---|---|---|---|
| SC-01 | 探针请求路径无文件/SQL/子进程 I/O | STD-02 分母 + CAV-01 样本 | 随 STD formal |
| SC-02 | 未就绪 503／就绪 200 | STD-01 预检 | 随 STD formal |
| SC-03／04 | stale/fresh／`data.status` 不变 | CAV-01 verify-repair；STD-04 | 随 STD-04 + 可选复跑 CAV-01 |
| SC-05 | 真实停止／单采集器 | repair + STD-04 | STD-04；完整 10-tick **非**本波分母 |
| SC-08 | 120s 容器内 livez/readyz p99/max | prepack CAV-01 | **HEAD `--verify-repair`** |
| *余量* | SC-06／07 撤权／代次、SC-09 全回归 | GAP-UAT-P1-61 | 登记观察，不挡 wave1 |

### 4.3 P1-62／REQ-030-083

| SC | scoped 最小意图 | 证据来源（历史） | E3 |
|---|---|---|---|
| SC-07 | 饱和窗外轻量 HTTP／纯 MCP 无重任务许可 | STD-03 合法 MCP 窗；导出局部 repro | **最弱链**：仅导出局部 PASS WITH GAP；E3 需 STD formal 窗内饱和旁证或具名 F62 最小夹具 |
| SC-08 | 429 + 恢复后同输入重试 | repro 局部 | 同上 |
| *余量* | SC-01～06 三类别≥80、许可关闭反例 | 完整 F62 | 非 wave1 分母 |

### 4.4 P1-63／REQ-030-084

| SC | scoped 最小意图 | 证据来源（历史） | E3 |
|---|---|---|---|
| SC-02 | DRAINING readyz503、livez200、health 语义 | STD 组合窗部分覆盖 | formal + CAV-02 |
| SC-03 | 真实 ~10s 在途查询 TERM 后成交一次 | prepack CAV-02-fault/control；repair | **HEAD assess-only 三轮** |
| SC-08 | 同卷恢复后 HTTP／纯 MCP 轻查询 | prepack + repair | **HEAD CAV-02** |
| *余量* | SC-01 百轮竞态、SC-04～07 长 SSE／grace | GAP-UAT-P1-63 | 非 wave1 分母 |

### 4.5 P1-69／REQ-030-090

| SC | scoped 最小意图 | 证据来源（历史） | E3 |
|---|---|---|---|
| SC-03 | 重载期 503 + 同 Token 纯 MCP 恢复 4/100 | STD-03（39 次合同拒绝恢复）@ `8fe7cebc` | **HEAD STD-03 列** |
| SC-01 | 屏障后无新 upstream（局部） | r6 directed core10 | 组件+r6 携带；完整 100 轮 **非**分母 |
| SC-04／05 | >20s 不 stop；60s 总截止子路径 | r6 core25 + 组件 | 携带；完整 deadline 矩阵 **非**分母 |
| *余量* | SC-06～12、1800s 正式组合 FAIL | r6-1800、GAP-UAT-P1-69 | 非 wave1 分母 |

---

## 5. E1 carry-forward（单元／组件；**不**代 UAT）

| 命令 | 日期 | 结果 |
|---|---|---|
| `cd webui && npx vitest run --maxWorkers=1 server/__tests__/probe-fast-path.test.ts server/__tests__/health-observability.test.ts` | 2026-11-30 | **4/4 PASS**（2 files，~1s） |

相关更广组件回归（可选，未在本 prep 执行）：[`test-layers-and-release-gates.md`](../../../../../docs/governance/test-layers-and-release-gates.md) 中 `memory-probe-diagnostics`／`heavy-work-capacity`／`process-drain` vitest 套件。

**明确**：E1 绿 **不能** 抵扣 STD-02 livez≤1000ms 或 Docker 最小 SC；**不**主张 STD 30min PASS。

---

## 6. E3 scoped S5 盖章 — 阻断与缺口清单

| # | 阻断／缺口 | 说明 |
|---|---|---|
| B1 | **STD 正式 30m 未在 HEAD 通过** | 最近正式档 STD-02 **FAIL**（livez max 1215.47 ms）；今日 **无** 新 livez 证据 |
| B2 | **冻结候选未绑定 wave1** | prepack／STD 证据锚在 `8e3e3f24`／`8fe7cebc`；E3 须同次 `git_sha` 镜像 + runs 件 |
| B3 | **prepack 定向未在 HEAD 复验** | 2026-11-22 定向不能单独盖章当前代码 |
| B4 | **P1-62 最小 SC 证据薄弱** | 仅导出局部；wave1 仍依赖 STD formal 饱和窗或补跑具名 F62 最小夹具 |
| B5 | **开发台仍为 S4**（四 Spec 头部） | scoped 收口需委托人 E3 跑次 + 收口记录；**不**改 `docs/backlog/README.md`／`docs/qa/uat/INDEX.md`（本 seat 约束） |
| B6 | **完整 F61–F63／F69／R-CAV** | Spec 明示非本波分母；保持 GAP 登记，不伪称整套件 PASS |
| B7 | **独立 verifier 归档** | formal 跑次须 `verify` 退出码、附件 `files.sha256`／`verdict.json` 可离线复算 |
| B8 | **资源窗口** | 与 IRR／scale demo 并行易污染 livez；须独占 `lucy-zb-*` 栈时段 |

**非阻断但须披露**：历史 r6 1800s 严格 FAIL 保留；KSCC 正式 FAIL 保留；出包 prepack ≠ 可上线。

---

## 7. E2 → E3 建议执行序（执行席位照抄）

1. 构建 `uat-cav-${sha:0:12}` + `preflight`
2. （可选）`calibration` 120s — 仅疏通测程
3. **`formal` 1800s** → `verify` → 归档 runs + inbox 原始目录
4. 同 digest：`readyz-diagnostic-repro` 三路定向
5. 汇总 SC 表 + 写 **Run**（非 prep）+ `docs/reviews/*-s5-closure-record`（若委托人授权盖章）

---

## 8. 本文件边界

- 仅文档 prep；**未**改运行代码、**未**改 INDEX／backlog、**未**跑 demo scale。
- **≠** UAT PASS；**≠** 功能合同收口；**≠** 可上线。