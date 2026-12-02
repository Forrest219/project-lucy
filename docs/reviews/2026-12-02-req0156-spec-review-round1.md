# REQ-0156 Spec 评审 R1（2026-12-02）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0156 发布内容扫描热路径 Spec 评审 R1 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto（落盘）；审查意见来自委托人交办的评审材料 |
| 委托人 | xingchen |
| 基于材料 | [Spec v0.1](../specs/lucy-20261202-publish-content-scan-hotpath-spec.md)；[Plan v0.1](../plans/lucy-20261202-publish-content-scan-hotpath-plan.md)；[REQ 正文](../backlog/entries/REQ-0156-publish-content-scan-hotpath.md)；`webui/server/publish-workbench-state.ts`；`webui/server/index.ts`；[user-personas.md](../governance/user-personas.md)；[oal-r1](../qa/uat/suites/overview-action-light/runs/2026-12-01-cursor-oal-r1.md) |
| 适用范围 | S1 草案评审；不构成终稿确权或开发授权 |
| 输出位置 | docs/reviews/2026-12-02-req0156-spec-review-round1.md |
| 评审对象 | REQ-0156 Spec／Plan／需求池条目 v0.1 |
| 评审结论 | **有条件通过方向，v0.1 退回修订**。需求边界与 REQ-0150 切分干净；缓存候选与 SC-02 矛盾、写前路径未隔离、画像不合 §5、SC 可测性不足。 |
| 处理状态 | P0／P1 意见已落入 Spec／Plan／REQ **v0.2**（同日）。仍为 S1；终稿未确权；未获开发授权 |

## 逐项审查意见

| # | 审查项 | 结论 | 核对依据 | 核心意见 | v0.2 处理 |
|---|---|---|---|---|---|
| 1 | 需求边界与三台账一致性 | 通过 | 需求池总表；REQ-0150 收口；Spec／Plan 头部 | 均标 S1 且明确未获开发授权；与 REQ-0150「去 diff」合同边界切分干净 | 保持；标题／文案改为「文件级增量哈希」 |
| 2 | 候选缓存方案与一致性合同 | 退回 | Spec §范围／§核心流程／SC-02；oal-r1 | 「短 TTL」与 SC-02 直接矛盾；「内容根 mtime」无法感知已有文件覆写或子目录变更 | 淘汰 TTL／根 mtime；收敛为 mtimeMs＋ctimeMs＋size＋ino＋racy 近窗强制重读 |
| 3 | 强一致发布路径隔离 | 退回 | publish-workbench-state.ts L243、L819、L889；index.ts L3672 | `scanPublishContent` 同时服务发布前快照、漂移检测与 reindex 二次核验；Spec 未声明写前强制绕过缓存 | 合同写明三条强制 `bypassCache`；`diff-summary`／`diff` 共享增量层 |
| 4 | 性能瓶颈诊断完整性 | 需补充 | publish-workbench-state.ts L288–323、L638–639 | 遗漏 540 文件全串行 stat/readFile；baseline.json 重复读取解析两次 | 纳入范围：受控并发 stat；baseline 单次读 |
| 5 | 受影响画像判定（4 画像） | 退回 | Spec §受影响画像；user-personas.md §2、§4.1、§5.1–5.3 | 缺事实源引用；P1/P4 ＝ 仅写「非目标」；P3 未拆子面；非 ↓ 误填补偿路径 | 按 §5.1–5.3 重写四行；P3 复合判定；补偿列非 ↓ 填 — |
| 6 | 验收标准（SC-01–SC-04）可测性 | 需补全 | Spec §验收标准；Plan §验收 | SC-01 缺冷／热分列与测试窗口；SC-02 缺新增／删除／同长覆写／基线推进 | SC-01 分列＋oal-r1 窗；SC-02 五类边界；SC-03 旁路单测 |

## 关键问题与修订建议（原文摘要）

### P0（立项／终审前必须关闭）— 已处理

1. **淘汰与 SC-02 矛盾的缓存候选** → 单文件元数据增量哈希＋racy 防护。
2. **写前／发布核验强制旁路**；`/api/diff-summary` 与 `/api/diff` 共享增量层。
3. **按 user-personas.md 补齐「受影响画像」**。

### P1（建议同步补进 Spec／Plan）— 已处理

1. 串行 walk＋baseline 双读纳入优化；工程约束（projectRoot 隔离、max entries、不缓存 problems／truncated、in-flight 合并）。
2. 补强 SC-01–SC-03 测试口径与边界覆盖。

## 受影响画像（评审问项）

v0.2 四行：P1 ＝（SC-06＋MCP 路径未触碰）；P2 ↑（语义口径面 ↑／权限授权面 ＝）；P3·运行观察面 ↑／P3·交付运维面 ＝；P4 ＝（管理层报表不经本热路径）。无 ↓，补偿列均为 —。

## 复核结论

同日已修订 Spec／Plan／REQ 至 **v0.2**，关闭本表 P0／P1。同日继补 **v0.2.1**：WebUI 影响面白名单（仅 `/overview`＋`/publish/workbench`）；只读 4 路径含 `GET /api/publish-workbench/evidence`；写前 3 路径旁路；SC-07；overview 整页不入硬门。同日定稿三项钉死后升 **v1.0／S3**（见 [授权记录](2026-12-02-req0156-v1-authorization.md)）：SC-01 双条件硬门、`RACY_WINDOW_MS=2000`、Design System 文案清理；套件 `UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH` 已登记 NOT RUN。
