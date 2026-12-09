# 宽 Role 写路径 RSS 风暴修复 Plan（D 步草案 v0.1）【SUPERSEDED → v1.1】

| 元数据 | 内容 |
|---|---|
| 文档名称 | 宽 Role 写路径 RSS 风暴修复 Plan（D 步草案） |
| 文档类型 / 版本 | 修复 Plan / v0.1-draft |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Codex（主会话） |
| 委托人 | xingchen |
| 基于材料 | [WRC r1 跑次](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-06-gday0-wrc-r1/report.md) · [归因诊断](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-06-gday0-wide-write-diag/report.md) · [收口执行 Plan](lucy-20261206-g-suite-closure-execution-plan.md) · [LCR C 子集](../qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-06-gday0-c-subset/report.md) |
| 适用范围 | `lucy-v0.40` 主列车：REQ-0172（宽 Role 写路径）、REQ-0171（控制面替换窗口）、REQ-0143（看门狗保活）交叉面 |
| 状态 | **S5.superseded｜已替代（2026-12-06）**：由 [v1.1 终稿确权](lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md) 吸收本草案全部根因与修复方向并收窄为 T1–T4＋预算倒逼验收；本文件仅留作修订轨迹。2026-12-09 起 v1.1 亦被 [REQ-0172 v2 Plan](lucy-20261202-wide-role-cartesian-elimination-plan.md) 取代，后续动作以 v2 Plan 为唯一真源（统一架构合同 §7.2 F-08） |
| 授权边界 | 本文档已替代归档，不授权任何运行代码改动；现行唯一真源见 [v1.1 终稿确权](lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md) |
| 验收 | 无（已替代归档）；验收门禁与指标以 [v1.1 终稿确权](lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md) 为准 |

## 目标

已替代归档，不按本草案实施；现行修复目标与预算倒逼口径以 [v1.1 终稿确权](lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md) 为准。

## 开工前置

已替代归档（不适用）；实际开工前置与开发授权要求以 [v1.1 终稿确权](lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md) 为准。

## 完成定义

本草案已由 [v1.1 终稿确权](lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md) 取代并在头部与 `docs/plans/README.md` 标明替代指针，不再作为执行依据。

## 1. 问题陈述（证据摘要）

- `PATCH /api/admin/agents/:userId`（dryRun，绑定 `uat_role_wide_3k` 2800 表）→ `previewWrittenAgent` → `previewAgentPermissionsForAdmin`（webui/server/proxy/acl.ts:3472）→ `resolveEffectivePermissions` 对宽 Role **同步逐表展开**。
- 实测：宽 Role（2800 表）预览 **175,036 ms／+340.4 MiB**（小 Role 20 表：167 ms／+26.5 MiB）；叠加基线 ~310 MiB 越 640 MiB 看门狗预算 → `rss-replace`；事件循环冻结 175 s 期间请求被替换窗口丢弃（http=000，两次复现，零写入）。
- 小 Role 对照 200 → **规模触发的超线性展开**，非端点缺陷；与 INDEX 既有 CDP-08/WRC-01 同缺陷面，最终候选 `750f43bc` 上未修复。

## 2. 修复范围（MECE）

| 编号 | 修复点 | 模块 | 目标 |
|---|---|---|---|
| F-1 | **预览增量/摘要化**：agent 绑定 dryRun 不逐表对象化；默认返回计数＋分组摘要，`sources` 详情惰性化 | `acl.ts resolveEffectivePermissions` / preview 契约 | 宽 Role 预览 ≤ 3 s；heapDelta ≤ 60 MiB |
| F-2 | **`freshSourceMap` 默认改 false**：源表映射按 ktx.yaml/enabled_tables digest 缓存复用（当下每次调用重建，暖建 997 ms／+144 MiB） | `acl.ts`（3472/3396/3425 等调用点） | 预览不再触发全量源映射重建 |
| F-3 | **编译让出**：预览长任务切片让出事件循环（chunked yield 或 worker） | `resolveEffectivePermissions` 展开循环 | 事件循环最大停顿 ≤ 100 ms/片 |
| F-4 | **替换窗口请求保活**：admission-pause 期间新写入队列/凭证化，替换后恢复而非丢弃 | `process-drain`/admission-pause/`authorization-write-liveness.ts` | 替换窗口内写请求不丢失（有证恢复） |
| F-5 | **拒绝层一致性**（LCR 发现 F1）：授权门禁先于参数校验，白名单外工具统一 `tool_forbidden`/`ops_not_granted` 形状 | `mcp-proxy` 工具入口 | 无权调用 `lucy_query` 不再返回参数校验误导错误 |
| （观察） | 看门狗预算校准 | supervisor | **最后手段**：仅当 F-1–F-3 落地后仍压线才动阈值，且按规模档对齐而非放宽掩盖 |

**明确排除**：KTX 源码、seed 脚本默认容器名护栏（登记 lessons 待规范统一）、浏览器 UI 改动（浏览器臂另行跑次）。

## 3. 验收门禁（候选 v2 重跑）

1. **定向单测**：F-1 摘要化后宽 Role 预览 ≤3 s；F-2 digest 命中零重建；F-3 事件循环切片；F-4 注入替换窗口写请求有证恢复；F-5 拒绝形状断言。
2. **候选 v2 干净构建**（gitDirty=0，只含本 Plan 变更）＋ELF 门禁。
3. **统一重跑（串行错峰）**：
   - `G-SUITE-WRC` 全套（WRC-R0/01–07，含真实前台 Chrome 1920×1080 浏览器臂抓包 `predicates.length===1`）
   - `G-SUITE-CDP` CDP-02/08/09（浏览器 E1–E30、C20→C50 配对，错峰）
   - `G-SUITE-LCR` 全量（含 07B 故障注入臂）；`G-SUITE-RWD` 全量
   - C 步未覆盖子集（RWD-403、CDP-04/06/07、CDP-01 注入脚本）一并补齐
4. 每套落盘 `runs/2026-12-XX-*/`，同步 INDEX/e2e-ledger/进度板；四套全绿才逐条主张 S5。

## 4. 风险与依赖

- F-1 摘要化改变 preview 契约 → 前端预览面与既有断言需同步适配（浏览器臂回归一并验证）。
- F-4 涉及 drain/看门狗语义，须与 REQ-0143 授权写保活现有行为兼容（已有 RACS 重放基建，优先复用）。
- F-2 缓存失效边界：源表映射 digest 必须覆盖 manifest/semantic 变更，避免脏读（对照 REQ-0173 去重语义）。
- 依赖：本 Plan 终稿确权 → 开发授权 → 开发（独立分支/worktree，串行共享文件）→ 候选 v2 构建。

## 5. 授权申请

请委托人确权本 Plan（v0.1 或修订后 v0.2），并授权：
1. 运行代码修复开发（范围＝F-1–F-5）；
2. 候选 v2 干净构建与四套统一重跑（含真实前台 Chrome 浏览器臂）。
确权后按收口执行 Plan 的 D 步推进；本草案 ≠ 开发授权。
