# lucy-v0.40｜S2／S3／S4 依赖闭合 · 作战进度板

| 字段 | 内容 |
|---|---|
| 角色 | **连续作战的活进度**（本文件改状态）；合同编排见 [Taskboard v1.1 定稿](lucy-20261203-s2-s3-s4-dependency-taskboard.md) |
| 状态 | 作战进度板生效中（2026-12-06）。改本表 ≠ Spec 阶段升格 ≠ UAT PASS ≠ 功能合同收口 ≠ 可上线 |
| 授权边界 | 沿用 Taskboard／委托人已记载的 R2／R3／R4 开发授权；本板不新授开发授权，不改变各 Spec 阶段 |
| 验收 | 门禁勾选须带证据路径；开发台／测试台现值仍以 Spec 头部与 [UAT INDEX](../qa/uat/INDEX.md) 为准 |
| 更新日期 | 2026-12-06 |
| 当前焦点 | **G-DAY0 最终共享候选 Day-0 已 PASS**（候选 `750f43bc`；INDEX 与 CDP 套件行有证据：[G-DAY0 最终候选 Day-0](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-final/report.md)）；**G-SUITE-CDP／LCR／WRC／RWD 仍 FAIL／BLOCKED**，根因同一：宽 Role 展开触发 `rss-replace`。0172 v1.1 升级处置（预览摘要化／切片让出）待另行确权；**CDP-01** 因 access-guard 同步未恢复仍 **BLOCKED**（[预检](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-cdp01-inject/report.md)）。≠ UAT PASS；≠ 功能合同收口 |
| 调度合同 | 见 **§5 多批多 Agent 计划**。主会话＝全局调度＋进度板＋每轮开发与第一轮 CR／修正；Codex＝第二轮 CR＋兜底修正＋定稿；定稿后再开下一 R 批次 |
| 授权记录 | 委托人 2026-12-04：**授权开启 R2、R3、R4 开发落地**；按计划分批执行；每 R 结束后 commit 再开下一批。含主列车 0161／0171／0172／0173，以及 **R4＝0170／概念**运行开发。0165／012x／0175–0179 仍各依自身授权／终稿，不因本条自动获准。历史 Batch 4 文档波已 DONE。**同日另批：批准下一步计划**＝T08／N-01→FENCE／WRITE→172-W2→R2 commit。**同日再批开工**：连接围栏生产持有＋T07·T08 取证冲三门禁。**同日出口授权**：路径 1 补证后 **不再继续 CR2**；无阻塞项则 **R2 commit**（本条＝对出口 CR2「三门 REVIEW」的委托人终裁转承：接口／W6／path1 证据勾 DONE；切源后完整 171-SC-04、172-SC-04 运行 P95 等 **显式 BLOCKED→R3**） |
| 阶段目标 | 主列车由 **S3（实施中）→ S4（实现已落地／待验收）**；各套 G-SUITE-* 与合同收口证据齐备后才可主张 **S5**。改本表 ≠ 自动升 Spec 阶段 |
| 下一门禁 | R3 出口：G-DAY0＋四套 G-SUITE-*（含转承的 171-SC-04／172-SC-04）；R4（另授权）：G-SUITE-AOC |
| 状态码 | `TODO` 未领 · `DOING` 进行中 · `BLOCKED` 卡门禁／缺证 · `REVIEW` 待审合入 · `DONE` 本项出口已核 · `N/A` 本波不做 |

**纪律：** 改本表 ≠ Spec 阶段升格 ≠ UAT PASS。门禁勾选须带证据路径。开发台／测试台现值仍以 Spec 头部与 [UAT INDEX](../qa/uat/INDEX.md) 为准；本板只跟踪 **TB-\***／门禁／**R 批次**作战态。

## 目标

把 Taskboard 合同落地为可连续改写的作战进度：跟踪门禁／TB／R 批次状态，服务主列车 S3→S4（及后续 S5 证据齐备），不替代 Spec／UAT 真源。

## 开工前置

已定稿 Taskboard；相关条目开发授权已按委托人记录获得；改状态前先核对证据路径是否仍有效。

## 验收

门禁勾选须带证据路径；开发台／测试台现值仍以 Spec 头部与 [UAT INDEX](../qa/uat/INDEX.md) 为准；本板勾选不得单独主张 UAT PASS 或功能合同收口。

## 完成定义

主列车达到约定门禁出口（G-DAY0＋四套 G-SUITE-* 等）且进度板与证据互指一致；主张 S5 仍须各 Spec 收口记录，不以本板代替。

## 风险

- 把进度板勾选误当成 Spec 升格或 UAT PASS。
- 无证据路径的门禁勾选造成假绿。
- 多 Agent 并行时进度板与真实合入漂移。

**编号纪律：**

| 称呼 | 含义 | 可否再开 |
|---|---|---|
| 历史作战波 Batch 0–4 | 2026-12-03 已执行的文档／预览／清号波（见 §4） | 仅作历史；勿再领同名 |
| **R2／R3／R4** | 映射 Taskboard §6 Batch 2／3／4 的**剩余运行批次** | 本计划唯一前瞻编号 |
| TB-\* | Taskboard 任务 ID | 跨 R 批次复用；状态在 §3 |

---

## 1. 门禁仪表（作战层）

