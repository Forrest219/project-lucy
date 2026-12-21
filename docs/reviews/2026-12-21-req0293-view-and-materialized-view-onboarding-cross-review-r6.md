# REQ-0293 视图与物化视图接入 — 第 6 轮（Kimi Code CLI 第 3 轮，最终）对抗性复核

| 元数据 | 内容 |
|---|---|
| 文档类型 | Review（独立对抗性复核记录） |
| 复核对象 | [Spec v0.6-draft](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v0.6-draft](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) · [需求正文](../backlog/entries/REQ-0293-view-and-materialized-view-onboarding.md) |
| 上游记录 | [第 1 轮](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r1.md) · [第 2 轮](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r2.md) · [第 3 轮](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r3.md) · [第 4 轮（Kimi）](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r4.md) · [第 5 轮（Kimi）](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r5.md) |
| 评审方式 | Kimi Code CLI 2.10.1（`kimi -m kimi-code/kimi-for-coding -p`），只读提示词；运行前后 `git status` 哈希一致，确认未改文件 |
| 评审日期 | 2026-12-21 |
| 结论 | **修订后可交终稿确权（S2）**（1 高／1 中） |
| 复评基线 | 修订后为 [Spec v0.7-draft](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v0.7-draft](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) |
| 声明 | 只读评审；未改运行代码；SC 未执行；未终稿确权；未开发授权 |

## 1. 新增发现

| ID | 严重度 | 位置 | 源码事实与问题 | 处置（v0.7-draft） |
|---|---|---|---|---|
| F-01 | 高 | Spec §3.1 MySQL 行 | 对照探测二步判定方向正确，但**缺「无可用对照对象」回退规则**：schema 下连接无任何已启用表、或全部已启用表对账号均不可见时如何判定未规定；若实现者直接判 `missing`，正好复现 N1 要消除的误报删除路径（D8 → `missing` 事件／`PresenceResult.missing`） | **已回写**：§3.1 冻结「无可用对照对象时不得判 `missing`，一律 `unknown(probe_error)` 并记录原因」 |
| F-02 | 中 | Spec §1.3 第 7 项；Plan T0；SC-03 | 「存在但无权限对象，`SHOW CREATE TABLE` 也返回 1146」是经验前提，未实证且未列入取证清单；若 MySQL 按对象授权（账号可见对照表、不可见目标），「对照成功＋目标 1146 → `missing`」仍可能误报 | **已回写**：§1.3 增第 8 项「MySQL 权限隐藏对象真实错误码」；T0 增该取证项；§3.1 判 `missing` 收窄为「`SHOW GRANTS` 证明 schema 级权限＋`information_schema` 无对象＋对照成功」，仅对象级授权判 `unknown(permission_denied)`；SC-03 补「无对照对象」与「仅对象级授权」夹具 |

## 2. N1–N5 闭合判定

| ID | 判定 | 依据（v0.6） | 残留 | v0.7 处置 |
|---|---|---|---|---|
| N1 MySQL 1146 权限歧义 | 部分闭合 | §3.1 二步判定已写入；§1.3 第 7 项与 T0 覆盖错误码可达性 | F-01 无对照对象回退；F-02 权限隐藏错误码未取证 | 已补回退规则与取证项，并收窄 `missing` 充分条件 |
| N2 `defaultPresenceCheck` 接线与 T0 补 SC-04 | 已闭合 | D8 点名改造语义；T3／T6／T0 已落 | 无 | 保持 |
| N3 文本回退优先级 | 已闭合 | 冻结 `timeout → permission → missing`，与 `schema-structure-batch.ts:101-108` 一致 | 无 | 保持 |
| N4 行号与路径校准 | 已闭合 | `project.ts:301-304`、`webui/src/lib/enabled-table-identity.ts:28-31` 均吻合 | 无 | 保持 |
| N5 版本标签与时序 | 已闭合 | Spec 头部、§3 标题、Plan 头部与开工前置、§9 时序均统一 | 无 | 保持 |

## 3. 最终阻断检查

- **与源码矛盾的事实**：抽核 25 处引用逐行吻合，无实质矛盾。
- **不可执行验收**：无；SC-01–SC-12 均有可构造证据与失败态。
- **安全／只读／权限边界**：未发现放宽；`proxy/acl.ts`、行策略、字段围栏、KTX 上游、SC-12 前端白名单、sidecar 不写 Manifest 均保持。
- **SC ↔ Plan 追踪**：12 条 SC 与 T1–T9 一一对应；T0 BLOCKED 映射与 §1.3 C 级未清项对应。
- **未核实当已通过**：未发现；§1.3 八项维持 C 级。
- **对照探测可执行性**：F-01／F-02 已修复；隔离夹具须在 T0 构造。

## 4. 门禁与遗漏

- 本报告不代替 S2 终稿确权；F-01（一行回退规则）、F-02（T0 取证项）为文字级修订，已并入 v0.7。
- 仍未执行（按规属 S3 后）：T0 全部 B 级取证、SC-01–SC-12、T9 前台浏览器 E1–E9 与 Q1–Q6 转正、纯 MCP、权限回归。
- §1.3 八项 C 级维持未清，对应 SC 不得写 PASS；Plan 浏览器验证状态保持「未执行」。
- 需求正文轮次镜像需同步至第 6 轮（本轮已更新）。
- 本轮未跑 `lint:spec-docs`／`lint:e2e-ledger`（只读评审）；`main` 与 `290a6324` 一致性未重新校验。
- Doris／SelectDB 对 1044／1142 的 errno 映射、KTX `ingest` 未知键行为、前端构建失败点均维持 C 级。

## 5. 报告声明

本报告为只读评审；未修改任何文件，未改运行代码，未执行 git 写操作，未运行 Docker；SC 未执行；未终稿确权；未开发授权。
