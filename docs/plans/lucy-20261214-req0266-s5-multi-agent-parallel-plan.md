# REQ-0266 推进至 S5 · 多 Agent 并行执行计划

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0266 授权配置缓存失效与宽角色写时延 · 推进至 S5 多 Agent 并行执行计划 |
| 文档类型 | Plan（多 Agent 编排计划） |
| 版本 | v0.3 |
| 撰写日期 | 2026-12-14 |
| 撰写人 | KSXC |
| 委托人 | xingchen |
| 基于材料 | Commit `069d13ee`（REQ-0266 挂入 v0.45.0 架构余量）；[REQ-0266 Spec](../specs/lucy-20261214-access-config-cache-and-wide-role-latency-spec.md) v0.6.1 · [功能 Plan](lucy-20261214-access-config-cache-and-wide-role-latency-plan.md) v0.6.1 · [AWL 专项用例](../qa/uat/suites/authorization-write-liveness/req-0266.md) · [S5 推进分批计划](lucy-20261213-s5-release-train-plan.md) · [AWL 夹具与故障注入能力清单](../qa/uat/suites/authorization-write-liveness/fixtures.md) |
| 适用范围 | 把 REQ-0266 从 S2 推进到 S5（功能合同收口）；三缺陷域 A／B／C 的 11 项 AC 逐条挂证 |
| 输出位置 | docs/plans/lucy-20261214-req0266-s5-multi-agent-parallel-plan.md |
| 状态 | S3｜v0.3（2026-12-14 授权链完整：重建预算 3 次＋开发授权＋UAT 跑次）。Wave 0 起跑执行中；三域各自独立收口 |
| 授权边界 | 委托人 2026-12-14 授权链完整：① **新增 3 次镜像重建预算**（G-BUILD，按台账使用）；② **开发授权**（G-DEV，S2 → S3，允许改运行代码）；③ **正式 UAT 跑次**（G-UAT）。不改 576／640 阈值、不双写者、不手工清锁 |
| 验收 | 每 Wave 末 Review Gate PASS 后放行；Wave 4 汇总收口＝11 项 AC 逐条挂证 ＋ 三域独立结论 ＋ `lint:spec-docs`／`lint:inventory-stage`／`check-e2e-ledger` 全绿；≠ 可上线 |

**Goal:** 以「代码触碰面互斥＋共享压测资源串行」为并行护栏，把 REQ-0266 的三缺陷域（A 配置权威源、B 反馈与完成时延、C 健康 200 停滞监管）按 Wave 0–4 推进到各自 S5；每域独立判定、独立挂证，禁止以任一项通过替代其余项，禁止把专项结论抄作 AWL 父套件或 HWS 结论。

> **排期口径（Commit `069d13ee`）**：REQ-0266 已挂入 [v0.45.0 架构余量](../releases/v0.45.0-scope.md)，与 `REQ-0143`（旧保护退场，171-F）、`REQ-0171` Wave 4a（默认 WAL 与保留卷升级）统一排期。**171-F 退场次序不变**：默认 WAL 验收通过后，才退 `REQ-0143` 旧保护并全量回归。三项分别收口，不合并 PASS。0.42 保留已实施优化与冻结范围；0.43 按既有合同回归，出现越权／撤权失效／授权无法保存／合法问数中断按独立缺陷处理。

> **v0.2 修订（2026-12-14，依委托人授权）**：登记**新增 3 次镜像重建预算**；3 次重建分别绑定 Wave 2（集成候选）、Wave 3（条件触发修复候选）、Wave 4（收口候选固化），并新增「镜像重建预算台账」。开发授权（G-DEV）与正式 UAT 跑次（G-UAT）保持显式确认点，未明示不默认放行。

> **v0.3 修订（2026-12-14，依委托人明示「授权开发与跑次」）**：G-DEV 与 G-UAT 解锁，授权链完整；REQ-0266 三台账阶段同步推进 S2 → S3；Wave 0 起跑。

## 目标

先回答三件事，再各自收口：配置到底读自哪里（A）、一次宽角色保存的时间花在哪一段（B）、监管者能否在 health 200 下看见真实业务停滞并自动恢复（C）。沿用 [AWL 与 HWS 联验规则](lucy-20261213-req0143-req0202-combined-uat-plan.md)，不新增第三套压力环境。

