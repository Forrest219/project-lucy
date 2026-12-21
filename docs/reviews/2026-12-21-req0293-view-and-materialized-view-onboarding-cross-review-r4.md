# REQ-0293 视图与物化视图接入 — 第 4 轮（Kimi Code CLI）对抗性评审

| 元数据 | 内容 |
|---|---|
| 文档类型 | Review（独立对抗性评审记录） |
| 评审对象 | [Spec v0.4-draft](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v0.4-draft](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) · [需求正文](../backlog/entries/REQ-0293-view-and-materialized-view-onboarding.md) |
| 上游记录 | [第 1 轮](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r1.md) · [第 2 轮](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r2.md) · [第 3 轮](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r3.md) |
| 评审方式 | Kimi Code CLI 2.10.1（`kimi -m kimi-code/kimi-for-coding -p`），只读提示词；运行前后 `git status` 哈希一致，确认未改文件 |
| 评审日期 | 2026-12-21 |
| 结论 | **修订后可交终稿确权（S2）**（1 高／3 中／2 低） |
| 复评基线 | 修订后为 [Spec v0.5-draft](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v0.5-draft](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) |
| 声明 | 只读评审；未改运行代码；SC 未执行；未终稿确权；未开发授权 |

## 1. 发现总表

| ID | 严重度 | 位置 | 源码事实与问题 | 处置（v0.5-draft） |
|---|---|---|---|---|
| R-01 | 高 | Spec §3.1／§1.3；Plan T0；`ktx.ts:298-308`、`catalog-show.ts:3` | 错误码判定设计已回写，但**错误码可达性未列入取证清单**：原生 MySQL／PG／SQL Server 走 `ktx sql` 只回传 `exitCode`＋`stderr` 文本，数字码是否稳定出现未核实；外部 Catalog 走 `mysql2` 可取 `errno`，Doris／SelectDB 映射未验证 | **已回写**：§1.3 增第 7 项 C 级；T0 增该取证项；§3.1 补文本回退（`ER_NO_SUCH_TABLE`／`command denied` 等，沿用 `schema-structure-batch.ts:101-108` 先例） |
| R-02 | 中 | Spec D8／D3；`project.ts:301-304`、`live-table-discovery.ts:497-512` | `unknownObjects` 只有名字无类型定义与生产者；`PresenceResult` 三态接入无设计行 | **已回写**：定义 `unknownObjects: Array<{table, reason}>` 的生产者／API／渲染；明确 `PresenceResult` 维持 `ok`／`missing`／`not_completed`，权限／超时／截断降级 `not_completed`＋reason，不新增第四态 |
| R-03 | 中 | Spec D5；`ktx-yaml-write-lock.ts:7-19`、`:11` | `withKtxYamlWriteLock` 为进程内 promise 链，无跨进程互斥；`live-table-worker.ts` 存在独立写者；复用该锁会触发 `sharedConnectionCapabilitySnapshotRegistry.invalidate("*")` 副作用 | **已回写**：D5 明确同进程复用、跨进程文件锁或单写者约束；要求评估 capability invalidate 副作用，不可接受则剥离独立锁 |
| R-04 | 中 | Spec D6／SC-04；`index.ts:1817`、`schema-manifest-append.ts:2, :55` | dryRun 默认 true 已核实一致；append 为 create-only，重复追加返回 `TABLE_ALREADY_EXISTS`，视图列变化需重写的覆盖语义未冻结 | **已回写**：D6／SC-04 冻结「重复追加报错、列结构变化走 PUT 全量 Manifest」；T4 加幂等回归 |
| R-05 | 低 | Spec 交互评审；Plan T9 | Q1–Q6 全「未评」可接受，但转正时点未写入正文 | **已回写**：Plan 开工前置第 8 条＋T9 要求浏览器验证时逐条转「通过」或记录豁免理由 |
| R-06 | 低 | Spec §1.2 | 行号微偏：`types.ts` 联合在 `:328`（写 `:325`）；`EventsFile version` 在 `:415`（写 `:414`） | **已回写**：校准两处行号 |

## 2. B1–B5 闭合判定

| ID | 判定 | 残留（v0.4） | v0.5 处置 |
|---|---|---|---|
| B1 存在性探测 | 部分闭合 | 错误码可达性未取证、未列入 C 级／T0；Doris 映射未验证 | 已补 C 级第 7 项、T0 取证与文本回退 |
| B2 missing 语义 | 已闭合 | `unknownObjects` 未定义 | 已定义 |
| B3 交互范围 | 部分闭合 | E5 搜索／选中态需新增；Q1–Q6 无转正时点 | 已补转正时点；E5 在白名单内可实现 |
| B4 主路径端点 | 已闭合 | 覆盖／追加语义未冻结 | 已冻结 create-only＋PUT 重写 |
| B5 sidecar | 已闭合（设计层） | 跨进程锁与 capability invalidate 副作用 | 已补锁范围与副作用评估 |

## 3. K1–K10 核验摘要

- **K1 错误码判定**：部分可证；原生通道未核实（R-01）。
- **K2 兼容性**：基本说清；`unknownObjects` 与 `PresenceResult` 缺口（R-02）。
- **K3 白名单可实现性**：可实现，无不可实现项。
- **K4 dryRun 与写语义**：dryRun 已冻结；覆盖语义未冻结（R-04）。
- **K5 sidecar 锁**：同进程可行、跨进程不可行、副作用未评估（R-03）。
- **K6 未核实当已通过**：未发现，唯 R-01 游离在 C 级清单外。
- **K7 安全／只读边界**：未发现放宽。
- **K8 T0–T10 ↔ SC**：1:1 可追踪。
- **K9 矩阵正交口径**：可执行；对象类型维度待 T7 落文档。
- **K10 与源码矛盾**：无实质矛盾；两处行号微偏（R-06）。

## 4. 门禁与遗漏

- 本报告不代替 S2 终稿确权；确权前需完成 R-01～R-04 修订（文字级），R-05／R-06 并入同批。
- 仍未执行（按规属 S3 后）：外部 Catalog 目标版本取证、PostgreSQL MV、SQLite 运行库、KTX 未知键、前端构建、浏览器 E1–E9、纯 MCP、权限回归。
- §1.3 七项 C 级未清项维持，对应 SC 不得写 PASS。
- 交互评审 Q1–Q6 维持「未评」，须在 T9 浏览器验证时逐条转正。

## 5. 报告声明

本报告为只读评审；未修改任何文件，未改运行代码，未执行 git 写操作，未运行 Docker；SC 未执行；未终稿确权；未开发授权。
