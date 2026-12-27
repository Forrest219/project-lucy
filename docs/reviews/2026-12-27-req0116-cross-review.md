# REQ-0116 独立复核与 P1-26 联合发布检查

2026-12-27 · [Spec](../specs/lucy-20261126-auto-join-graph-inference-spec.md) · [Plan](../plans/lucy-20261126-auto-join-graph-inference-plan.md) · [用例](../qa/uat/suites/auto-join-inference/cases.md) · [P1-26 合同](../specs/lucy-20261114-field-exposure-ledger-landing-fix-spec.md)

## 结论

相较首轮 `cda4fc7a9`，候选 `809222da3` 的六项原问题在代码层面均已修正。与 P1-26 候选 `785ad3c29` 对照后，另确认一项 P1 缺口。发布前的字段暴露检查遗漏 Schema Manifest 中已保存的关联。按 REQ-0116 D4，需修复并复验后再判定该项收口。本结论限定于上述提交。

## P1　发布前未检查 Manifest 关联对未暴露列的引用

采纳写入 `_schema/<schema>.yaml` 的 `tables.<表>.joins`，见 `809222da3` 的 `webui/server/semantic-layer.ts:884–917`。发布校验会检查传入的关联表达式，见 `webui/server/proxy/field-exposure-publish.ts:144–155,269–317`。但发布前组装候选只读取台账和单表 overlay，关联影响扫描跳过 `_schema`。两版均有该问题。

| 版本 | 候选装配与发布入口，均在 `webui/server/semantic-assets.ts` |
|---|---|
| `809222da3` | 2674、2718、2760、2820–2830、2884、4172–4180 行 |
| `785ad3c29` | 2689、2732–2821、2834–2844、2895–2899、4204–4212 行 |

独立取两版原函数 `collectExposureReferenceViolations`、台账解析和引用检查逻辑，在内存中提供目录与文件内容。构造同一连接、同一 Schema 的 `orders.customer_id = customers.id`，拟排除 `orders.customer_id`。两版结果一致。

| 夹具 | 预期违规数 | 实际违规数 |
|---|---:|---:|
| 关联在已有 Manifest，仅提交裁剪台账 | 1 | 0 |
| 同批提交 Manifest 与裁剪台账 | 1 | 0 |
| 阳性对照，把同一关联放入单表 overlay | 1 | 1 |

阳性对照命中 `exposure.join.join_0.orders.customer_id`。该实验确认引用检查遗漏，未执行完整发布，不能据此推断线上数据返回情况。

建议按连接、Schema、源表组装发布后的最终状态。优先使用同批 Manifest，合入其余有效盘上关系及两端有效台账。补测源列和目标列被裁剪、关联先保存后裁剪、同批新增边与裁剪冲突、已有裁剪后新建边、同批移除冲突边后合法裁剪。拒绝时保留上一有效代次，合法变更后再验单表和多表路径。

## 六项修复复核

以下行号取自 `809222da3`，路径相对 `webui/server/`。五项做了源码片段内存对照，旧 PUT 的互斥通过调用链复核。

| 项目 | 源码定位 | 独立复核结果 |
|---|---|---|
| 暴露代次读取 | `join-suggestions.ts:81–85,107–110`、`proxy/field-exposure.ts:660–729` | 期望集合仍在，执行代次缺失或损坏时推荐拒绝，两种情况下均保留原 MCP 缓存对象。首轮均替换了该对象。 |
| 复合外键与无名外键 | `join-inference.ts:134–145,162–186,192–215` | 复合键单列正反向建议各从 1 条降至 0 条。目标不同的两条未命名外键从 0 条恢复至 2 条。同一目标的无名多列仍保守排除。 |
| 旧候选写入互斥 | `index.ts:2764–2770`、`join-suggestions.ts:132–168`、`semantic-layer.ts:1013–1018` | 旧 PUT 与保留、忽略、采纳共用发布协调锁。采纳在锁内重读版本。双会话竞争仍需单独实测。 |
| YAML 共享引用 | `semantic-layer.ts:886–894` | 用两表共享的空序列验证，追加前拒绝，错误码为 `JOIN_SHARED_YAML`。 |
| 审计采样范围 | `join-audit-worker.mjs:14–38` | 在内存 SQLite 放入 256 条仅含相似字段名的记录和两条较早的有效等值关联，实际查询及解析命中从 0 条恢复到 2 条，保留 2,000 条和时间预算。 |
| SQL Server 大小写 | `join-suggestions.ts:79–80,104–106` | 已启用的 `SALES.Orders` 与 `sales.orders` 的匹配从失败恢复为成功。仅核对两段名的大小写行为。 |

## 合并边界与未验项

共同基线为 `7dcf0af45`。两条分支重叠的运行文件是 `webui/server/index.ts` 和 `webui/server/proxy/field-exposure.ts`，本轮修改区段不重叠。P1-26 把台账落在内容根 `exposure/`，保留执行代次和期望集合路径，见 `785ad3c29` 的 `proxy/field-exposure.ts:203–224`。Join 读取已激活快照。迁移失败会置恢复锁，协调器在写入前检查恢复状态，见 `index.ts:5085–5093`、`publish-coordinator.ts:640–651`、`semantic-recovery-journal.ts:80–89,882–885`。

本次为源码审查和内存复现。未合并工作树，未运行 Docker、前台、真实发布或纯 MCP。未核验独立画像接入，AJ-10 仍需真实 REQ-0199 D6 证据。上述结果不计入产品 UAT。
