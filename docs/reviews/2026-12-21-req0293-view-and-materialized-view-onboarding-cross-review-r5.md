# REQ-0293 视图与物化视图接入 — 第 5 轮（Kimi Code CLI 第 2 轮）对抗性复核

| 元数据 | 内容 |
|---|---|
| 文档类型 | Review（独立对抗性复核记录） |
| 复核对象 | [Spec v0.5-draft](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v0.5-draft](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) · [需求正文](../backlog/entries/REQ-0293-view-and-materialized-view-onboarding.md) |
| 上游记录 | [第 1 轮](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r1.md) · [第 2 轮](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r2.md) · [第 3 轮](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r3.md) · [第 4 轮（Kimi）](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r4.md) |
| 评审方式 | Kimi Code CLI 2.10.1（`kimi -m kimi-code/kimi-for-coding -p`），只读提示词；运行前后 `git status` 哈希一致，确认未改文件 |
| 评审日期 | 2026-12-21 |
| 结论 | **修订后可交终稿确权（S2）**（1 高／1 中／3 低） |
| 复评基线 | 修订后为 [Spec v0.6-draft](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v0.6-draft](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) |
| 声明 | 只读评审；未改运行代码；SC 未执行；未终稿确权；未开发授权 |

## 1. 新增发现

| ID | 严重度 | 位置 | 源码事实与问题 | 处置（v0.6-draft） |
|---|---|---|---|---|
| N1 | 高 | Spec §3.1 MySQL 行、D3；Plan T0 | MySQL `SHOW` 系命令按账号权限过滤：存在但无任何权限的对象，`SHOW CREATE TABLE` 可返回 1146，与权限不足误判 `missing` 只隔一步；该误判会经 D8 产出 `missing` 事件／`PresenceResult.missing`，复现本条要消除的误报删除。PostgreSQL 与 SQL Server 行已有权限先决校验，唯独 MySQL 行没有 | **已回写**：§3.1 MySQL 行补「1146 时对同 schema 已知存在对象做对照探测，对照也 1146 判 `unknown(permission_denied)`，对照成功才判 `missing`」；§1.3 第 7 项与 T0 增补该取证项 |
| N2 | 中 | Spec SC-08 ↔ Plan T3／T6；`project.ts:2379-2410` | SC-08 要求 `PresenceResult.missing` 只由确认不存在产生，但 Plan 无任务点名 `defaultPresenceCheck` 改造；T0 的 BLOCKED 映射漏 SC-04（KTX ingest 扫描行为直接决定「写入 Manifest 后启用成功」） | **已回写**：T3 补 `defaultPresenceCheck` 经 `probeObjectExistence` 接线；T6 补消费端按 `not_completed`＋reason 展示；T0 BLOCKED 映射补 SC-04 |
| N3 | 低 | Spec §3.1 文本回退 | 文本回退未规定多模式同时命中时的优先级；先例 `failureReason`（`schema-structure-batch.ts:102-106`）为 timeout→permission→missing，若按列表顺序匹配会把 `denied`＋`doesn't exist` 复合消息误判 missing | **已回写**：§3.1 冻结 `timeout → permission → missing` 优先级 |
| N4 | 低 | Spec §1.2 | `PresenceResult` 行号漂移（写 `:301-305`，实为 `:301-304`）；`enabled-table-identity.ts` 实际位于 `webui/src/lib/` | **已回写**：校准两处引用 |
| N5 | 低 | Spec §3 标题、§9 修订记录；Plan 开工前置 1 | 版本标签残留：§3 仍写 v0.3、Plan 开工前置仍写 v0.3、§9 修订记录非时序 | **已回写**：统一 v0.6 基线并按时序重排 |

## 2. R-01–R-06 闭合判定

| ID | 判定 | 残留（v0.5） | v0.6 处置 |
|---|---|---|---|
| R-01 错误码可达性 | 已闭合 | 文本回退优先级未冻结（N3）；MySQL 权限过滤 1146 歧义未取证（N1） | 已补优先级与对照探测 |
| R-02 `unknownObjects`／`PresenceResult` | 已闭合（文字层） | API 端点未点名；消费端接线未落任务（N2） | 已落 T3／T6 |
| R-03 sidecar 锁／副作用 | 已闭合（设计层） | 副作用评估属实现期，计划内 | 保持 |
| R-04 append 幂等语义 | 已闭合 | 无 | 保持 |
| R-05 Q1–Q6 转正时点 | 已闭合 | 无 | 保持 |
| R-06 两处行号 | 已闭合 | 本轮新发现另两处漂移（N4） | 已校准 |

## 3. 任务二结论

- **与源码矛盾**：无实质矛盾；抽核 20 余处引用中 18 处逐行吻合，2 处行号／路径漂移（N4）。
- **不可执行验收**：无；SC-01–SC-12 均有可构造证据与失败态。
- **安全／只读／权限边界**：未发现放宽；`proxy/acl.ts`、字段围栏、KTX 上游、SC-12 白名单与 sidecar 不写 Manifest 均保持。
- **SC 与 Plan 脱节**：1 处（N2），已落 T3／T6／T0。
- **未核实当已通过**：未发现；§1.3 七项维持 C 级且 T0 逐项对应。
- **文本回退新风险**：N1＋N3，已修复。

## 4. 门禁与遗漏

- 本报告不代替 S2 终稿确权；确权前需完成 N1、N2 修订，N3–N5 并入同批。
- 仍未执行（按规属 S3 后）：T0 全部 B 级取证、SC-01–SC-12、T9 前台浏览器 E1–E9、纯 MCP、权限回归。
- 交互评审 Q1–Q6 维持「未评」，须在 T9 转正。
- 需求正文与 Spec 状态行的轮次镜像需在下一批同步（本轮已更新至第 5 轮）。
- 本轮未跑 `lint:spec-docs`／`lint:e2e-ledger`（只读评审）；`main` 与 `290a6324` 一致性未重新校验。

## 5. 报告声明

本报告为只读评审；未修改任何文件，未改运行代码，未执行 git 写操作，未运行 Docker；SC 未执行；未终稿确权；未开发授权。