## 当前基线（2026-12-14）

| 域 | 现行阶段 | 已有证据 | 剩余缺口 |
|---|---|---|---|
| **A 配置权威源** | 产品侧未改 | AWL-07 撤权三态 PASS（WAL 侧数据夹具修复）；`identity.ts` fresh 跳过缓存、`acl.ts` 预览优先用调用方 config | A1 隔离文件对照缺；A2 split＋WAL 真实入口回读缺；A3 仅部分（AWL-03／07） |
| **B 反馈与完成时延** | 实现部分落地 | 启动预热 `warmPreviewSourceMap`（`627eb384`）；impact 归属与别名解析（`8dd6423e`，44／44、275／275）；AWL-08 反馈 PASS（「检查中…」26ms／「保存中…」104ms） | 干净候选固化（重建 #1，预算已授权）；API 完成 2,314／5,201ms 为专项 GAP；编译去重／memo 与客户端等待分段未收敛 |
| **C 监管闭环** | 未实现注入 | AWL-10D 等槽与空闲 PASS（GAP：`writeAdmitted` 未置位）；liveness-progress 只读门禁与 `startupReady` 两处断点已修（`2169e790`／`c2d53e8a`） | C1 受控停滞注入缺（AWL-10B BLOCKED）；`processGeneration=1` 与监管代次（≥141）不一致导致 tick 丢弃样本；AWL-10C 进度通道与监管采样不共栈 |

**全局阻塞（三条都依赖）：** ① 开发授权——**已解除**（2026-12-14 明示，G-DEV）；② 镜像重建预算——**已解除**（3 次，G-BUILD）；③ 冻结候选＋`target-3m` named volume（先 `check:target-3m`，仅资源不足不重灌）——**Wave 0 执行中**。

## 差距到 S5

- **授权**：授权链完整（G-BUILD 3 次＋G-DEV＋G-UAT，均 2026-12-14）。Wave 1 与 Wave 3 可开工。
- **A 域**：把「WAL 侧缓解」升级为「产品侧可复核」——隔离文件测试证明 fresh 失效语义（A1），split＋WAL 真实提交入口回读无需重启（A2），增补／撤权前后范围与权限一致（A3）。
- **B 域**：在重建 #1 干净候选上固化启动预热与 impact 修复；对 `[wal][submit]` 与 `[wal][commit-role]` 分段归因，定位 `verifyMs`／`compileMs`／`commitMs` 与客户端 ~1,700ms 等待的可优化阶段；API 完成时延记专项 GAP，不改 2 秒反馈硬线。
- **C 域**：实现经审查的受控停滞入口（health 200 可调度＋三通道无进展），打通 `processGeneration` 注入与进度采样链路，取得 C1–C4 同窗证据。

## 开工前置

