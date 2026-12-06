# S4→S5 共用镜像分批 UAT 编排 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | S4→S5 共用镜像分批 UAT 编排 |
| 文档类型 / 版本 | 编排 Plan／**v0.3** |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Auto |
| 委托人 | 已确认（2026-12-05 批准升级校正方案；**2026-12-06** 批准下波复用优先序） |
| 状态 | **B0＋B1＋B1b＋B4＋B2 lean 已完成**。下波（已批准）：**Phase 0→1→2＝Stack-S 串行 0159→0151→0162（B5 并入）** → **Phase 3a＝0143 隔离 2C／4Gi（独占）** → **Phase 3b∥3c＝Lane U 0170∥B2c 0191**（同 digest）。复用优先于并行。默认不改产品运行代码。≠ 可上线 |
| 授权边界 | 委托人 2026-12-05 明示授权从 B0 开工；同日再批合栈 v0.2；**2026-12-06** 再批：0162 并入 Stack-S 写窗末、0143 走隔离档、旁路仅 Phase 3 并行。允许：共享 digest 上分时串行 UAT、跑次落盘、INDEX／Spec 状态镜像。发现产品缺陷 → 停跑报障，修复须另获开发授权。**禁止** `--fresh`／`down -v` 作为常规同步；**禁止** Phase 1–2 与 3a 抢宿主计时／ensure／buildx |
| 验收 | 本批优先对象各自 INDEX 判定达套件关闭条件（或如实 GAP／BLOCKED）；全部跑次抄同一镜像 digest＋gitSha；可选 S5 收口另开记录 |
| 基于材料 | 2026-12-05 S4 盘点；同日合栈探查校正；[共享 Docker 分时先例](lucy-20261127-uat-closure-shared-docker-plan.md)；[分时收口先例](lucy-20261128-p184-p189-shared-image-timed-closure-plan.md)；[本机 demo 重建](../runbooks/deployment-docker.md#local-demo-rebuild)；[0.40 进度](../roadmap/lucy-20261204-lucy-0-40-roadmap-progress-checklist.md)；[0170 并行 S5](lucy-20261205-req0188-0189-0170-parallel-s5-closure-plan.md)；[v040 架构集成](lucy-20261203-v040-architecture-integration-plan.md) |
| 输出位置 | `docs/plans/lucy-20261205-s4-shared-image-batched-uat-plan.md` |

## 目标

对当前开发台 **S4｜待验收** 且依赖 Docker 的条目，**只构建一次共享候选镜像**，在宿主上**分批、分时、串行**跑 UAT，避免每条功能各打一镜像。UAT 绿 ≠ 自动 S5；S5 收口按条另写记录。

## 0. 与现值匹配的合栈方案（v0.2 批准口径）

委托人 2026-12-05 批准采用下列合栈，替代「每条各起一套 Docker」：

| 窗 | 栈形态 | 批次码 | 覆盖 REQ | 纪律 |
|---|---|---|---|---|
| **快赢** | 无强制重建 | **B4** | 0195／0168／0169（工程门禁）；0154／0153／0156／0158／0160（scale 已 PASS） | 只做 S5／台账；可不占 Docker |
| **窗 1a** | 本机 Demo：Stack-L → 原地 ensure → Stack-S | **B2 → B3＋B5并入** | B2 已关；B3 读臂：0159 → 0151；**0162 紧接同卷写窗（B5 并入）** | 同一 compose／卷；一次 scale ensure；计时臂禁并行 ensure；写少→写多 |
| **窗 1b** | 0170 隔离 lean | **Lane U**（并行 S5 Plan） | 0170 | **勿写共享 `55176` demo**；仅 Phase 3 与 B2c 并行；与 Stack-S／0143iso 写窗互斥 |
| **窗 1c** | `docker-compose.sqlite-demo.yml` 短窗 | **B2c** | 0191 | 独立卷／端口；Phase 3∥Lane U；端口避开 Demo／AOC／0143iso |
| **窗 1d** | ~~独立 B5 写窗~~ → **并入窗 1a Stack-S 末** | **B5→B3尾** | 0162 | **2026-12-06 裁定**：紧接 0151 后、同卷未复位前跑；BTO-02≥5k 不足则诚实 BLOCKED／另升档 |
| **窗 1e** | 隔离 Docker **2C／4Gi** 规模档 | **0143iso** | 0143 | **2026-12-06 裁定**：不复用共享 Stack-S；Phase 3a **宿主独占**（默认不与 3b／3c 并行） |
| **窗 2** | 隔离 split＋WAL＋target-3m／2C·4Gi | （架构集成 Plan） | 0171＋0161＋0172＋0173 | 宿主独占；与本编排 B2／B3 互斥 |
| **窗 3** | 隔离 CAV 候选（正式 30 min） | （另日） | 030-082／083／084／090 | 测量敏感；不占共享镜像主窗 |

**推荐日历优先级（2026-12-06 复用优先）：** Phase 0 钉 digest → Phase 1–2 窗 1a（0159→0151→0162）→ Phase 3a 窗 1e（0143iso 独占）→ Phase 3b∥3c 窗 1b＋1c。窗 2／3 另日历且宿主互斥。开批前可停闲置 compose（**保留 named volume**）。

## 开工前置

1. 委托人已明示本编排批次授权（v0.2＝已批准继续 B2＋／B4／B2c／B5；窗 2／3 另依各自 Plan）。
2. 本机 Docker builder／socket 可用；目标栈档位（lean／scale／target-10k／sqlite-demo）按批次预检。
3. 优先对象开发台已达 S4（或本表注明可跑例外）；测试台套件已登记（0192 冒烟可先登记或诚实 `not_registered` 边界）。

## 验收

本批优先对象各自 INDEX 判定达套件关闭条件（或如实 GAP／BLOCKED）；全部跑次抄同一镜像 digest＋gitSha；可选 S5 收口另开记录。

## Architecture

- **镜像一层**：冻结 tag `project-lucy:s4-uat-shared`（或等价）＝固定 `gitSha`＋`digest`；所有批次跑次元数据必须抄同一对身份。
- **栈两（至三）层复用同一镜像**：
  - **Stack-L**＝本机 demo lean（默认 compose，端口以当次为准，常为 WebUI `55176`／MCP `57881`）
  - **Stack-S**＝同一 compose 项目升到**规模档**（`uat:scale-baseline` ensure 退出 0；**不清卷**）
  - **Stack-T**＝隔离 compose 项目跑 **target-10k**（2C／4Gi；与 demo 卷隔离，仍挂同一镜像 digest）
- **旁路栈（同 digest 或等价实现镜像，不同 compose／卷）**：Lane U（0170）、sqlite-demo（0191）、target-3m 架构窗、CAV 正式档。
- **窗不可并行**：同一时刻宿主只跑一个批次；计时臂／规模 ensure／镜像构建互斥。
- **档位不得混判**：lean 绿不能冒充规模档；`target-3m` 不能冒充 `target-10k`；总册绿 ≠ 消费者 UAT PASS。

## Tech Stack

Docker Compose demo／隔离栈、`npm run demo:upgrade`、`uat:scale-baseline`／`target-10k` ensure／check、真实前台 Chrome、纯 MCP、`docs/qa/uat/INDEX.md`。

## Global Constraints

1. **主路径可用性优先**；合法用户／已授权 MCP 不得被本批夹具毁掉后无逃生。
2. 功能合同收口 ≠ UAT PASS ≠ 可上线；波次 2／3 绿 ≠ 0.40 核心完成。
3. 默认 **保留 named volume**（账号、ACL、audit、已有规模水位）；未明示不得 `--fresh`。
4. 重建交付须独立核对：新镜像 ID、Docker healthy、health 真实 ready、主机／镜像／容器一致、原卷保留。
5. WebUI 面必须真实前台浏览器＋计时与 API 分列；纯 MCP 套件不强制浏览器。
6. 本机脚本兼容 stock macOS bash 3.2。
7. 登录本机 demo 用桌面凭据文件（规则只写路径，不复述密码）。
8. 缺陷不 inline 修产品代码；停跑 → Debugger／另授权。

---

## 1. 范围

### 1.1 本编排优先批次（共用镜像必跑）

| 批次 | REQ | 套件 | 栈 | INDEX 现值 | 备注 |
|---|---|---|---|---|---|
| **B0** | — | 镜像冻结＋R0 | L→（可选）S／T | — | **DONE**；digest 见 `inbox/20261205-s4-uat-shared-image.md` |
| **B1** | **0186** | `UAT-SUITE-TARGET-10K-SCALE-BASELINE` | **Stack-T** | **PASS** | **DONE** |
| **B1b** | **0187** | `UAT-SUITE-B-TIER-JOURNEY-UX-REVALIDATION` | **Stack-T** | **PASS**（[B1b](../qa/uat/suites/b-tier-journey-ux-revalidation/runs/2026-12-05-cursor-b1b-btj.md)） | **DONE**；总册≠消费者 PASS |
| **B2** | **0183** | `UAT-SUITE-MCP-DETAIL-FILTER-REF` | **Stack-L** | NOT PASS | B2＋[isolate](../qa/uat/suites/mcp-detail-grain-filter-ref/runs/2026-12-06-cursor-dfr-isolate.md)（PASS 15／BLOCKED 2／PARTIAL 3）；G05／G08 仍 BLOCKED |
| **B2** | **0192**（可选挂靠） | 双档 MCP limit 冒烟 | **Stack-L** | `not_registered`／边界 | [边界](../inbox/req0192-b2-dual-tier-smoke.md)；interactive `limitCapped` pass；integration **BLOCKED-for-token** |
| **B2** | **0146** | `UAT-SUITE-WEBUI-PAGE-TREND` | **Stack-L** | NOT PASS | [B2 重确认](../qa/uat/suites/webui-page-trend/runs/2026-12-05-cursor-b2-wpt.md)；02 拒脏 PASS、晋升 **BLOCKED** dirty |
| **B2** | **0167** | `UAT-SUITE-DISCOVERY-WEBUI-SWITCH` | **Stack-L** | BLOCKED | [DWS-12](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-05-cursor-b2-dws12.md)；`live-schemas` 显式 0 未闭合 |
| **—** | **0170** | `UAT-SUITE-ENTERPRISE-AOC-ROLES` | **隔离 lean（Lane U）** | NOT PASS | **不在 Demo B2 执行**；主轨＝[并行 S5 Plan](lucy-20261205-req0188-0189-0170-parallel-s5-closure-plan.md) |
| **B2c** | **0191** | `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP` | **sqlite-demo compose** | NOT RUN | 独立短窗；同候选镜像可挂载，不清主 demo 卷 |
| **B3** | **0159** | `UAT-SUITE-ADMIN-USAGE-ENTER-PERF` | **Stack-S** | **PASS**（uep-r2） | 冷 miss 网络 p50=1506／浏览器 p50=1427；≥500 Agent |
| **B3** | **0151** | `UAT-SUITE-ROLE-OVERVIEW-LIGHT` | **Stack-S** | FAIL | r3：ROL-06；ROL-08 已过；连接 ≥8 |
| **B3** | **0143** | `UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS` | **Stack-S** | BLOCKED | 补完整矩阵；与读性能臂**分时** |
| **B5** | **0162** | `UAT-SUITE-BULK-TABLE-ONBOARD` | scale 或 **target-3m** 写窗 | NOT RUN | **不**并入 B3 无复位同卷；BTO-02 水位不足则诚实 BLOCKED |
| **B4** | **0154／0153／0156／0158／0160** | （无强制重跑） | — | 均 **PASS** | **只做 S5 收口台账**；另含 0195／0168／0169 工程出口评估 |

### 1.2 本编排明确不做／另窗（仍遵守宿主互斥）

| 对象 | 原因 |
|---|---|
| REQ-030-099／090／082／083／084（老账完整矩阵／CAV 正式档） | 测量敏感或矩阵巨大；**窗 3** 另日隔离候选 |
| REQ-0185 | 重建工具链；无产品 UAT 套件出口（可与工程快赢同批评估，不占 Demo 写窗） |
| 波次 1 架构四套（0171–0173／0161） | **窗 2**＝[0.40 集成 Plan](lucy-20261203-v040-architecture-integration-plan.md)；避免与 B2／B3 抢宿主 |
| 任何客户 amd64／K8s 出包 | 本编排只对齐本机 Docker |

---

## 2. 共用镜像设计

### 2.1 冻结步骤（B0）

| 步骤 | 动作 | 验证 |
|---|---|---|
| M0 | 磁盘余量：Build Cache／悬空层可 prune；可用空间建议 ≥40 GB | `docker system df`；不足先治理 |
| M1 | 选定工作树：优先干净 HEAD；若仅文档 dirty，跑次元数据**如实写 dirty 范围** | `git rev-parse HEAD`；`git status -sb` |
| M2 | `npm run demo:upgrade`（**无** `--fresh`；保留卷） | 新镜像 ID ≠ 旧；healthy；health 真实 ready；原卷保留 |
| M3 | 给候选打 tag：`docker tag <new_id> project-lucy:s4-uat-shared`（名称可按宿主惯例微调，但全文统一） | `docker image inspect` 得 **digest** |
| M4 | 记录 `inbox/20261205-s4-uat-shared-image.md`：gitSha、digest、imageId、WebUI／MCP 实测端口、volume 名、构建耗时 | 后续所有 runs 引用该文件 |

默认地址（以当次容器为准）：WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp`。

### 2.2 「共用」边界（必须遵守）

| 共用什么 | 不共用什么 |
|---|---|
| 同一镜像 digest／gitSha | 不可跨档位复用判定（lean↔scale↔10k） |
| 同宿主分时串行 | 不可并行第二套 UAT／buildx／大规模 ensure |
| Stack-L 上多条 lean 套件串行 | 重写套件不在 Demo B2（0170→Lane U；0162→B5）；0143 在 B3 末且分时；污染后 R0／再 ensure |
| Stack-T 挂同一镜像 | 不可把 target-10k 夹具写进 demo 主卷冒充 10k |
| Stack-S 在 demo 卷 ensure 规模 | 不可在 ensure 进行中跑浏览器计时臂 |

### 2.3 栈切换口令

```text
Stack-L  →  demo compose 已 up；uat:scale-baseline 不必为绿；lean 套件可跑
Stack-S  →  同一 demo 镜像；npm run uat:scale-baseline（或套件要求的 ensure）退出 0 后再跑规模套件
Stack-T  →  隔离项目（建议名 lucy-s4-target10k）+ 2C/4Gi override；image= s4-uat-shared；ensure/check --profile target-10k
回切      →  停当前批次负载；下一档 R0（health／MCP／夹具水位）后再开跑
```

---

## 3. 分批执行日历

原则：**B0 → B1 → B1b →（B4 可随时穿插）→ B2 → B3 → B2c → B5**；窗 2／窗 3 另日历但宿主互斥。任一批 FAIL／产品缺陷 → 该条停、记跑次、不阻塞无关下一批（除非共享夹具已毁，则先复位）。

### Batch B0 — 镜像冻结（约 0.5–1.5 h，冷构建另计）

- [x] M0–M4 完成；`inbox/20261205-s4-uat-shared-image.md` 落盘（imageId `sha256:00f42ecf…5665e0`；gitSha `fbde2b25…` dirty）
- [x] Demo R0：真实 ready＋`lucy_catalog` 已认证成功；未认证 MCP 401；兼容 hook 因 ready 预算 124 **SKIPPED**
- [x] 宣布「共享候选已冻结」；之后本编排禁止无记录换镜像

### Batch B1 — 规模闸 0186（Stack-T，约 2–4 h）

- [x] 隔离栈 up，挂 `s4-uat-shared`，资源 **2C／4Gi**（项目 `lucy-s4-target10k`；端口 55476／57981／53406）
- [x] `ensure` → `check --profile target-10k`；退出码与水位写入跑次
- [x] 套件必做臂 T10K-R0／01–06 **PASS**（T10K-07 SKIPPED）；[跑次](../qa/uat/suites/target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md)
- [x] INDEX 更新为 **PASS**；digest＝B0
- [x] **出口门禁**：check＝0 → **B1b 可开**（须另授权）

### Batch B1b — 体验总册 0187（Stack-T，约 1–2 h）

- [x] 确认 0186 check＝0 仍成立（同栈同 digest）
- [x] 跑 `b-tier-journey-ux-revalidation` preflight／编排臂；BTJ-R0／01–04 PASS；对抗 lean 非零；**不**把总册绿写成消费者 PASS — [跑次](../qa/uat/suites/b-tier-journey-ux-revalidation/runs/2026-12-05-cursor-b1b-btj.md)
- [x] INDEX 更新为 **PASS**；注明前置 0186 跑次链接

### Batch B2 — lean 语义／开关／趋势（Stack-L Demo，串行，约 3–5 h）

建议顺序（写少→写多；**不含 0170**）：

| 序 | REQ | 动作 | 停跑条件 |
|---|---|---|---|
| 2.1 | **0183** | ~~补齐 MCP 明细 20 SC 必做臂~~ **B2＋isolate lean（仍 NOT PASS）** — [isolate](../qa/uat/suites/mcp-detail-grain-filter-ref/runs/2026-12-06-cursor-dfr-isolate.md)；G05／G08 待 Debugger | 产品回归 → Debugger |
| 2.2 | **0192**（可选） | ~~双档 limit 冒烟~~ **边界已记** — [inbox](../inbox/req0192-b2-dual-tier-smoke.md) | 不挡后续 |
| 2.3 | **0146** | ~~dirty 重确认~~ **NOT PASS** — [跑次](../qa/uat/suites/webui-page-trend/runs/2026-12-05-cursor-b2-wpt.md) | 脏树不得主张 PASS |
| 2.4 | **0167** | ~~DWS-12~~ **BLOCKED** — [跑次](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-05-cursor-b2-dws12.md) | 不扩范围改产品 |

每条：具名 `runs/<date>-…`；抄 B0 digest／gitSha；更新 INDEX。  
**0170**：见 [并行 S5 Plan Lane U](lucy-20261205-req0188-0189-0170-parallel-s5-closure-plan.md)；B3 前若 Lane U 写过共享资源，对本机 Demo 做一次 R0／health 确认即可。

### Batch B3＋B5并入 — Stack-S 串行（Phase 1–2，约 5–8 h）

- [x] **Phase 0**：冻结共享 digest D（`sha256:467d92300beabe4c219964238c2fc8309c83e3814a812a464116ebb8a5c1a48c`）；本波禁止中途 rebuild 换 digest
- [x] **Phase 1**：同镜像规模档 `uat:scale-baseline` 退出 0（Agent 565／活跃 555；满足 0159 下限；0151／0162 水位另核）
- [x] **0159** 重验（含 UEP-05 冷 miss）；浏览器与 API 分列 → **PASS**（[uep-r2](../qa/uat/suites/admin-usage-enter-perf/runs/2026-12-06-cursor-uep-r2/report.md)）
- [x] **0151** 重验（[rol-r3](../qa/uat/suites/role-overview-light/runs/2026-12-06-cursor-rol-r3/report.md)）：ROL-08 **PASS**（p50=251）；套件仍 **FAIL**（ROL-06 落稳 p50=836＞800）；连接 12；同栈未 down
- [ ] **Phase 2／0162（B5 并入）**：紧接 0151 后、**同卷未复位**前跑 bulk onboard；BTO-02≥5k 不足 → 诚实 BLOCKED，不把 §1 scale 冒充 5k／B 档 8k+
- [ ] 任一条计时／写臂期间：禁止 buildx、禁止并行 ensure、禁止第二浏览器压测；**禁止**此时起 Lane U／sqlite／0143iso
- [ ] **0143 不在 Stack-S**：见下「0143iso」

### Batch 0143iso — 隔离 2C／4Gi（Phase 3a，宿主独占，约 2–4 h）

- [ ] 新 compose 项目＋卷；挂同一 digest D；资源 **2C／4Gi**；补完整矩阵
- [ ] 默认**不**与 Phase 3b／3c 并行（复用宿主稳态优先于并行）
- [ ] 与 Stack-S 分时：Phase 2 结束后再开；可保留 Stack-S 但不在其上跑 0143

### Batch B2c — SQLite 全链路短窗（Phase 3c，约 1–3 h）

- [ ] 使用 `deploy/compose/docker-compose.sqlite-demo.yml`；独立卷；端口避开 Demo／AOC／0143iso
- [ ] 挂同一 digest D；跑前台＋MCP 必做臂
- [ ] **可与 Lane U（3b）并行**；默认等 Phase 3a 结束（除非委托人显式允许三栈并行）

### Batch B5 — 0162（已并入 B3 尾；本小节仅留历史入口）

- [x] **2026-12-06 裁定**：不再单独开窗 1d；执行见「B3＋B5并入」Phase 2
- [ ] 若同卷水位不足且须 target-3m：另开升档短窗（仍抄 digest D），跑完再记 INDEX

### Batch B4 — 快赢 S5／工程台账（约 0.5–2 h，无强制重建；可随时穿插）

- [x] **0154／0153／0156／0158／0160**：各写 S5 收口记录＋Spec／池／e2e-ledger／INDEX 备注同码 → **S5.func**（2026-12-05；未重跑 UAT）
- [x] **0195／0168／0169**：工程出口评估 → 常青池 **S5**（[出口](../reviews/2026-12-05-b4-engineering-gate-exit.md)；`pm:gaps:test` 绿）
- [ ] 可选：0186／0187 合同收口另开记录（总册／规模闸 ≠ 消费者 PASS／可上线）
- [x] 本批结果已写入收口记录＋e2e-ledger 变更行；不宣称可上线

---

## 4. 委托人裁定点（不裁则走默认）

| # | 事项 | 默认 |
|---|---|---|
| D1 | 本编排是否开工（冻结共享镜像＋分批 UAT） | **已确认（2026-12-05）**：授权从 B0 开始；镜像卡见 `inbox/20261205-s4-uat-shared-image.md` |
| D2 | B0 工作树允许「仅文档 dirty」还是必须干净 | 优先干净；0146 晋升臂强制干净 |
| D3 | Stack-T 项目名／端口映射 | `lucy-s4-target10k`；端口避开 55176／57881 |
| D4 | 0167 缺目录夹具时 | 保持 BLOCKED，不挡 B2 其他条、不挡 B3 |
| D5 | 0154／0153／0156／0158／0160 是否同批升 S5 | **已批准可做台账**（B4）；不强制重跑 UAT |
| D6 | 产品缺陷修复是否插入本窗 | **否**；另授权另窗；共享 digest 保持不变直至显式「作废候选」 |
| D7 | 合栈校正方案（v0.2） | **已批准（2026-12-05）**：0170→Lane U；0191→B2c；0162→B5；0192 可挂 B2；窗 2／3 另轨 |
| D8 | 0162 是否并入 Stack-S 写窗末 | **已批准（2026-12-06）**：**并入**（复用优先）；BTO 不足则诚实 BLOCKED |
| D9 | 0143 同栈 vs 隔离 2C／4Gi | **已批准（2026-12-06）**：**隔离**；Phase 3a 宿主独占 |
| D10 | 下波并行闸 | **已批准（2026-12-06）**：Phase 1–2 禁止旁路并行；Phase 3b∥3c 可并行；3a 默不同跑 |

---

## 5. 跑次与台账模板

每条跑次 md 至少含：

```text
sharedImageTag: project-lucy:s4-uat-shared
gitSha: <40hex>
imageDigest: sha256:...
stack: L | S | T
ports: webui=... mcp=...
batch: B0|B1|B1b|B2|B3|B4
suite: ...
verdict: PASS|FAIL|BLOCKED|NOT PASS|...
```

编排结束汇总表（填进 inbox／review）：

| REQ | Batch | Stack | Verdict | →S5? | 备注 |
|---|---|---|---|---|---|
| 0186 | B1 | T | **PASS** | 可选台账 | [跑次](../qa/uat/suites/target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md) |
| 0187 | B1b | T | **PASS** | 可选台账（≠消费者） | [跑次](../qa/uat/suites/b-tier-journey-ux-revalidation/runs/2026-12-05-cursor-b1b-btj.md) |
| 0183 | B2＋isolate | L | **NOT PASS** | 否 | [isolate](../qa/uat/suites/mcp-detail-grain-filter-ref/runs/2026-12-06-cursor-dfr-isolate.md) PASS 15／BLOCKED 2；镜像 467d923… |
| 0192 | B2（可选） | L | **PARTIAL**／`not_registered` | 否 | [边界](../inbox/req0192-b2-dual-tier-smoke.md)；仅 interactive cap |
| 0146 | B2＋isolate seed | L | **PASS** | 否（≠S5） | [lean isolate seed](../qa/uat/suites/webui-page-trend/runs/2026-12-05-cursor-wpt-lean-isolate-seed.md) |
| 0167 | B2 | L | **BLOCKED** | 否 | [跑次](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-05-cursor-b2-dws12.md) |
| 0159 | B3 Phase1 | S | **PASS** | 否（仍 S4） | [uep-r2](../qa/uat/suites/admin-usage-enter-perf/runs/2026-12-06-cursor-uep-r2/report.md) |
| 0151 | B3 Phase1 | S | | | 紧接 0159 |
| 0162 | B5→B3尾 | S 同卷 | | | **2026-12-06 并入** |
| 0143 | 0143iso Phase3a | 隔离 2C／4Gi | | | **2026-12-06 隔离独占** |
| 0170 | Lane U Phase3b | 隔离 lean | NOT PASS | [phase3b](../qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/2026-12-06-cursor-aoc-phase3b/report.md)：17 PASS；12／18 仍 BLOCKED | 可∥0191；禁 `55176`；未对齐 digest D |
| 0191 | B2c Phase3c | sqlite-demo | | | 可∥0170 |
| 0154／0153／0156／0158／0160 | B4 | — | PASS（已有） | **S5.func** | 收口 2026-12-05 |
| 0195／0168／0169 | B4 | — | 工程出口 | **S5** | [出口](../reviews/2026-12-05-b4-engineering-gate-exit.md) |

---

## 6. 风险与回退

| 风险 | 缓解 |
|---|---|
| 每条各打镜像浪费时间 | B0 单次冻结；禁止批次中偷换 imageId |
| lean 写套件污染规模水位 | Demo B2 已不含 0170；B3 前 ensure／R0；0162 并入 Stack-S 末（写后按需复位） |
| 0170／0191 端口与 Demo 冲突 | Lane U／sqlite-demo 独立项目；避开 `55176`／已占用映射 |
| 10k 夹具写进 demo 卷 | Stack-T 强制隔离项目＋独立 volume |
| 计时被 buildx／并行 UAT 毁掉 | 批次互斥；开跑前登记宿主负载快照；可停闲置栈腾容量 |
| dirty 树导致 0146 永不 PASS | D2；晋升臂单独要求干净提交点 |
| 误用 `--fresh` 清账号 | 本 Plan 全局禁止；入口只用 `demo:upgrade` |
| 把 NOT RUN／BLOCKED 写成 S5 | 收口须 SC／套件关闭条件＋收口记录；INDEX 先行 |
| 窗 2／B2 同宿主并行 | 明确互斥；日历错峰 |

回退：作废候选时在 inbox 镜像卡标注 `REVOKED`＋原因；已跑次保留为历史，不删除。

---

## 7. 完成定义（本编排本身）

1. B0 镜像卡存在且被本批所有新跑次引用。
2. B1／B1b／B2／B3／B2c／B5 凡开跑者均有具名 runs＋INDEX 更新（含诚实 FAIL／BLOCKED）。
3. 未开跑者在汇总表标 `SKIPPED`／原因（资源／前置／裁定）。
4. 无「可上线」主张；0187 无消费者 PASS 冒充。
5. 产品代码无未授权修改。
6. v0.2 合栈边界被遵守：0170≠Demo B2；0191＝B2c；0162＝B5。

---

## 8. 与既有计划关系

- 继承 [2026-11-27 共享 Docker 分时](lucy-20261127-uat-closure-shared-docker-plan.md) 的 L0／L1／规模分层思想；**对象表换成 2026-12-05 S4 清单**。
- 不替代各 REQ 自己的 Spec／UAT Plan；本文件只编排**共享镜像＋批次窗**。
- 0.40 波次 1 架构集成仍以 [v040 architecture integration](lucy-20261203-v040-architecture-integration-plan.md) 为准；本编排让路于其正式独占窗（若冲突，委托人裁 D1 改期）。
- 0170 执行与收口以 [并行 S5 Plan](lucy-20261205-req0188-0189-0170-parallel-s5-closure-plan.md) Lane U 为准。

---

## 9. 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-12-05 | 初稿；B0 授权开工 |
| v0.2 | 2026-12-05 | 委托人批准升级与现值匹配的合栈方案：§0 三窗＋快赢；Demo B2 去掉 0170；增 B2c（0191）／B5（0162）；B4 扩至五条已 PASS＋工程门禁；D5／D7 裁定落盘 |
| v0.2+B4 | 2026-12-05 | 开跑第一批＝B4：五条性能 → S5.func；三条工程 → S5；编排状态勾选 B4 DONE |
| v0.3 | 2026-12-06 | 委托人批准下波复用优先序：0162 并入 Stack-S（0159→0151→0162）；0143＝隔离 2C／4Gi 独占；Phase 3b∥3c＝0170∥0191；D8–D10 落盘 |