| 门禁 | 状态 | 证据／备注 | 更新 |
|---|---|---|---|
| G-DOC-B1 | DONE | [Batch 4 Codex 通过](../reviews/2026-12-03-batch4-tb-d2-d4-codex-review.md)；D2／D4 对照；阻塞 0。仅文档门禁；≠ UAT PASS | 2026-12-03 |
| G-ID-CLEAN | DONE | N1／N2 改号落地（0180／0181／0182）；主列车 0172／0173 未动；总计划 0174＝恢复／0182＝助手。历史审阅文件名保留旧号属证据。N3 抽检无活草稿仍占旧稳定 ID | 2026-12-03 |
| G-171-FENCE | DONE | [W6](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6.md)＋[path1 Day-0](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6/evidence/path1-day0-browser-evidence.json)＋[出口 CR2](../reviews/2026-12-04-r2-path1-exit-codex-cr2.md)：T05–T07／SSE／收窄／ACK／前台保存已取证；委托人止住继续 CR2 后勾接口出口。切源后完整 **171-SC-04**／换代矩阵 **BLOCKED→R3** | 2026-12-04 |
| G-171-WRITE | DONE | [W6](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6.md)＋[私有 UDS CR1](../reviews/2026-12-04-r2-path1-uds-lost-reply-cr1.md)＋[出口 CR2](../reviews/2026-12-04-r2-path1-exit-codex-cr2.md)：正式身份两工具写／重放／WAL 回执＋sole-writer 私有 UDS 丢包重放已取证；委托人止住继续 CR2 后勾接口出口 | 2026-12-04 |
| G-172-B2 | DONE | [W6](../reviews/2026-12-04-r2-w6-codex-remediation.md)＋[夹具 CR1](../reviews/2026-12-04-r2-path1-b2-mint-fixture-cr1.md)＋[出口 CR2](../reviews/2026-12-04-r2-path1-exit-codex-cr2.md)：B-2 接口／受保护不可变夹具 mint→confirm／同快照／缺证严格复算已取证；与 FENCE／WRITE 同批对接。**172-SC-04** 运行 P95 **BLOCKED→R3** | 2026-12-04 |
| G-DAY0（最终共享候选） | DONE（Day-0 基础设施取证） | 以 [INDEX](../qa/uat/INDEX.md) 为准：最终候选 `750f43bc`（dirty=false）Day-0 **PASS**——WAL 权威／health／纯 MCP 探针／预期拒绝全绿，证据 [gday0-final 跑次](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-final/report.md)；**四套 G-SUITE-\*（CDP／LCR／WRC／RWD）仍未闭**（seed↔WAL 兼容 gap 使四套全量 BLOCKED，见该跑次「统一验证轨阻塞」）。≠ UAT PASS | 2026-12-06 |
| G-SUITE-CDP | BLOCKED | R3；INDEX 仍 FAIL | 2026-12-04 |
| G-SUITE-LCR | BLOCKED | R3；INDEX：**BLOCKED**（AC11／部分分支） | 2026-12-04 |
| G-SUITE-WRC | BLOCKED | R3；r2 复验（2026-12-06，候选 v2 `8d463948`）：v1.1 T1–T4＋CR2-fix 落地、CR2 PASS；WRC-01 dryRun 两次 FAIL——收敛后单请求 ≤1 次编译达成（验收 1），但单次宽 Role 展开 RSS 303→1083 MiB 仍触发 `rss-replace`、请求丢失 http=000；硬指标未达，**预览摘要化／切片让出（v1.1 升级处置）待另行确权** | 2026-12-06 |
| G-SUITE-RWD | BLOCKED | R3；INDEX 仍 FAIL | 2026-12-04 |
| G-SUITE-AOC | TODO | R4；0170 代码已落地（`2d958c32`，开发台 S4 待验收）；UAT NOT RUN；本套件待 R3 出口后执行 | 2026-12-04 |

---

## 2. Lane 进度总览

| Lane | 一句话 | 阻塞 |
|---|---|---|
| D 文档 B1 | D1–D4 文档出口已核；**G-DOC-B1 DONE** | 实现／UAT 仍另轨 |
| N 清号 | N1／N2 DONE；G-ID-CLEAN 抽检绿 | 作者包／0182／0175–0179 仍未入活跃主表（有意） |
| T 主列车 | 主列车 4 条（0161／0171／0172／0173）已推 **S4**（后端／脚本静态实现＋独立 CR PASS；Docker／WebUI／统一验证后置） | G-DAY0／四套 G-SUITE-* 未闭 |
| S 卫星 | 0175–0179 草稿登记 DONE；运行多未授权 | 0170 另授权；≠ 开发授权 |

---

## 3. TB 任务板（逐项改状态）

### 3.1 Lane D

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-D1 | DONE | 主会话 | [REQ-0161 Spec v0.5 §5.2.1](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界)；REQ／Plan Step 2。会话标识：`aebdaba7-a30b-4777-bc88-4e492bcd33e5`（非仓库证据链接） | 历史 Batch 0 |
| TB-D2 | DONE | 主会话 历史 Batch 4 | [D2 对照](../reviews/2026-12-03-tb-d2-write-right-alignment.md)；[Codex 通过](../reviews/2026-12-03-batch4-tb-d2-d4-codex-review.md) | 0171 对齐 §5.2.1 |
| TB-D3 | DONE | 主会话 历史 Batch 2 | [D3 对照](../reviews/2026-12-03-tb-d3-write-right-alignment.md)；[Codex 有条件通过→修订](../reviews/2026-12-03-batch2-tb-d3-codex-review.md)；0170 v1.10／概念 v0.7／术语／架构 | 文档出口已核 |
| TB-D4 | DONE | 主会话 历史 Batch 4 | [D4 闭合](../reviews/2026-12-03-tb-d4-g-doc-b1-closure.md)；[Codex 通过](../reviews/2026-12-03-batch4-tb-d2-d4-codex-review.md) | → **G-DOC-B1 DONE** |

### 3.2 Lane N

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-N1 | DONE | 主会话；会话标识：`78bfc030-d95e-4b44-931b-faa164c0f013` | entries→0180／0181；Spec／Plan／UAT 同步 | 主列车未动 |
| TB-N2 | DONE | 同上 | 0182＋总计划 0174 澄清 | |
| TB-N3 | DONE | 主会话抽检 | rg 无活草稿占 0172／0173／0174 助手语义 | → G-ID-CLEAN |

