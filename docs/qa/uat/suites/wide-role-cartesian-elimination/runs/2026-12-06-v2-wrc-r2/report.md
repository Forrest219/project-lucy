# WRC r2 — 候选 v2（v1.1 T1–T4 + CR2-fix）实机复验：`rss-replace` 仍触发

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-06 |
| 候选 | `lucy-v0.40@8d463948`（干净树，`gitDirty=false`；含 v1.1 T1–T4＋CR2-fix） |
| 镜像 | `project-lucy:v2-candidate`＝`sha256:551f46f780cb70028e1c49ccbfc5d667feed8ad030b300dc31bbcf50a74987a9`（arm64；ELF 门禁 PASS） |
| 环境 | 隔离 `lucy-v2-wrc`（split WAL 权威，target-3m 全夹具，2C/4Gi，水位 check PASS） |
| 结果 | **FAIL**（dryRun PATCH 宽 Role 后 RSS 303→1083 MiB，`budget_rss_replace` 替换，HTTP=000 请求丢失；两次取复复现） |

## 取证时序（r2，采样曲线＋事件对时）

| 时刻 | 事件 | RSS（sampled） |
|---|---|---|
| T0（PATCH 发出） | `PATCH /api/admin/agents/uat_agent_001` dryRun roles→`uat_role_wide_3k` | 303 MiB |
| ~5 s | 宽 Role `previewWrittenAgent` 单编译展开中（预览收敛后仅 1 次） | 586–682 MiB |
| T+2 s | 回落与健康后端工作负载 | 623–624 MiB |
| T+5 s | **超线性爬升**（展开对象驻留） | 831 → 1008 |
| ≈ T+7 s | `budget_admission_pause` 658→667 → **`budget_rss_replace`（775 MiB）** → `child_replace` | 1083（进程死） |
| 结果 | curl http=000（22.6 s），`policyRev` 无增量（零写入） | — |

supervisor 事件序列：`08:58:51 admission_pause(658) → 08:58:53 resume(531) → 08:58:56 pause(667) → 08:58:58 budget_rss_replace(775) → child_exit → spawn backoff → ready`。

## 判定

- **v1.1 验收 3（硬指标）FAIL**：宽 Role dryRun 仍触发 `rss-replace`、请求替换窗口内丢失，服务不返回 200。
- **v1.1 验收 1（编译收敛）达成已知范围**：请求内 `previewAgentPermissionsForAdmin` 调用已收敛至 ≤1 次（T1–T3 生效）；T4 spy 断言锁定幂等重绑 = 0 次（复用），constraints 变更 = 2 次（before/after 各 1）。
- **根因细化（是本批最关键的运行数据）**：单次宽 Role `previewWrittenAgent`（2800 表，20 RLS inlined）**自身**已超预算（诊断面折算单次 ~175 s／+340 MiB）——共式收敛只能去掉重复调用，**单次成本仍然要干掉**。这正是 Plan v1.1 的「升级处置」条：预览须摘要化／切片让出（惰性分页），仅收敛次数不能通过硬指标。

## 直接升级起跑线（待另行确权，不在本批准入）

1. **预览摘要化（v1.1 升级处置）**：`previewWrittenAgent` 返回计数＋分组摘要（`sources.length` 以聚合而非对象数组），`capabilities`/`sources` 详情按需分页拉取；dryRun 响应保留。**需变更 preview 契约 → 委托人单独确权**。
2. **编译切片让出**（先做）：`resolveEffectivePermissions` 展开循环按 chunk（如 200 表/批）`scheduler.yield()`，事件循环可调度 → supervisor 可探活；单请求 RSS 不变但替换窗内请求仍可死亡？——仍需解析降热度。
3. **freshSourceMap 缓存（T5，次要）**：降低冷启动前先清相 997 ms／+144 MiB；不解除主病原。可并入②或独立小修。

## 边界

- v2 修复在**单请求重复编译**方向已生效（验收 1 达成）；本跑次证明**「宽 Role 预览单次展开」本身**是下一道硬脊；须按 v1.1「升级处置」走摘要化/切片让出，**另立专项确权**。
- 浏览器臂（WRC-01 前台 Chrome 1920×1080）ledger BLOCKED（无真实前台在 CLI 环境）；浏览器行为证据在服务端修复后再跑。
- ≠ v1.1 验收 3 通过；≠ 功能合同收口；≠ 可上线。
