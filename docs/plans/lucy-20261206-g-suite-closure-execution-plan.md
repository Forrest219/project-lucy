# 主列车 G-SUITE 收口执行 Plan（修订版 A→B→C→D）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 主列车 G-SUITE 收口执行 Plan（修订版 A→B→C→D） |
| 文档类型 / 版本 | 执行 Plan / v0.1 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Codex（主会话） |
| 委托人 | xingchen |
| 基于材料 | [G-DAY0 Day-0 跑次](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-final/report.md) · [G-SUITE-WRC r1 跑次](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-06-gday0-wrc-r1/report.md) · [作战进度板](../roadmap/lucy-20261203-s2-s3-s4-dependency-progress.md) · [S3→S4 执行拆分](lucy-20261205-s3-to-s4-execution-task-plan.md) |
| 适用范围 | 0.40 主列车 R3 出口（G-SUITE-CDP／LCR／WRC／RWD）收口；REQ-0162 BTO r2 仅作观察项 |
| 状态 | **执行中**（2026-12-06 委托人明示：按修订版 A→B→C→D 落盘并开工，回写每步状态）。进展：A 完成（主栈 `uat-scale-%` 清理＋lessons 登记）；B 步[《WRC01 修复 Plan》](lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md) **v1.1 已终稿确权**（2026-12-06，预算倒逼＋摘要化升级路径），待申请开发授权；**C 完成（LCR 工具面子集 PASS＋RWD-403 复现落盘＋CDP-06/07 PASS＋CDP-01 注入 BLOCKED 预检落盘）**；D 未开工（待 C 步收口＋开发授权） |
| 授权边界 | 本 Plan 只覆盖取证、诊断、文档与 UAT 脚本修正；**宽 Role 写路径的运行代码修复须经 B 步产出的修复 Plan 终稿确权后另行开发授权**，本 Plan 不替代该授权 |
| 验收 | A 步主栈干净＋lessons 登记完成；B 步产出修复 Plan v1.1 终稿确权；C 步并行子集分项落盘；D 步候选 v2 串行错峰重跑四套 `G-SUITE-*` 全套有证并同步 INDEX／e2e-ledger／进度板 |

## 目标

按修订版 **A → B → C → D** 顺序推进 0.40 主列车 R3 出口（`G-SUITE-CDP`／`LCR`／`WRC`／`RWD`）的取证、归因、修复衔接与统一重跑收口，使四套套件均形成可核验的落盘跑次证据（PASS 或明确 FAIL 归因），再逐条主张 S5；`REQ-0162` BTO r2 仅作观察项，AOC（`REQ-0170`）属 R4 另授权，不在本闭环。

## 开工前置

1. 隔离栈 `lucy-gday0`（split WAL 权威，2C/4Gi，`target-3m` 全夹具，水位 check exit 0）与候选 `lucy-v0.40@750f43bc` 就绪。
2. 委托人明示按修订版 A→B→C→D 落盘并开工；D 步运行代码修复须以 B 步修复 Plan 终稿确权及另行开发授权为硬前置。

## 背景与现状（SOT）

- 候选：`lucy-v0.40@750f43bc`（`gitDirty=false`），镜像 `sha256:503b3fc8…`，隔离栈 `lucy-gday0`（split WAL 权威，2C/4Gi，target-3m 全夹具，水位 check exit 0）。
- seed↔WAL 兼容已通过「先灌 legacy → 一次性 `stage-access-wal` 导入」执行顺序解决（无需改代码）。
- **产品级缺陷（唯一一类）**：宽 Role 写路径在 WAL 权威候选上触发 `rss-replace`——control-plane 因宽 Role 编译 RSS 超预算被 REQ-0143 看门狗替换，替换窗口吞写请求（dryRun PATCH http=000，两次稳定复现，零写入）；20 表小 Role 对照返回 200 → 规模触发。与 INDEX 既有 CDP-08／WRC-01「宽 Role 预览触发控制面替换」同缺陷面。
- 其余本轮发现为执行／环境层（runbook／lessons 范畴）：seed 执行顺序、supervisor circuit 状态回写顺序、buildx 网络受限路径、**audit seed 漏传 `UAT_LUCY_CONTAINER` 误写主 demo 栈**。

## A：清理与分流（先做）

1. 清理主 demo 栈（`compose-lucy-1`）误灌的 `uat-scale-%` 审计造数（幂等 delete＋select 复核）。
2. 运行手册／lessons 分流登记：seed↔WAL 执行顺序、fresh WAL 栈初始化顺序（stage→restart→清 circuit state）、buildx 离线路径、audit seed 的 `UAT_LUCY_CONTAINER` 默认值陷阱（script 层修正建议落 lessons）。
- 出口：主栈干净；lessons 登记完成。

## B：宽 Role 写路径归因诊断