### 3.3 Lane T · 171

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-171-0 | DOING | 主会话 | | R2-W1 预检补齐 |
| TB-171-A | REVIEW | 主会话；会话标识：`af983906-5b99-4b16-a9e2-7808c3debb53` | 本机单测绿；预览热路径去笛卡尔；Codex B-01～B-04 闭合；[Batch 0 demo Day-0 预览臂](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-03-cursor-batch0-demo-day0.md) | 预览局部 PASS；确认落盘／套件仍未闭 → R2／R3 |
| TB-171-B | DOING | 主会话 | [CR1](../reviews/2026-12-04-r2-w1-171bc-cr1.md)；[Codex CR2 有条件通过](../reviews/2026-12-04-r2-w1-171bc-codex-cr2.md)；定向 30 测绿 | W1 切片定稿；**N-01** 兼容路径 byUserId 全量替换／ACL 等价／内存未闭 |
| TB-171-C | DOING | 主会话 | 同上；`LUCY_SPLIT_RUNTIME`＋`docker-init` B-01 已修 | W1 接线定稿；**N-02** Docker split 实跑／冷启连续性未闭 |
| TB-171-D | DONE | Codex＋主会话 | [W6](../reviews/2026-12-04-r2-w6-codex-remediation.md)；T06／N-01／T07／T08 CR2；[path1 UDS](../reviews/2026-12-04-r2-path1-uds-lost-reply-cr1.md)；[出口 CR2](../reviews/2026-12-04-r2-path1-exit-codex-cr2.md) | → **G-171-FENCE／WRITE DONE**；切源后完整 171-SC-04 → R3 |
| TB-171-E | REVIEW | 主会话（R2-W3） | [CR1](../reviews/2026-12-04-r2-w3-171e-s521-cr1.md)；[CR2 有条件通过](../reviews/2026-12-04-r2-w3-171e-s521-codex-cr2.md)；`f4c6f278`＋[T6 静态 CR](../reviews/2026-12-05-s4-b1-t6-static-cr.md)（access-store 21 files／161 测绿、typecheck 绿） | §5.2.1 写集合＋WAL 依赖代次边界静态定稿；Docker WAL 写剖面／SC-05 实跑后置 |
| TB-171-F | REVIEW | 主会话 | [CR1](../reviews/2026-12-04-r3-w1-cutover-golden-fixture-cr1.md)；[CR2 有条件通过](../reviews/2026-12-04-r3-w1-cutover-golden-fixture-codex-cr2.md)；[CR-T7](../reviews/2026-12-05-s4-b2-t7-static-cr.md)（WAL 切源／回退防复活／0143 退场门禁静态 CR-PASS） | R3-W1 前置定稿＋Wave 2 静态收口；Docker 完整 SC-04／SC-07 待实跑 |
| TB-171-G | BLOCKED | | INDEX FAIL；[G-DAY0 最终候选 Day-0](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-final/report.md)（PASS）；[CDP-06/07 窄路径](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-cdp0607/report.md)（PASS）；[CDP-01 预检](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-cdp01-inject/report.md)（BLOCKED） | **R3**；最终候选 `750f43bc` 已构建且 Day-0 PASS，但整套仍 **BLOCKED／FAIL**：CDP-08 宽 Role 预览触发替换（存量 FAIL 判定未动）；CDP-01 因 access-guard 同步未恢复 BLOCKED；seed↔WAL 兼容 gap 使全量用例未能开跑。窄路径 PASS ≠ 套件 PASS |

### 3.4 Lane T · 161

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-161-A | DOING | Codex（PM 跟踪；本轮未实施该项） | [LCR 集成跑次](../qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-03-codex-v040-docker-integration.md) | R2 可并行非共享 |
| TB-161-B | REVIEW | 主会话 | [CR-T3](../reviews/2026-12-05-s4-b1-t3-static-cr.md)（§5.2.1 统一控制面写权谓词静态 CR-PASS，22 tests 绿） | 171 提交／激活接口已齐＋§5.2.1 静态闭环；Docker／WebUI 实跑后置 |
| TB-161-C | DOING | Codex（PM 跟踪；本轮未实施该项） | 同上集成跑次 | R2；复制／写入；共享写后合 |
| TB-161-D | REVIEW | 主会话 | [CR1](../reviews/2026-12-04-r3-w1-cutover-golden-fixture-cr1.md)；[CR2 有条件通过](../reviews/2026-12-04-r3-w1-cutover-golden-fixture-codex-cr2.md)（N-02：确认 `LUCY_UAT_READONLY_ROLE`）；[CR-T3](../reviews/2026-12-05-s4-b1-t3-static-cr.md)（LCR-07C 夹具脚本与单测静态 CR-PASS） | R3-W1 前置定稿＋Wave 2 静态收口；demo 实际 seed 待实跑 |

### 3.5 Lane T · 172

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-172-W1 | REVIEW | 主会话；会话标识：`af983906-5b99-4b16-a9e2-7808c3debb53` | Codex rereview2：**通过**（B-01～B-04）；证据见 `docs/reviews/2026-12-03-batch0-wide-role-preview-fix-codex-rereview2.md`；[CR-T4b](../reviews/2026-12-05-s4-b1-t4b-static-cr.md)（H-01 相位终态释放＋B-04 防漂移静态 CR-PASS） | H-01 静态闭合；INDEX 仍 FAIL；Docker／WebUI 实跑后置 |
| TB-172-W2 | DONE | Codex＋主会话 | [W6](../reviews/2026-12-04-r2-w6-codex-remediation.md)；B-2 CR2；[夹具 CR1](../reviews/2026-12-04-r2-path1-b2-mint-fixture-cr1.md)；[出口 CR2](../reviews/2026-12-04-r2-path1-exit-codex-cr2.md) | → **G-172-B2 DONE**（接口）；**172-SC-04** → R3 |
| TB-172-W3 | REVIEW | 主会话 | [CR1](../reviews/2026-12-04-r3-w1-cutover-golden-fixture-cr1.md)；[CR2 有条件通过](../reviews/2026-12-04-r3-w1-cutover-golden-fixture-codex-cr2.md)；[CR-T4a](../reviews/2026-12-05-s4-b1-t4a-static-cr.md)（治理读面与访问关系图线性化＋金样本脚本单测静态 CR-PASS） | R3-W1 前置定稿＋Wave 2 静态收口；target-3m 实际导出待实跑 |

