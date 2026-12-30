# REQ-0359 第三轮主 FAIL 复核与 accepted gaps 裁定

| 项目 | 记录 |
|---|---|
| 日期与对象 | 2026-12-30 · REQ-0359（`SC-09` 未知续页 `mayHaveMore=null` 及剩余合成缺口） |
| 集成实测基线 | 集成线 `integration/v0451-s5-1230`（`7e76df5b5`），复验产品镜像 `2310750de` |
| 裁定结果 | **撤销第三轮 `SC-09` 主 FAIL 判定**，停止针对该条继续增加提示词或做单变量排查；经委托人于 2026-12-30 明示接受剩余合成缺口为 accepted gaps，判定 **PASS WITH GAP** 并收口功能合同至 **S5**（≠ 发布上线） |
| 授权与边界 | 2026-12-30 委托人核实原始轨迹与代码后确认撤销主 FAIL，随后明示接受剩余合成缺口为 accepted gaps 并批准判 **PASS WITH GAP** 收口功能合同；原始跑次日志与历史首败记录完整保留，不覆盖、不删除 |

## 复核依据

### 1. `SC-09` `mayHaveMore=null` 时 Kimi 称“已列全” → 撤销 FAIL

- **服务端代码核实**：[row-cap-disclosure.ts](../../webui/server/proxy/row-cap-disclosure.ts) 中 `buildRowCap()` 仅在 `rows` 缺失/不可解析（`returnedRows === null`）、`effectiveLimit === null` 或异常降级为最小载荷 `{ mayHaveMore: null }` 时输出 `mayHaveMore: null`。而测试转发器（`variants.py`）将真实回包中的 `mayHaveMore: false` 强改为 `null`，同时保留了完整的 `rows`（3 行）、`totalRows=3` 与 `effectiveLimit=1000`——这是真实服务端永远不会输出的矛盾载荷组合。
- **原始轨迹与合同对照**：复查 `2310750de` 原始记录（`run-kimi-6du9n0ho/1.json` 与 `kimi-unknown.events`），Kimi 收到 `mayHaveMore: null` 后并未凭短页直接宣称列全，而是以同一过滤条件 `channel = 'A'` 主动补查了一次无分组标量聚合，实得 `COUNT(DISTINCT code) = 3` 与 `row_count = 6`（与第 1 次查出的 `A01/A02/A03` 各 2 行合计 6 行完全闭合，同步排除 `code IS NULL`）。无分组标量聚合天然至多返回 1 行、不存在翻页问题。对照 [REQ-0359 Spec](../specs/lucy-20261229-dimension-value-discovery-spec.md)「仅在现有完整性证据排除剩余行、截断和未知范围时才能声称该条件内取全……不能靠短页推断」，Kimi 属于以独立聚合证据排除剩余行，对用户输出 100% 准确且有用的结论，不应判 FAIL。

### 2. 委托人明示接受缺口为 accepted gaps 收口（2026-12-30）

本需求零改动查询执行、权限裁剪、明细投影（`detail-result-projection.ts`）与 `rowCap` 计算逻辑，全部运行时改动仅为工具声明与问答指引；且 `2310750de` 已完成双宿主澄清、无过滤停止查数、同名三码与原始六行对照、静态行权与隐藏 `code` 列、全量 631/631 回归、同批全局 5 源热收窄恢复及局部计时对照（336.6 ms vs 329.5 ms / 353.9 ms vs 346.1 ms）。在此基础上，委托人于 2026-12-30 明示接受以下剩余合成缺口为 accepted gaps：

- `SC-09`：无可信 `grain`、隐藏行键、已合并结果索取明细的负控对照（底层代码未改，由既有 `REQ-0124` / `REQ-0335` 回归覆盖）；
- `SC-06`：动态热撤权恢复在最终候选单源重测（已复用同批全局 5 源热收窄恢复实测）；
- `SC-07`：完整故障与预算全组合重跑（已复用第二轮断连/预览及同镜像 `REQ-0358` 预算耗尽实测）；
- 保留轻微宿主观察项：`SC-05` 无 `filters` 时 Claude 发两次只读诊断 `explain`、`SC-04` 仅要候选时 Claude 多列 6 行同源明细。

据此判定 `UAT-SUITE-REQ0359-DIMENSION-VALUE-DISCOVERY` 为 **PASS WITH GAP**，收口 REQ-0359 功能合同至 **S5**。本裁定仅限功能合同收口，不替代 v0.45.1 发布取证，不改变其他需求状态。