1. **开发授权（G-DEV）与正式 UAT 跑次（G-UAT）已获得**（2026-12-14 委托人明示「授权开发与跑次」）；镜像重建预算已授权（3 次，G-BUILD，按台账使用）。
2. 冻结候选：记录 `gitSha`／`gitDirty=false`／`imageId`／`BUILD_REVISION`；`gitDirty=true` 不得作最终候选。
3. `target-3m` named volume 冻结并 `check:target-3m` 退出 0；至少 500 Agent 引用同一被编辑角色、≥2,800 张有效授权表、≥1,400 已启用表。
4. 仓库外 `0600` 管理员凭据；宿主干净窗口；无并行压测；回退开关 `LUCY_WAL_COMMIT_WORKER=0` 就绪。
5. 测试台、Spec、INDEX、跑次模板与 [故障注入能力清单](../qa/uat/suites/authorization-write-liveness/fixtures.md#故障注入能力清单) 就绪。

## 镜像重建预算台账（G-BUILD，2026-12-14 授权 3 次）

| # | 绑定 Wave | 用途 | 门禁 | 状态 |
|---|---|---|---|---|
| #1 | Wave 2 | 三轨合入后的集成候选 | `gitDirty=false`；全套单测＋`npm run typecheck`；`[lucy-acl] preview source map warm`；`processGeneration` 与监管代次一致 | 待执行 |
| #2 | Wave 3（条件触发） | UAT 实测缺陷修复后的候选 | 修复 diff 过 Reviewer 补充审查＋单测全绿；无修复不消耗、顺延保留 | 待执行 |
| #3 | Wave 4 | 收口候选固化 | 重跑保存后哨兵 `event_loop_max <1000ms`、`p99 ≤250ms`；`gitDirty=false` | 待执行 |

纪律：每次重建逐项记录 `gitSha`／`gitDirty`／`imageId`／`BUILD_REVISION`／用途／门禁结果；`gitDirty=true` 不得记为该次重建结果或最终候选；3 次用尽仍无干净候选即停止推进、登记缺口，不默认追加预算。#1 候选未被容器内补丁污染（无 `docker cp`、无容器内改动）时，#3 可登记复用 #1 镜像而不消耗重建次数。

## 定时执行编排（2026-12-14 19:00）

- 触发：委托人 crontab `0 19 14 12 *` → `/Users/zhangxingchen/.ksxc/runbooks/req0266-20261214-1900-runner.sh`（cron 最小环境 `env -i` 下 rex 连通性已验证）。
- 行为：`rex new req0266-1900 --cwd <本仓库> -- ksxc "<启动指令>"`；新会话读本计划与执行包后按序推进；触发日志 `/Users/zhangxingchen/.ksxc/runbooks/req0266-20261214-1900.log`。
- 执行包：`/Users/zhangxingchen/.ksxc/runbooks/req0266-20261214-1900-runbook.md`——含 Wave 0 复检步骤（补 db 容器 → 显式容器名 check → G0 判定）与 Wave 1 三轨任务卡（W1-A／B／C 的任务、独占触碰面、验证方式、禁止项）；口径仍以本计划为准，执行包不另设第二套口径。
- 到点接管：委托人可在 `req0266-1900` 会话窗口直接查看或接管；runner 幂等，误触发重跑只会多开一个会话，不影响台账。

## 多 Agent 角色与职责

沿用 [Agent 执行流水线](../agent-pipeline.md) 的角色语义，在「并行 builder」层展开。Coordinator 由主控承担，其余为可并行的子 Agent；**所有交接走文件，不靠口头上下文**。

| 角色 | 职责 | 是否并行 | 产出 |
|---|---|---|---|
| **Coordinator（主控）** | 批次编排、授权/门禁核验、镜像重建、UAT 串行调度、证据回填、INDEX/Spec 收口 | 串行 | 各 Wave 台账、收口记录 |
| **Builder-A** | 缺陷 A 产品侧：配置缓存失效语义＋隔离文件测试 A1 | 与 B／C 并行 | 代码＋单测＋A 域跑次 |
| **Builder-B** | 缺陷 B 时延收尾：编译去重／memo、`dataPlane` 四回调、客户端等待分段 | 与 A／C 并行 | 代码＋单测＋B 域跑次 |
| **Builder-C** | 缺陷 C：受控停滞入口、`processGeneration` 注入、进度采样接线 | 与 A／B 并行 | 代码＋单测＋C 域跑次 |
| **Reviewer（非作者）** | 每 Wave 末结构化审查 diff／证据与门禁一致性 | 串行（Gate） | `docs/reviews/` 审查记录 |
| **Human（委托人）** | 开发授权、G 确认点、最终验收 | 节点 | 授权／放行 |

## 并行轨路径互斥表（同树并行护栏；冲突即转 worktree）

| 轨 | 代码／文件触碰面 | 与其他轨的互斥声明 |
|---|---|---|
| W1-A | `webui/server/proxy/identity.ts`（`loadConfig`／`getAccessConfig`／`invalidateAccessConfigCache`／`primeAccessConfigCache`）＋ A1 隔离文件单测 | 独占 `identity.ts`；**不碰** `acl.ts` 的 sourceMap 与 `row-policy-preview.ts` |
| W1-B | `webui/server/proxy/row-policy-preview.ts`、`webui/server/runtime/split-wal-write-runtime.ts`、`webui/server/proxy/acl.ts`（sourceMap 复用相关，非 config 传递） | 独占上述文件的时延相关改动；**不碰** `identity.ts`、不碰 C 域运行时 |
| W1-C | `webui/server/runtime/authorization-write-liveness.ts`、`webui/server/runtime/probe-fast-path.ts`、`webui/server/runtime/webui-replace-supervisor.ts`、`scripts/runtime/docker-entrypoint.sh`（`LUCY_WEBUI_PROCESS_GENERATION` 注入） | 独占 C 域运行时与入口脚本；**不碰** `identity.ts`／`row-policy-preview.ts` |
| 共享（串行） | `webui/server/index.ts`（`startColdControlPlane` 中 `warmPreviewSourceMap` 调用点） | 仅在 Wave 2 集成阶段由 Coordinator 统一改，W1 各轨不改 `index.ts` |

> 若 W1-A 必须改 `acl.ts` 的 config 传递，则 W1-A 降级为 Wave 1.5 串行（在 W1-B 合入后），或转独立 worktree，禁止同树并发改同一文件。

## Wave 编排

### Wave 0（串行前置，Gate G0）

- 开发授权（G-DEV）与 UAT 跑次授权（G-UAT）**已核验**（2026-12-14 明示「授权开发与跑次」）；剩余核验：重建预算台账（3 次，G-BUILD）、`target-3m` check、凭据与干净窗口。
- 记录基线：现行候选 `gitSha`、配置摘要、启用表集合、`[wal][submit]`／`[wal][commit-role]` 分段基线、`processGeneration` 与监管代次。
- **G0 出口**：以上全部就绪且 `gitDirty=false` 候选可复现；否则停止，不进入 Wave 1。

### Wave 1（并行 3 轨开发＋单测）

| 轨 | 任务 | 验证方式 |
|---|---|---|
| W1-A | 修正配置缓存失效语义：隔离进程固定配置路径，预读后 TTL 内替换等量不同表，fresh 读取命中新集合；损坏输入明确失败、恢复后再 fresh 成功。**禁止**改实际配置规避 | 隔离文件单测（A1 对照）；`npm run typecheck` |
| W1-B | 时延分段收敛：per-op 编译次数与请求内 memo 命中；`dataPlane` 四回调（installGuard／activatePolicy／confirmCutoff／reconcileGuard）UDS 往返；客户端 ~1,700ms 等待归因。**不跨请求共享未验权限结果** | `row-policy-*`／WAL 单测（44／44、275／275）；`npm run typecheck` |
| W1-C | 受控停滞入口：health 200 可调度＋阻止已受理写／待处理治理读／合法 MCP 实际进展＋独立进展采样；打通 `processGeneration` 注入（`docker-entrypoint.sh`）与进度采样链路 | `authorization-write-liveness` 契约单测；`control-plane-start` 10/10；`npm run typecheck` |

**Review Gate R1**：Reviewer（非作者）结构化审查 W1-A–C 的 diff／单测与门禁一致性，记录落 `docs/reviews/2026-12-14-req0266-wave1-review.md`；BLOCK 项回对应 Builder 修复后复检；PASS 后开 Wave 2。**R1 不得以「单测通过」替代 UAT 结论**。

### Wave 2（串行集成＋镜像重建 #1，Gate G2）

- Coordinator 合入三轨，统一改 `index.ts` 启动预热调用点；`npm run typecheck`、全套单测、`npm run lint:spec-docs` 全绿。
- **镜像重建 #1（集成候选）**：记录 `gitSha`／`gitDirty=false`／`imageId`／`BUILD_REVISION` 并写入台账；容器重启加载新代码后确认 `[lucy-acl] preview source map warm` 与 `processGeneration` 与监管代次一致。
- **G2 出口**：候选可复现、三段基线已记录；任一失败停止，不进入 Wave 3。

### Wave 3（UAT 证据采集；共享栈按域串行／分时）

> `target-3m` 卷与 split＋WAL 候选为共享资源，**同一时刻至多一个重栈在跑**；三域按 A→B→C 分时，不并发压测。每域复用同一次 AWL 操作的不同证据，不另造相同负载。

> **修复触发（重建 #2）**：Wave 3 实测发现产品缺陷需修码时，修复 diff 先过 Reviewer 补充审查＋单测全绿，再消耗重建 #2；无修复则不消耗、顺延保留。

| 域 | 用例 | 判据 |
|---|---|---|
| A | A1 隔离文件、A2 split＋WAL 真实入口回读、A3 增补／撤权前后范围与权限 | AC-A1–A3：fresh 命中新集合、无需重启、范围与权限一致；未确认范围走原保护 |
| B | B1 反馈、B2 完成时延分段、B3 映射复用、B4 权限与影响对象一致 | AC-B1–B4：反馈 ≤2,000ms；API 完成时延逐段记录（超出记专项 GAP）；TTL 到期不产生旧授权；同载荷回执可恢复、异载荷拒绝 |
| C | C1 受控停滞、C2 三间隔确认、C3 自动接管、C4 误杀对照 | AC-C1–C4：health 200 同窗；12 秒内确认停滞；自动接管、原操作唯一终态、下一笔写生效；长写／等槽／空闲不误杀 |

**Review Gate R3**：Reviewer 核对三域跑次、INDEX、证据链与 AC 逐条挂证，记录落 `docs/reviews/2026-12-14-req0266-wave3-uat-review.md`；缺证或未达目标单列，不得改判。

### Wave 4（汇总收口，串行）

- **镜像重建 #3（收口候选固化）**：把最终代码状态固化为干净候选并重跑保存后哨兵（`event_loop_max <1000ms`、`p99 ≤250ms`）；台账记录 `gitSha`／`gitDirty=false`／`imageId`／`BUILD_REVISION`。
- 11 项 AC 逐条挂证：原报告、操作 ID、环境、观测区间、首尝试、剩余缺口。
- 三域**各自**给出结论（PASS／PASS WITH GAP／PASS WITH FINDINGS／BLOCKED），互不替代；`AWL-10B` 的 BLOCKED 不得改写为 PASS。
- 更新测试台 [INDEX](../qa/uat/INDEX.md)、Spec 头部「阶段」推进至 `S5`（仅在三域证据齐备瞬间）、[e2e-ledger](../governance/e2e-ledger.md)、常青需求池阶段码镜像。
- 撰写收口记录 `docs/reviews/2026-12-14-req0266-s5-closure-record.md`；`lint:spec-docs`／`lint:inventory-stage`／`check-e2e-ledger` 全绿。

## 批次门禁与停止条件

- 每 Wave 末 Review Gate PASS 才放行；未过门禁不得写 S5。
- **立即停止当前 Wave**（不回退洗白）：`event_loop_max ≥1000ms`（保存后哨兵）、意外 503／504、`OOMKilled=true`、guard 顺序不一致、保存未落盘、`processGeneration` 与监管代次仍不一致。
- **重建预算用尽**：3 次重建（#1／#2／#3）消耗完毕仍无干净候选 → 停止推进，登记缺口与归因；不默认追加预算。
- 任何 FAIL 项按证据归因后才决定重跑或登记缺口；禁止以「重跑洗白」替代失败归因。
- API 完成时延未压到 2 秒时，**记专项 GAP**，不改 AWL-08 反馈硬线，不反改父套件判定。

## 验收

- 每 Wave 末 Review Gate（R1／R3）PASS 后放行下一 Wave，记录落 `docs/reviews/`。
- 三缺陷域各自产出结论：A 域 AC-A1–A3、B 域 AC-B1–B4、C 域 AC-C1–C4 逐条挂证，允许引用同一次 AWL 操作的不同证据，不合并 PASS。
- 干净候选（`gitDirty=false`）经重建 #1（集成）与重建 #3（收口固化）确认；`processGeneration` 与监管代次一致；`event_loop_max <1000ms`、保存后哨兵 `p99 ≤250ms`。
- 测试台 INDEX 套件行与 `runs/` 落盘证据齐全；`lint:spec-docs`／`lint:inventory-stage`／`check-e2e-ledger` 全绿；缺证项如实单列并挂原因。

## 授权边界

- 委托人 2026-12-14 授权链（全数到位）：① **新增 3 次镜像重建预算**（G-BUILD，按台账使用，不自动追加）；② **开发授权**（G-DEV，S2 → S3，允许改运行代码）；③ **正式 UAT 跑次**（G-UAT）。
- 不提高 576／640 MiB 阈值；不双写者；不手工清锁；不伪造恢复；不改导航信息架构。
- 不重开 `REQ-0171` 已收口范围（scoped §5／§6 已在 `v0.41.0` S5）；`REQ-0143` 不提前于 Wave 4a 退场。
- **≠ git push**；**≠ 可上线**；客户 amd64 出包与现场拓扑取证不在本轮范围。

## 风险与对策

| 风险 | 对策 |
|---|---|
| 三轨改到同一文件（`acl.ts`／`index.ts`） | 按「并行轨路径互斥表」执行；`index.ts` 仅 Wave 2 统一改；冲突即转 worktree |
| 预热把成本移到启动 | 保留启动计时；不以减少校验换提速；启动与保存分段都记录 |
| 缓存掩盖收窄 | 保留真实撤权、合法问数与未收窄对照；fresh 失效必须可复现 |
| 监管故障与常规保存混跑污染计时 | 故障臂独立窗口；恢复后重新确认基线 |
| 共享 `target-3m` 并发争抢 | 同一时刻至多一个重栈；三域分时；跑次前做宿主隔离检查 |
| 宿主模型波动导致时延判定失真 | 固定代码与数据，每次只改一项资源；FAIL 项按证据归因 |
| 重建后仍 `gitDirty=true` | 禁止作为该次重建结果或最终候选；回到干净树重新构建，消耗对应预算 |
| 3 次重建预算用尽仍无干净候选 | 停止推进，登记缺口与归因；不默认追加预算，不洗白 |

## 完成定义

- 11 项 AC（A1–A3、B1–B4、C1–C4）各有对应结论与可复核依据；三域独立收口，不合并 PASS。
- 干净候选（`gitDirty=false`）经重建 #1（集成）与重建 #3（收口固化）确认；`processGeneration` 与监管代次一致；重建台账完整。
- 测试台、Spec、INDEX、e2e-ledger、常青需求池阶段码一致；`lint:spec-docs`／`lint:inventory-stage`／`check-e2e-ledger` 全绿。
- 收口记录落盘；不宣称可上线。

## 非目标

- 不宣称任何条目可上线；不 push；不出客户 amd64 包。
- 不重开 `REQ-0171` 已收口范围；不提前退场 `REQ-0143` 旧保护。
- 不改 576／640 阈值，不引入双写者或手工清锁。
- 不把 `AWL-10B` 的 BLOCKED 改写为 PASS；不以单次诊断宣称 P95。

## Wave 0 预检记录（2026-12-14）

| 项 | 结果 | 说明 |
|---|---|---|
| 授权链（G-BUILD／G-DEV／G-UAT） | PASS | 2026-12-14 委托人三次明示，见 v0.2／v0.3 修订 |
| 治理文档与三台账 | PASS | `lint:spec-docs`／`lint:inventory-stage` exit 0；`check-e2e-ledger` 勾连行 170、违规 0 |
| Docker 环境 | PASS | Server 29.8.2（linux）运行中 |
| target-3m 卷 | PASS（存在） | `lucy-w1a-scale_lucy-demo-data`（2026-12-09 建），宿主 `lucy-w1a-scale-lucy-1` Up 4h healthy |
| check:target-3m | **未过（退出 2）** | 脚本默认容器名 `compose-lucy-1`／`compose-demo-db-1` 与当前栈不匹配：`compose-demo-db-1` 不存在，W1A 栈无 db 容器。复检命令：`UAT_LUCY_CONTAINER=lucy-w1a-scale-lucy-1 UAT_DEMO_DB_CONTAINER=<db容器> npm run uat:scale-baseline:check:target-3m` |
| 干净窗口 | **未达标** | 宿主并行多栈：`lucy-req0246-uat-*`（REQ-0246 UAT）、`compose-lucy-1`（uat-098-s4）、`lucy-s5-build2-20261213-*`、`lucy-w1a-scale-lucy-1`、`zealous_shaw`；与「同一时刻至多一个重栈在跑」冲突 |
| 候选树 | **部分冻结** | 本计划文档与阶段推进镜像已提交（2026-12-14 `0ae6fa08`，pre-commit PASS）；剩余并行会话改动（`docs/qa/uat/CONVENTIONS.md`／`INDEX.md`／suites 等 5 文件＋未跟踪计划 1 件）待其所有者提交；重建前须全树 `gitDirty=false` |

**G0 判定：暂不进入 Wave 1。** 阻塞进度：① 本计划文档与阶段推进镜像**已提交**（2026-12-14 `0ae6fa08`，pre-commit PASS）；剩余：② 停净并行栈或由委托人确认窗口——其余栈属进行中任务，本计划不代停；③ 以显式容器名复检 target-3m，必要时按 `ensure` 幂等补齐（已合格数据不重灌）；④ 并行会话工作树改动待其所有者提交后全树 `gitDirty=false`。