### 3.6 Lane T · 173

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-173-0 | DOING | Codex（PM 跟踪；本轮未实施该项） | [RWD runs](../qa/uat/suites/runtime-work-deduplication/runs/) | R2 基线可并行 |
| TB-173-1 | TODO | | [RWD-403 复现](../qa/uat/suites/runtime-work-deduplication/runs/2026-12-06-gday0-rwd-403/report.md) | R3 可领：G-172-B2＋G-171-FENCE 已齐、可领；严复验可先。**当前阻塞事实**：RWD-403 已复现（ops 提交窗触发 control-plane `rss-replace`，同窗 qa `lucy_catalog` 403；写请求首拒 retryable，幂等重放成功），共享消费复验须待该缺陷面处置 |
| TB-173-2 | DOING | Codex（PM 跟踪；本轮未实施该项） | | R2 可拆单并行（无冲突文件） |
| TB-173-7 | REVIEW | 主会话 | [CR-T5b](../reviews/2026-12-05-s4-b2-t5b-static-cr.md)（`ops-ktx-batch` `discardGroup` 补齐＋SC-07 单测静态 CR-PASS） | G-171-WRITE 已齐＋T07 静态闭环；分进程正式取证仍须 0161 正式身份联验 |
| TB-173-8 | BLOCKED | | INDEX FAIL | **R3**；并压 |

### 3.7 Lane S（摘）

| TB-ID | 状态 | Owner | 证据 | 备注 |
|---|---|---|---|---|
| TB-S-165 | TODO | | | 仅文档／待授权 |
| TB-S-170 | **DONE（代码 W-A–W-C）** | | commit `2d958c32`（2026-12-04，47 files）：W-A–W-C 已入树；[Spec](../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md) 头部 **S4｜实现已落地，待验收** | 开发授权 2026-12-04 已获得；R4 仅剩 UAT `G-SUITE-AOC`（NOT RUN），等 R3 出口后执行。≠ 功能合同收口 |
| TB-S-CONCEPT | TODO | | | **R4**；挂 0170 W-B；同授权 |
| TB-S-0182／0175–0178 | DONE | 主会话 历史 Batch 3 | [landing](../reviews/2026-12-03-batch3-ops-satellite-docs-landing.md)；Codex 三轮审阅；INDEX NOT RUN×4 | 文档登记出口；≠终稿≠开发授权 |
| TB-S-0179 | DONE | 主会话 历史 Batch 3 | INDEX NOT RUN；**非** 0182 子波；同上 | 同上 |
| TB-S-PERF | DOING | Codex（PM 跟踪；本轮未实施该项） | 各套 INDEX | 分项独立；不挡 R2 |
| TB-S-0143 | DOING | Codex（PM 跟踪；本轮未实施该项） | | 退场前保留；R3 与 171-F 联动 |
| TB-S-0120／0121 | TODO | | | 待授权 |

---

## 4. 今日／本班作战条（滚动改）