**首个诊断问题**：替换是「仅宽 Role 触发」还是「2C/4Gi 下策略编译 RSS 普遍偏高（小写也会触发）」——wrc-r1 观察中小 Role dryRun 后出现 gen7/8 是否为余波。

1. 对照采样：小 Role（20 表）／中 Role／宽 Role（2800 表）绑定 dryRun 期间 control-plane RSS、编译耗时、替换事件的时间对齐；≥5 样本每档。
2. Heap／allocation 采样：宽 Role dryRun 期间 control-plane 堆快照与编译热点，归因到模块（reactive state 重建／watcher 全量重载／gate 同步计算）。
3. 替换窗口请求保活现状：`process-drain` inFlight 行为、admission-pause 标记、客户端重试语义。
4. 产出《宽 Role 写路径修复 Plan》（显式 SC：宽 Role 绑定写 200＋零替换＋替换窗口请求不丢失；AC 含样本数与计时门限），终稿确权 → 申请开发授权。
- 出口：修复 Plan 终稿确权；开发授权获得（或未获得则 C/D 按现有状态继续）。

## C：并行子集取证（与 B 开发并行）

1. **LCR 主路径子集**（最独立）：AC4/5/8/9/10 逐条在 `lucy-gday0` 复验，落盘分项跑次。
2. **RWD-403 复验**：Ops 来源工具落盘后同窗 MCP 协议与权限行为。
3. **CDP-04/06/07 窄路径**：授权 ACK、跨域独立写、同操作重放、存量迁移中断恢复（无浏览器臂）。
4. **CDP-01 故障注入脚本化**：控制面退出/高压/语义发布争用注入器（复用 supervisor IPC 与 t10-cutover 既有机制）。
- 边界：性能类用例（CDP-09 C20→C50）**错峰串行**；每套落盘到各自 `runs/2026-12-06-*/`；BTO r2 等浏览器+XL 夹具就绪后另排。

## D：修复候选与统一重跑

1. 按 2026-12-07 委托人 D2 裁定，Gate A 通过后，以当前 `lucy-v0.40` 主干叠加获准的水位修复构建批 2A 统一候选。记录构建提交及镜像摘要，干净树构建（`gitDirty=0`）。候选包含已合入主干的 0162、0196、0115。
2. **串行错峰**统一重跑：G-SUITE-WRC 全套（含真实前台 Chrome 1920×1080 浏览器臂）→ CDP-02/08/09 → LCR／RWD 全量；每套落盘并同步 INDEX/e2e-ledger/进度板。
3. 边界：AOC（REQ-0170）属 R4 另授权，不在本闭环；BTO r2 单独排期。
- 出口：四套 G-SUITE-* 全套有证（PASS 或明确 FAIL 归因）→ 逐条主张 S5。

## 验收

1. **A 步**：主 demo 栈（`compose-lucy-1`）无残留 `uat-scale-%` 审计造数，且 4 项运行手册陷阱已登记 `docs/lessons/`。
2. **B 步**：对照采样与堆归因落盘，产出的[《WRC01 修复 Plan》](lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md) v1.1 终稿确权。
3. **C 步**：LCR 主路径子集、RWD-403、CDP-04/06/07、CDP-01 注入预检分别落盘至对应套件 `runs/2026-12-06-*/`。
4. **D 步**：宽 Role 修复候选 v2（`gitDirty=0`）串行错峰重跑四套 `G-SUITE-*`（WRC 含真实前台 Chrome 1920×1080 浏览器臂），全套形成可核验落盘证据（PASS 或明确 FAIL 归因）。

## 完成定义

1. A→B→C→D 四步跑次均已落盘至各自 `docs/qa/uat/suites/*/runs/`。
2. `docs/qa/uat/INDEX.md`、`docs/governance/e2e-ledger.md`、作战进度板与本 Plan「状态」字段保持单一现值且同步更新。
3. 禁止口头绿；拦截项如实记 `FAIL`／`BLOCKED`；四套有证后再逐条主张 S5（本 Plan 不替代运行代码开发授权，也不表示可上线）。

## 风险

- **共享栈与环境污染**：`audit seed` 漏传 `UAT_LUCY_CONTAINER` 易误写主 demo 栈；须显式指定隔离栈并遵循 `legacy → stage-access-wal → restart → 清 circuit state` 顺序。
- **并发测压相互干扰**：性能类用例（如 CDP-09 C20→C50）与四套统一重跑须串行错峰，避免互相污染延迟与 RSS 采样。
- **授权与状态漂移**：宽 Role 运行代码修复须待 B 步 Plan 终稿确权后另行开发授权，不得借本执行 Plan 越权改代码；每步完成后须同步三台账，防止单一现值漂移。

## 状态回写纪律

每一步完成后：跑次落盘 → INDEX/e2e-ledger 同步 → 进度板对应行更新 → 本 Plan「状态」字段保持单一现值。禁止口头绿；拦截项如实记 FAIL/BLOCKED。
