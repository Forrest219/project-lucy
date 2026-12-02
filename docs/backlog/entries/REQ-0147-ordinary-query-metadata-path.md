# REQ-0147：普通查数不走全域元数据工具

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0147` |
| 类型 | `需求` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S5`（以 Spec 头部「阶段」为事实源） |
| 目标版本 | `—` |
| 授权边界 | 功能合同已收口（2026-12-02）。终稿确权／开发授权＝2026-12-01。本条收口不表示可上线 |

## 来源与背景

- 提出日期／来源：2026-12-01／委托人（xingchen）。对照 KSC 旧版本问询 11386（`access_log` 90527、90528）：普通查数先调 `entity_details`，被拒后又调 `discover_data`，两次都是 `sensitive_metadata_forbidden:kx`、未执行。拒绝正文把可见来源又列了一遍，模型据此改调另一个元数据工具。随后 `lucy_read_source` 与 `lucy_query` 放行。
- 该次调用跑在旧版本。本分支已由 REQ-0142／P1-88 隐藏 `discover_data` 与 `dictionary_search`，并改了拒绝码。`entity_details` 在点到表名时仍留在工具清单里；拒绝正文仍先写「可用来源」。
- 委托人确认这两步对只查已授权数据的用户是多余的，并批准新开一条窄 Spec，不回头改两份已收口合同的跑次。

## 期望方向（非实现承诺）

- 过不了全库清单门禁的身份，`tools/list` 不给出 `entity_details`、`sl_validate`、`discover_data`、`dictionary_search`。
- 直调时的模型可读正文先写「不要再调这些工具，下一跳是已授权的查数工具」，不把来源清单写进正文。
- 已授权来源上的 `lucy_catalog` → `lucy_read_source` → `lucy_query` 仍能取到数。

## 非目标与边界

- 不放宽 `hasFullInventoryAccess`，不改字段暴露，不做敏感度标注界面。
- 不重写 P1-88 与 REQ-0142 已 PASS 的跑次。
- 过了全库清单的身份仍可看见这些工具。本条不把它们从全覆盖身份的清单里拿掉。

## 关联

- Spec：[docs/specs/lucy-20261201-ordinary-query-metadata-path-spec.md](../../specs/lucy-20261201-ordinary-query-metadata-path-spec.md)（**S5**｜v1.2）
- Plan：[docs/plans/lucy-20261201-ordinary-query-metadata-path-plan.md](../../plans/lucy-20261201-ordinary-query-metadata-path-plan.md)（**S5**｜v1.2）
- 测试台：[UAT-SUITE-ORDINARY-QUERY-METADATA](../../qa/uat/suites/ordinary-query-metadata/suite.md)（**PASS**）
- 收口：[2026-12-02-req0147-s5-closure-record.md](../../reviews/2026-12-02-req0147-s5-closure-record.md)
- 前序：[REQ-0142](REQ-0142-unhardcode-sensitive-tables-and-unscoped-meta-gate.md)、[REQ-030-109](../README.md)（P1-88）
- 常青需求池：[docs/backlog/README.md](../README.md)