| # | 动作 | TB／门禁 | 负责人 | 结果 |
|---|---|---|---|---|
| 1 | TB-D1：0161 §5.2.1 统一写权谓词正文 | D1 | 主会话；会话标识：`aebdaba7-a30b-4777-bc88-4e492bcd33e5` | **DONE**（v0.5 §5.2.1） |
| 2 | TB-N1／N2：作者包／0174 撞号清号 | N1／N2／N3 | 主会话；会话标识：`78bfc030-d95e-4b44-931b-faa164c0f013` | **DONE**→G-ID-CLEAN |
| 3 | 宽 Role 预览触发控制面替换（CDP／WRC／RWD 同因） | 172-W1／171-A | 主会话；会话标识：`af983906-5b99-4b16-a9e2-7808c3debb53` | **REVIEW**（B-01～B-04 正确性闭合；未 Docker UAT） |
| 4 | Codex CLI code review＋debug 修正（历史 Batch 0 预览） | REVIEW | 主会话 | B-01～B-04 闭合；见 batch0 codex reviews |
| 5 | 历史 Batch 2＝TB-D3 文档对齐＋Codex 修订定稿 | D3 | 主会话 | **DONE**（文档）；≠ G-DOC-B1 |
| 6 | 历史 Batch 3＝0175–0179 登记＋Codex | S-0182／0179 | 主会话 | **DONE**（文档）；仍 S1／NOT RUN／≠ 开发授权 |
| 7 | 历史 Batch 4＝TB-D2＋D4 → G-DOC-B1 | D2／D4 | 主会话 | **DONE**（Codex 通过；G-DOC-B1 勾选）；≠ UAT PASS／可上线 |
| 8 | 订立 R2／R3／R4 多批多 Agent 双轮审阅计划（本文件 §5） | 调度 | 主会话 | **DONE**（计划落盘） |
| 9 | 委托人授权 R2／R3／R4 开发落地；每 R 结束 commit 再开下一批 | 授权 | 委托人→主会话 | **DONE**；开 **R2-W1** |
| 10 | R2-W1：TB-171-B／C 切片 | 171-B／C | 主会话→Codex | **DONE（有条件）**：[CR2](../reviews/2026-12-04-r2-w1-171bc-codex-cr2.md)；B-01 已修；N-01／N-02 转后续 |
| 11 | R2-W2：TB-171-D T06 围栏接线 | 171-D | 主会话→Codex | **DONE（有条件）**：[CR2](../reviews/2026-12-04-r2-w2-171d-fence-codex-cr2.md)；续 T08／WRITE |
| 12 | R2-W2 续：T08／N-01（提交后 Proxy 激活） | 171-D | 主会话 | **转承**：激活链缺口记 N-01；并行开 W3 |
| 13 | R2-W3：171-E §5.2.1 完整写集合 | 171-E | 主会话→Codex | **DONE（有条件）**：[CR2](../reviews/2026-12-04-r2-w3-171e-s521-codex-cr2.md)；19 测绿 |
| 14 | 委托人批准下一步计划（N-01→FENCE／WRITE→172-W2→R2 commit） | 授权／调度 | 委托人→主会话 | **DONE**；开 **R2-W2 续／N-01** |
| 15 | R2-W2 续：N-01 提交后 Proxy 激活／排空接线 | 171-D | 主会话→Codex CLI | **DONE（有条件）**：[CR2](../reviews/2026-12-04-r2-w2-n01-activation-codex-cr2.md)；`codex exec -m o3` 经 7890 定稿；B-02 已修；59 测绿；FENCE／WRITE 仍开 |
| 16 | R2-W4：TB-172-W2 B-2 快路径权威代次 | 172-W2／G-172-B2 | 主会话→Codex | **DONE（有条件）**：[CR2](../reviews/2026-12-04-r2-w4-172-w2-b2-codex-cr2.md)；76 测绿；门禁未勾 |
| 17 | R2 残项：B-2 managed mint | 172-W2 | 主会话→Codex | **DONE（有条件）**：[CR2](../reviews/2026-12-04-r2-w4-172-w2-b2-managed-mint-codex-cr2.md)；83 测绿；G-172-B2 未勾 |
| 18 | R2 残项：171 连接围栏生产持有／T07·T08 | FENCE／WRITE／B2 | 主会话 | **W5 历史快照**：T07／conn-fence／T08 本机均 CR2 有条件通过（T08 [CR2](../reviews/2026-12-04-r2-w5-t08-write-mcp-codex-cr2.md)，24 测）；三门禁当时 TODO。**当前状态以 §1 为准：W6 为 REVIEW**，见下一行 |
| 19 | 委托人授权 Codex 修正并收口本次开发；W6 实施／真实 split 定向取证 | 171-D／172-W2／三门禁 | Codex | [W6 修正及残项](../reviews/2026-12-04-r2-w6-codex-remediation.md)；22 files／369 tests、typecheck／设计 lint 通过；三门禁 REVIEW，完整出口未齐，未 commit／未开 R3 |
| 20 | 委托人选路径 1：补证冲 DONE（拒放宽 §5.8） | R2 出口 | 委托人→主会话 | **DONE（调度）**；开 Day-0／UDS 丢包／B2 mint 补证 |
| 21 | 路径 1 三残项取证：Day-0／私有 UDS／B2 夹具 | FENCE／WRITE／B2 | 主会话＋并行 Agent | Day-0 [证据](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6/evidence/path1-day0-browser-evidence.json)；UDS [CR1](../reviews/2026-12-04-r2-path1-uds-lost-reply-cr1.md)（54 测）；B2 [CR1](../reviews/2026-12-04-r2-path1-b2-mint-fixture-cr1.md)（90 测） |
| 22 | 路径 1 出口 Codex CR2 | R2 出口 | Codex o3＋主会话落盘 | [出口 CR2](../reviews/2026-12-04-r2-path1-exit-codex-cr2.md)：144 测绿；初裁三门 REVIEW |
| 23 | 委托人止住继续 CR2；无阻塞则 R2 commit | R2 出口 | 委托人→主会话 | **DONE**：三门 **DONE**；commit `f6547869`＋`f550b693`；171-SC-04／172-SC-04 **BLOCKED→R3**；已 push |
| 24 | R3-W1 开工：171-F SC-04 WAL 测试＋切源脚本；172-W3 金样本脚本；161-D LCR-07C 夹具脚本 | 171-F／172-W3／161-D | 主会话 | **CR1 落盘**：[R3-W1 CR1](../reviews/2026-12-04-r3-w1-cutover-golden-fixture-cr1.md)；41 files／392 tests 绿；typecheck 新增 0 err；待 Codex CR2 → Docker 取证 |
| 25 | R3-W1 CR2 定稿：委托人授权代理 Codex 独立审阅（Gemini） | 171-F／172-W3／161-D | 代理 Codex→主会话回写 | **有条件通过**：[CR2](../reviews/2026-12-04-r3-w1-cutover-golden-fixture-codex-cr2.md) 四项全过；CR2 独立复跑 2 files／11 tests 绿；N-01 实跑→W2/W3；N-02 `LUCY_UAT_READONLY_ROLE` 确认；N-03 CR1 描述已对齐；N-04 工作区隔离；**放行 R3-W2** |
| 26 | R3-W2 scoped Day-0：WAL 权威候选运行取证 | 171-G／G-DAY0 | 主会话 | **scoped PASS**：[跑次](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-r3-w2-gday0.md)；非最终共享候选；G-DAY0／四套 G-SUITE-* 仍开 |
| 27 | S4-B0 静态 review：T1 台账／T2 0171 主轴／T5a 0173 去重 | T1／T2／T5a | Codex＋主会话 | **静态 CR-PASS**：[Review](../reviews/2026-12-05-s4-b0-static-code-review.md)；`typecheck`／状态与台账 lint／定向 Vitest 通过；实跑与浏览器证据按 Plan v0.5 后置；本批已 commit |
| 28 | S4-B1 静态 review：T6 WAL 依赖代次边界（`f4c6f278`） | TB-171-E／T6 | 独立静态 CR（Wave 1） | **静态 CR-PASS**：[T6 静态 CR](../reviews/2026-12-05-s4-b1-t6-static-cr.md)；`access-store` 21 files／161 tests 绿、`typecheck` 绿；阻塞 0、非阻塞 3；Docker WAL 写剖面与 SC-05 实跑后置（≠ UAT PASS／功能合同收口） |
| 29 | S4-B1／B2 静态 review（Wave 2–3）：DEV-T3／T4a／T4b／T7／T5b | 161-B·D／172-W1·W3／171-F／173-7 | 独立静态 CR（Wave 2–3） | **全部静态 CR-PASS**：[CR-T3](../reviews/2026-12-05-s4-b1-t3-static-cr.md) · [CR-T4a](../reviews/2026-12-05-s4-b1-t4a-static-cr.md) · [CR-T4b](../reviews/2026-12-05-s4-b1-t4b-static-cr.md) · [CR-T7](../reviews/2026-12-05-s4-b2-t7-static-cr.md) · [CR-T5b](../reviews/2026-12-05-s4-b2-t5b-static-cr.md)；阻塞 0；WebUI／Docker／统一验证后置 |
| 30 | DEV-T8 台账同步（Wave 3 静态 S4 收口）：主列车 4 条推进 S4 | 0161／0171／0172／0173 | Wave 3 台账同步 | **DONE**：4 对 Spec／Plan、常青池、plans 索引、e2e-ledger 与本进度板同步至 `S4｜实现已落地，待验收`；测试台 UAT `FAIL`／`BLOCKED` 与最终候选 `G-DAY0`／四套 `G-SUITE-*` 维持原样不动（≠ UAT PASS；≠ 功能合同收口；≠ 可上线） |
| 31 | G-DAY0 最终共享候选 Day-0（`750f43bc`）＋CDP-06/07 窄路径 | G-DAY0／171-G | 主会话 | **Day-0 PASS**：[gday0-final](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-final/report.md)；**CDP-06/07 窄路径 PASS**（幂等重放 `replayed:true`、RACS 冲突 409、吊销 401）：[cdp0607](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-cdp0607/report.md)；四套 G-SUITE-* 仍开；窄写同样踩 `rss-replace` 边缘 |
| 32 | WRC r1／r2：宽 Role 写路径复验（WAL 最终候选／候选 v2 `8d463948`） | G-SUITE-WRC／172-W1 | 主会话 | **FAIL／NOT PASS**：[r1](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-06-gday0-wrc-r1/report.md)（WRC-R0 PASS；WRC-01 写路径 `rss-replace`、http=000；浏览器臂 BLOCKED）；[r2](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-06-v2-wrc-r2/report.md)（单请求 ≤1 次编译达成，但 RSS 303→1083 MiB 仍触发替换）；0172 v1.1 升级处置待另行确权 |
| 33 | RWD-403 复验（ops 提交窗）＋CDP-01 注入预检 | G-SUITE-RWD／G-SUITE-CDP | 主会话 | **RWD-403 复现**：[报告](../qa/uat/suites/runtime-work-deduplication/runs/2026-12-06-gday0-rwd-403/report.md)；**CDP-01 BLOCKED**：[预检](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-cdp01-inject/report.md)（`ACCESS_GUARD_SYNC_UNAVAILABLE`，独立缺陷待排期）。≠ UAT PASS |

