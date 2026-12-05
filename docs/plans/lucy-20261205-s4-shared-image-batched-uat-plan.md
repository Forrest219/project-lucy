# S4→S5 共用镜像分批 UAT 编排 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | S4→S5 共用镜像分批 UAT 编排 |
| 文档类型 / 版本 | 编排 Plan／**v0.1** |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Auto |
| 委托人 | 待确认开工 |
| 状态 | **B0＋B1＋B1b 已完成（2026-12-05）**。共享候选已冻结；0186／0187 测试台 PASS。下批 B2＝lean。默认不改产品运行代码。≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 委托人 2026-12-05 明示授权 **从 B0 开工**。允许共享候选镜像构建、分时串行 UAT、跑次落盘与 INDEX／Spec 状态镜像。发现产品缺陷 → 停跑报障，修复须另获开发授权。**禁止** `--fresh`／`down -v` 作为常规同步方式。B1+ 须另获批次授权或明示继续 |
| 验收 | 本批优先对象各自 INDEX 判定达套件关闭条件（或如实 GAP／BLOCKED）；全部跑次抄同一镜像 digest＋gitSha；可选 S5 收口另开记录 |
| 基于材料 | 2026-12-05 S4 盘点；[共享 Docker 分时先例](lucy-20261127-uat-closure-shared-docker-plan.md)；[分时收口先例](lucy-20261128-p184-p189-shared-image-timed-closure-plan.md)；[本机 demo 重建](../runbooks/deployment-docker.md#local-demo-rebuild)；[0.40 进度](../roadmap/lucy-20261204-lucy-0-40-roadmap-progress-checklist.md) |
| 输出位置 | `docs/plans/lucy-20261205-s4-shared-image-batched-uat-plan.md` |

## 目标

对当前开发台 **S4｜待验收** 且依赖 Docker 的条目，**只构建一次共享候选镜像**，在宿主上**分批、分时、串行**跑 UAT，避免每条功能各打一镜像。UAT 绿 ≠ 自动 S5；S5 收口按条另写记录。

## 开工前置

1. 委托人已明示本编排批次授权（或明示继续 B1+）。
2. 本机 Docker builder／socket 可用；目标栈档位（lean／scale／target-10k）按批次预检。
3. 优先对象开发台已达 S4（或本表注明可跑例外）；测试台套件已登记。

## 验收

本批优先对象各自 INDEX 判定达套件关闭条件（或如实 GAP／BLOCKED）；全部跑次抄同一镜像 digest＋gitSha；可选 S5 收口另开记录。

## Architecture

- **镜像一层**：冻结 tag `project-lucy:s4-uat-shared`（或等价）＝固定 `gitSha`＋`digest`；所有批次跑次元数据必须抄同一对身份。
- **栈两（至三）层复用同一镜像**：
  - **Stack-L**＝本机 demo lean（默认 compose，端口以当次为准，常为 WebUI `55176`／MCP `57881`）
  - **Stack-S**＝同一 compose 项目升到**规模档**（`uat:scale-baseline` ensure 退出 0；**不清卷**）
  - **Stack-T**＝隔离 compose 项目跑 **target-10k**（2C／4Gi；与 demo 卷隔离，仍挂同一镜像 digest）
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
| **B0** | — | 镜像冻结＋R0 | L→（可选）S／T | — | 一次构建；抄 digest |
| **B1** | **0186** | `UAT-SUITE-TARGET-10K-SCALE-BASELINE` | **Stack-T** | NOT RUN | 0.40 规模闸；Task 7 |
| **B1b** | **0187** | `UAT-SUITE-B-TIER-JOURNEY-UX-REVALIDATION` | **Stack-T** | **PASS**（[B1b](../qa/uat/suites/b-tier-journey-ux-revalidation/runs/2026-12-05-cursor-b1b-btj.md)） | 前置 0186 check＝0；总册≠消费者 PASS |
| **B2** | **0170** | `UAT-SUITE-ENTERPRISE-AOC-ROLES` | **Stack-L** | NOT PASS | **执行主轨改挂** [并行 S5 收口 Plan](lucy-20261205-req0188-0189-0170-parallel-s5-closure-plan.md) **Lane U**；本表仅保留交叉引用，避免双窗抢跑 |
| **B2** | **0183** | `UAT-SUITE-MCP-DETAIL-FILTER-REF` | **Stack-L** | NOT PASS | 纯 MCP；补齐 20 SC 必做臂 |
| **B2** | **0167** | `UAT-SUITE-DISCOVERY-WEBUI-SWITCH` | **Stack-L** | BLOCKED | 仅补 DWS-12；夹具不足则保持 BLOCKED |
| **B2** | **0146** | `UAT-SUITE-WEBUI-PAGE-TREND` | **Stack-L** | NOT PASS | 须**干净工作树**才能晋升 baseline；dirty 则本批只记 BLOCKED 原因 |
| **B3** | **0159** | `UAT-SUITE-ADMIN-USAGE-ENTER-PERF` | **Stack-S** | FAIL | 重验 UEP-05；≥500 Agent |
| **B3** | **0151** | `UAT-SUITE-ROLE-OVERVIEW-LIGHT` | **Stack-S** | FAIL | ROL-08；连接 ≥8 |
| **B3** | **0143** | `UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS` | **Stack-S** | BLOCKED | 补完整矩阵；写路径与读性能臂分时 |
| **B4** | **0154** | （无强制重跑） | — | PASS | **只做 S5 收口台账**，不占构建窗 |

### 1.2 本编排明确不做（另窗／另日）

| 对象 | 原因 |
|---|---|
| REQ-030-099／090／082／083／084（老账完整矩阵） | 测量敏感或矩阵巨大；不占用本共享镜像主窗 |
| REQ-0185／0168／0169 | 工程门禁／重建工具，无产品 UAT 套件出口 |
| 波次 1 架构四套（0171–0173／0161） | 另有 0.40 集成 Plan；避免与本批抢宿主 |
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
| Stack-L 上多条 lean 套件串行 | 写路径套件（0170／0143）跑完若污染 ACL／角色，下一条前做 R0 或最小复位 |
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

原则：**B0 → B1 → B1b → B2 → B3 → B4**；任一批 FAIL／产品缺陷 → 该条停、记跑次、不阻塞无关下一批（除非共享夹具已毁，则先复位）。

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

### Batch B2 — lean 语义／开关／趋势（Stack-L，串行，约 3–5 h）

建议顺序（写少→写多，降低复位成本）：

| 序 | REQ | 动作 | 停跑条件 |
|---|---|---|---|
| 2.1 | **0183** | 补齐 MCP 明细 20 SC 必做臂 | 产品回归 → Debugger |
| 2.2 | **0146** | 工作树干净则重跑 WPT 晋升；仍 dirty 则记 BLOCKED | 脏树不得主张 PASS |
| 2.3 | **0167** | 仅攻 DWS-12 显式 0 计数；缺真实目录夹具 → 保持 BLOCKED | 不扩范围改产品 |
| 2.4 | **0170** | 全套 enterprise AOC（浏览器七路由＋纯 MCP） | 写后做最小 R0，供 B3 前确认 |

每条：具名 `runs/<date>-…`；抄 B0 digest／gitSha；更新 INDEX。

### Batch B3 — 规模档性能／写入（Stack-S，串行，约 4–6 h）

- [ ] 同镜像 ensure 规模档退出 0（Agent／表／连接水位满足各套件下限）
- [ ] **0159** 重验（含 UEP-05 冷 miss）；浏览器与 API 分列
- [ ] **0151** 重验 ROL-08；连接 ≥8
- [ ] **0143** 补矩阵（与 0159／0151 **分时**；禁止与写入臂并行计时）
- [ ] 任一条计时臂期间：禁止 buildx、禁止并行 ensure、禁止第二浏览器压测

### Batch B4 — 已 PASS 的 S5 台账（约 0.5–1 h，无强制重建）

- [ ] **0154**：UAT 已 PASS → 写 S5 收口记录＋Spec／池／e2e-ledger 同码镜像（若委托人批准收口）
- [ ] 汇总本编排结果表（见 §5）写入 `inbox/` 或 reviews；不宣称可上线

---

## 4. 委托人裁定点（不裁则走默认）

| # | 事项 | 默认 |
|---|---|---|
| D1 | 本编排是否开工（冻结共享镜像＋分批 UAT） | **已确认（2026-12-05）**：授权从 B0 开始；镜像卡见 `inbox/20261205-s4-uat-shared-image.md` |
| D2 | B0 工作树允许「仅文档 dirty」还是必须干净 | 优先干净；0146 晋升臂强制干净 |
| D3 | Stack-T 项目名／端口映射 | `lucy-s4-target10k`；端口避开 55176／57881 |
| D4 | 0167 缺目录夹具时 | 保持 BLOCKED，不挡 B2 其他条、不挡 B3 |
| D5 | 0154 是否同批升 S5 | 默认可做台账；不重跑 UAT |
| D6 | 产品缺陷修复是否插入本窗 | **否**；另授权另窗；共享 digest 保持不变直至显式「作废候选」 |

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
| 0186 | B1 | T | **PASS** | 否（开发台仍 S4） | [跑次](../qa/uat/suites/target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md) |
| 0187 | B1b | T | **PASS** | 否（总册≠消费者；开发台仍 S4） | [跑次](../qa/uat/suites/b-tier-journey-ux-revalidation/runs/2026-12-05-cursor-b1b-btj.md) |
| 0183 | B2 | L | | | |
| 0146 | B2 | L | | | |
| 0167 | B2 | L | | | |
| 0170 | B2 | L | | | |
| 0159 | B3 | S | | | |
| 0151 | B3 | S | | | |
| 0143 | B3 | S | | | |
| 0154 | B4 | — | PASS（已有） | 台账 | |

---

## 6. 风险与回退

| 风险 | 缓解 |
|---|---|
| 每条各打镜像浪费时间 | B0 单次冻结；禁止批次中偷换 imageId |
| lean 写套件污染规模水位 | B2 写多条放最后；B3 前重新 ensure／R0 |
| 10k 夹具写进 demo 卷 | Stack-T 强制隔离项目＋独立 volume |
| 计时被 buildx／并行 UAT 毁掉 | 批次互斥；开跑前登记宿主负载快照 |
| dirty 树导致 0146 永不 PASS | D2；晋升臂单独要求干净提交点 |
| 误用 `--fresh` 清账号 | 本 Plan 全局禁止；入口只用 `demo:upgrade` |
| 把 NOT RUN／BLOCKED 写成 S5 | 收口须 SC／套件关闭条件＋收口记录；INDEX 先行 |

回退：作废候选时在 inbox 镜像卡标注 `REVOKED`＋原因；已跑次保留为历史，不删除。

---

## 7. 完成定义（本编排本身）

1. B0 镜像卡存在且被本批所有新跑次引用。
2. B1／B1b／B2／B3 凡开跑者均有具名 runs＋INDEX 更新（含诚实 FAIL／BLOCKED）。
3. 未开跑者在汇总表标 `SKIPPED`／原因（资源／前置／裁定）。
4. 无「可上线」主张；0187 无消费者 PASS 冒充。
5. 产品代码无未授权修改。

---

## 8. 与既有计划关系

- 继承 [2026-11-27 共享 Docker 分时](lucy-20261127-uat-closure-shared-docker-plan.md) 的 L0／L1／规模分层思想；**对象表换成 2026-12-05 S4 清单**。
- 不替代各 REQ 自己的 Spec／UAT Plan；本文件只编排**共享镜像＋批次窗**。
- 0.40 波次 1 架构集成仍以 [v040 architecture integration](lucy-20261203-v040-architecture-integration-plan.md) 为准；本编排让路于其正式独占窗（若冲突，委托人裁 D1 改期）。
