# REQ-0162 大批量选表导入／启用写韧性（2000～5000）— S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0162 大批量选表导入／启用写韧性（2000～5000）— S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Kscc（基于 `bto-r2` 实测跑次与 `bto-r1` 历史记录复核） |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.0](../specs/lucy-20261202-bulk-table-onboard-write-resilience-spec.md) · [Plan v1.0](../plans/lucy-20261202-bulk-table-onboard-write-resilience-plan.md) · [套件](../qa/uat/suites/bulk-table-onboard/suite.md) · [r2 跑次](../qa/uat/suites/bulk-table-onboard/runs/2026-12-07-cursor-bto-r2/report.md) · [r1 跑次](../qa/uat/suites/bulk-table-onboard/runs/2026-12-06-cursor-bto-r1/report.md) |
| 适用范围 | `REQ-0162` 现行 **2,000–5,000 表**功能合同 S5 收口（0.40 波次 2 · 规模闸核心分母）；**≠ B 档 ≥8,000 表升档合同闭环；≠ 规模闸全绿；≠ 0.40 核心完成；≠ 可上线** |
| 输出位置 | `docs/reviews/2026-12-07-req0162-s5-closure-record.md` |

## 收口判定

修复已随 `160e5945`（合并 `fix/v040-b4-0162-target10k`，干净提交 `babd96ee` / `gitDirty=false`）合入 `lucy-v0.40` 主干。`UAT-SUITE-BULK-TABLE-ONBOARD` 必做用例 `BTO-R0`＋`BTO-01`–`BTO-08` 全 9 项在 [r2 跑次](../qa/uat/suites/bulk-table-onboard/runs/2026-12-07-cursor-bto-r2/report.md)全量闭环：

| 用例 | 对应 | 判定 | r2 实测证据摘要 |
|---|---|---|---|
| BTO-R0 | — | **PASS** | `/api/health` 200（`ktxRuntime.ready=true`）、`/api/readyz` 200；前台 Chromium 1920×1080 登录并连接卡可见 |
| BTO-01 | SC-01 | **PASS** | 前台勾选 **2,000** 表：读结构 **40/40** 批 200（0 failed / 0 rejections）；18 批 Manifest upload（17×deferred＋1×success）；分列计时齐备 |
| BTO-02 | SC-02 | **PASS** | 前台勾选 **5,000** 表（未缩表）：读结构 **100/100** 批 200；51 批 Manifest upload；分列计时齐备 |
| BTO-03 | SC-03 | **PASS** | 350 表分批写入：中间批 `deferred`、末批 `reloadStatus="success"`；`/api/sources` 可见 |
| BTO-04 | SC-04 | **PASS** | 7,600 表全选 **单次**非 dryRun `PUT /enabled-tables` 一次成交（`written: true`），无 N 次完整 PUT |
| BTO-05 | SC-05 | **PASS** | 在途并发第二笔非 dryRun PUT → **429** `CONFIG_WRITE_BUSY`（9 ms），无落盘 |
| BTO-06 | SC-06 | **PASS** | 写窗 30 次展示读轮询全 200，**0×**`DISPLAY_SNAPSHOT_BUSY` |
| BTO-07 | SC-07 | **PASS** | 同窗签发 `demo_agent` MCP token 并 `initialize`＋`lucy_catalog` 成功 |
| BTO-08 | SC-08 | **PASS** | 读／写取消：已写入 600/950 子集诚实可见，重开抽屉可续跑（剩余可选 11,400） |

环境与准入复核：隔离 `target-10k` 栈 **2C/4Gi** 硬限制（未放宽）；跑前／跑后 `npm run uat:scale-baseline:check:target-10k` 均 exit 0（`uat_scale_mysql_xl` `live-tables=12000`，满足 BTO-01≥2000／BTO-02≥5000 水位）；容器峰值内存 2,017.1 MiB、`oom_kill=0`、`RestartCount=0`、`webui-replace`／`startup_deadline` 全程 0 次；真实前台 Chromium 1920×1080 且浏览器／API 耗时分列；产物（network JSON、截图、water-level、baseline check）落盘齐备。

→ **测试台 `UAT-SUITE-BULK-TABLE-ONBOARD` 判 PASS；`REQ-0162` 现行 2k–5k 功能合同升 S5 收口。**

## 历史记录（保留）

- [bto-r1（2026-12-06）](../qa/uat/suites/bulk-table-onboard/runs/2026-12-06-cursor-bto-r1/report.md)：测试台 **FAIL**（BTO-01 读结构超时风暴；BTO-02 BLOCKED＜5000／XL 不可用；R0／03–08 有绿证）。FAIL 根因（ktx 逐表串行读结构 fallback、大 YAML 同步解析冻结事件循环等）已在 `fix/v040-b4-0162-target10k` 修复并由 r2 复验覆盖。
- 阶段一 `target-10k` 冷启稳定性与 `uat_scale_mysql_xl` XL 计数排雷（`webui-replace`／`startup_deadline`＝0、XL `live-tables=12000`）同见 r2 报告，支撑 [REQ-0186](../backlog/entries/REQ-0186-target-10k-scale-baseline.md) 基线但不并入本条合同。

## 边界声明

- 本条仅收口 `REQ-0162` 现行 **2,000–5,000 表**功能合同至 S5。
- **不得**据本次推论「B 档 ≥8,000 表升档合同已闭环」；关闭 [GAP-SCALE-CEILING](../roadmap/lucy-20261204-lucy-0-40-roadmap-progress-checklist.md) 仍需另行升档 Spec 并在 B 档硬水位完成启用表写韧性与后台有界复验。
- **不得**宣称「规模闸已全绿」「0.40 核心完成」或「可上线」：波次 2 其余条目（REQ-0143 等）及五道闸仍有多项红／黄 Gap，0.40 完成判定以 [0.40 核心 check](../roadmap/lucy-20261204-lucy-0-40-core-direction.md) 与受控看板为准。
- 本条 S5 **≠ 可上线**；上线判定由独立 Release Gate 承接。