---

## 5. 多批多 Agent 计划（S3 → S4／S5）

> **目标：** 在不改功能合同的前提下，按 Taskboard 依赖把主列车从 S3 推到 **S4（实现已落地／待验收）**；R3 套件出口齐备后再逐条主张 **S5（功能合同收口）**。UAT PASS／可上线仍分列，不得混写。
> **编排源：** [Taskboard §4／§6](lucy-20261203-s2-s3-s4-dependency-taskboard.md)。本 § 是执行调度；冲突以 Taskboard 门禁为准。

### 5.1 角色与双轮循环

| 角色 | 职责 | 不做 |
|---|---|---|
| **主会话（调度）** | 全局排期；更新本进度板 §1／§3／§4／§5.4；分配并行 Agent 文件边界；决定本轮 TB 子集；合入串行点 | 不跳过门禁口头绿；不替 Codex 写「定稿」结论 |
| **主会话（开发＋CR1）** | 本轮实现；自测／定向 Docker 或单测；**第一轮 code review** 并修正；把状态推到 `REVIEW`，挂证据路径 | 不定稿；不改未授权 REQ 运行代码 |
| **并行 Agent（可选）** | 仅领主会话划定的无冲突 TB／文件子集；完成后回报证据路径 | 不改进度板真值（由主会话回写）；不抢共享写文件 |
| **Codex（CR2＋兜底）** | **第二轮**独立 code review；阻塞项兜底修正；出具通过／有条件通过记录；**定稿**本轮合入结论 | 不自行开下一 R 批次；不定阶段升格 |

**单轮循环（每个 R 批次内可多轮）：**

```text
主会话调度领单（§3 → DOING）
    → 主会话／并行 Agent 开发
    → 主会话 CR1 ＋修正
    → 状态 REVIEW ＋证据入 docs/reviews/ 或 runs/
    → Codex CR2 ＋兜底修正
    → Codex 定稿（通过／有条件通过＋残项清单）
    → 主会话：§3 DONE／门禁更新／§4 记结果
    → 本 R 批次出口齐？ → 开下一 R；否则开本 R 下一轮
```

**合入纪律（强制）：** 共享写路径（`access-store`／`tokens`／`agents`／`roles`／`control-tool-channel`／ACL 提交）**先 171 接口，再 0161／172 消费**；同文件同时仅一个 `DOING` Owner。

### 5.2 阶段推进判据（开发台）

| 目标 | 何时可写 Spec「阶段／状态」 | 本计划落点 |
|---|---|---|
| **S4** | 该 REQ 合同范围内实现已落地（或明确待验收），配对 Plan 镜像；≠ UAT PASS | R2 末：171／172／161／173 各自「本批接口与主路径实现」闭合后，**逐条**升 S4（可分批复写） |
| **S5** | 功能合同收口：必做 SC／AC 证据齐、测试台套件可判 PASS（或合同允许的收口范围） | **R3** 各 G-SUITE-* 出口后逐条主张；禁止用邻套绿或预览臂绿升 S5 |
| 不上线 | — | 任何 R 批次结束 ≠ 可上线 |

### 5.3 批次总表（前瞻）

| R 批次 | 映射 Taskboard | 主题 | 可并行 Agent 槽 | 批次出口（门禁） | 阶段意向 |
|---|---|---|---|---|---|
| **R2** | §6 Batch 2 | 共享写、围栏、快路径接口 | 见 §5.4：主轴串行＋旁路并行 | **G-171-FENCE**、**G-171-WRITE**、**G-172-B2**；161／172／173 本批消费／严复验分项 | 主列车倾向 **S4**（分条） |
| **R3** | §6 Batch 3 | 切源、最终候选、独立套件 | 套件分时取证；读面／金样本可并行准备 | **G-DAY0**；**G-SUITE-CDP／LCR／WRC／RWD** | 出口齐后逐条 **S5** 候选 |
| **R4** | §6 Batch 4 | 0170／概念产品合同轨 | 0170 代码已先行落地（2026-12-04，S4 待验收）；套件消费等 R3 出口 | **G-SUITE-AOC**（消费同候选 LCR／概念独立证据） | → S4／S5（分条） |

### 5.4 R2 — 共享写／围栏／快路径（当前批次）

**批次状态：** `DONE`（三核心门禁已勾；运行分项转 R3）。**本批须 `git commit` 再开 R3。**
**当前轮次：** **R2 出口**（W6＋路径 1 补证＋出口 CR2＋委托人止住继续 CR2）。三门 **DONE**；171-SC-04／172-SC-04 **BLOCKED→R3**。
**纪律：** 轮次间主会话自衔接，不因「下一轮」停等委托人批准（整 R 授权已取得；残项开工已批准）。
**主轴（串行，主会话默认 Owner）：** `171-B／C 收口` → `171-D（T06→T07→T08）` → `171-E（T09）` → `172-W2（B-2）` →（FENCE＋B2 后）`173-1` 共享消费。
**旁路（可派并行 Agent；文件无重叠时）：**

| 槽 | TB 子集 | 并行条件 | CR1／CR2 |
|---|---|---|---|
| A 主轴 | TB-171-B／C／D／E | 同文件不并行 | 主会话 CR1 → Codex CR2 |
| B 消费准备 | TB-161-A、TB-161-C 非共享；TB-161-B 等 171 接口后串行合入 | 不碰 171 未交付接口文件 | 同上 |
| C 宽角色 | TB-172-W1 确认落盘收口；W2 等主轴接口 | `roles.ts` 等与 171 串行 | 同上 |
| D 去重旁路 | TB-173-0、TB-173-2（T02–T06 拆单）、173-1 **严格重验**（非共享） | 不提前合入缺 FENCE／B2 的共享消费 | 同上 |
| E 预检 | TB-171-0 补登记／工具／Docker | 任意 | 轻量；可并入主轴轮 |

**R2 轮次建议（可增减，由主会话调度）：**

| 轮次 | 领单 TB | 开发焦点 | 期望门禁／状态 | 阶段 |
|---|---|---|---|---|
| R2-W1 | 171-0／B／C；173-2 旁路；161-A | RolePolicyIndex、AccessStore／Socket／监管／就绪；T05 闭合 | 171-B／C → REVIEW→DONE | 仍 S3 |
| R2-W2 | **171-D**（T06／T07／T08） | 围栏＋写转发；正式身份联验准备 | → **G-171-FENCE**、**G-171-WRITE** 取证 | 仍 S3 |
| R2-W3 | **171-E**；161-B 开始消费 | WAL 共同提交／SC-05；0161 共同提交 | 171-E REVIEW→DONE；161-B 解 BLOCKED | S4 候选（171／161） |
| R2-W4 | **172-W2**；172-W1 落盘残项 | B-2 接口；预览确认落盘 | → **G-172-B2** | S4 候选（172） |
| R2-W5 | 173-1 共享；173-7 准备；残项收敛 | 共享消费合入；Ops 计数准备 | R2 出口三门禁绿；旁路 DONE／分明 BLOCKED | 主列车多条 **S4** 复写 |

**R2 不做：** 最终镜像全量 G-SUITE-* 升格；171-F 切源；0170 运行；把预览臂绿写成 INDEX PASS。

### 5.5 R3 — 切源／最终候选／套件（R2 定稿后开）

| 轮次 | 领单 TB | 开发焦点 | 期望门禁 |
|---|---|---|---|
| R3-W1 | 171-F；172-W3 读面／金样本；161-D 夹具 | 切源后完整 SC-04；旧保护退场条件 | 切源证据；0143 退场门禁准备 |
| R3-W2 | 171-G 构建最终候选；**G-DAY0** | 隔离 Compose 一笔写＋MCP | **G-DAY0** |
| R3-W3 | 四套分时 UAT | CDP／LCR／WRC／RWD 独立跑次 | 各 **G-SUITE-*** |
| R3-W4 | 173-8 并压；阶段复写 | 固定 171／172 基座对照；Spec→S5（分条） | 套件 PASS 后才写 S5 |

### 5.6 R4 — 0170／概念（开发已授权；0170 代码已落地 S4；套件执行等 R3 出口＋commit）

| 项 | 状态 |
|---|---|
| TB-S-170／CONCEPT | **开发已授权**（2026-12-04）；0170 代码 W-A–W-C 已落地（`2d958c32`，S4 待验收）；CONCEPT 挂 0170 W-B 待开发；套件执行排在 R3 出口＋commit 之后 |
| 门禁 | G-DOC-B1 已过；AOC-06／18 必须挂同候选 LCR／概念独立结果 |
| 双轮 | 主会话开发＋CR1 → Codex CR2 定稿；R4 出口后再 commit |

### 5.7 每轮交付物清单（缺一不得定稿）

1. §3 对应 TB 行：Owner、状态、证据路径
2. `docs/reviews/YYYY-MM-DD-r{N}-w{M}-*-cr1.md`（主会话 CR1）与 `*-codex-cr2.md`（Codex 定稿）
3. 适用单测／定向跑次指针；涉及 WebUI 可见面时浏览器＋计时分列
4. 门禁变绿时 §1 同行更新；禁止口头绿
5. 若触及 Spec「阶段／状态」：按 DEVELOPMENT 同步 Plan／池阶段码镜像；**仅定稿后**由主会话改

### 5.8 开下一批次的硬条件

| 从 → 到 | 硬条件 |
|---|---|
| → **R2-W1** | 本计划 §5 已落盘；主列车授权仍有效；共享文件 Owner 表由主会话写明 |
| R2 → **R3** | G-171-FENCE、G-171-WRITE、G-172-B2 **全部有证据 DONE**；Codex 对 R2 末轮定稿；**仅其他非核心门禁残项**可显式 BLOCKED／转 R3，并登记 Owner、阻塞原因与后续验收；**本批改动已 `git commit`** |
| R3 → **R4** | R3 出口门禁按计划取证或显式 BLOCKED 转承；Codex 定稿；**本批改动已 `git commit`**（0170／概念开发授权已于 2026-12-04 取得） |
| 任意 → 升 **S5** | 该条测试台套件可主张 PASS（或合同收口范围写明）；≠ 仅 CR 通过 |

**转承边界：** 三个 R2 核心门禁中的任一个仍为 REVIEW／BLOCKED，均不得按本表放行 R2 commit 或 R3。B2 接口交付与运行性能分项分别裁定；允许的运行分项 BLOCKED 不等于接口 DONE，也不替代「171 提交接口已对接」。如需调整核心出口条件，须先明确记录委托人对该条件变更的授权并同步编排合同；本次 review 修正未放宽门禁。

---

## 6. 更新约定（连续作战）

1. **领单**：把对应行改 `DOING`，写 Owner（含并行 Agent 标识）。
2. **出活**：填证据路径（diff／review／`runs/...`）；状态 → `REVIEW` 或 `DONE`。
3. **卡门禁**：`BLOCKED`＋缺哪扇门／缺哪份证据。
4. **门禁变绿**：只在 §1 表更新，且必须有可打开证据；禁止口头绿。
5. **换班／换轮**：改「更新日期」＋在 §4 留 1～3 条本班结果；更新 §5.4 当前轮次。
6. **冲突**：同一共享文件同时只能一个 `DOING` Owner（见 Taskboard 合入纪律）。
7. **双轮**：CR1 未修正完不得送 Codex 定稿；Codex 未定稿不得开下一 R 批次。
8. **编号**：前瞻只写 **R2／R3／R4**；历史作战波 Batch 2／3／4 只出现在 §4 历史行。

---

## 7. 相关链接

- 编排合同：[Taskboard](lucy-20261203-s2-s3-s4-dependency-taskboard.md)
- Taskboard 审阅：[定稿审阅](../reviews/2026-12-03-s2-s3-s4-dependency-taskboard-codex-review.md)
- 依赖分析：[分析 v1.1](../reviews/2026-12-03-s2-s3-s4-spec-dependency-analysis.md)
- 总实施计划：[v040 architecture](../plans/lucy-20261203-v040-architecture-integration-plan.md)
- 测试台：[UAT INDEX](../qa/uat/INDEX.md)

## 8. R2-W6 出口跟踪（Codex）

| 检查点 | 状态 | 证据／下一动作 |
|---|---|---|
| 真实连接互斥／WAL 底稿接入 | REVIEW | [W6](../reviews/2026-12-04-r2-w6-codex-remediation.md)；369 测＋类型检查通过，待R2 末轮出口复核 |
| 独立 Docker／所有者签发／两工具／SSE／ACK 超时 | REVIEW | [定向跑次](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6.md)；只核销已列分项，不替代整套 |
| 前台 Day-0／浏览器计时 | DONE | [path1 Day-0](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6/evidence/path1-day0-browser-evidence.json)：scoped W6 真实保存；≠ G-DAY0 最终共享候选（仍 R3） |
| B2 快路径生产与规模证据 | DONE（接口）／BLOCKED（运行） | 接口：[夹具 CR1](../reviews/2026-12-04-r2-path1-b2-mint-fixture-cr1.md)；**172-SC-04** 运行 **BLOCKED→R3** |
| 仓库文档门禁 | BLOCKED | 既有 spec-docs／e2e-ledger 缺口仍在；不增 baseline、不放宽；不挡 R2 接口出口 commit |
| R2 commit／R3 开工 | DONE（commit）／DOING（R3-W2 scoped） | R2 commit 已 push；R3-W2 scoped Day-0 **PASS**（[跑次](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-r3-w2-gday0.md)）；G-DAY0／四套 G-SUITE-* 仍开 |

171-SC-04（撤权／输出）与 172-SC-04（快确认性能）分开记证；R3 切源后的完整 171-SC-04 不能用本轮切源前证据替代。0170／概念仍排 R4，不因本轮扩大运行范围。
