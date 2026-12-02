# P1-75／REQ-030-096 X0 差集清除交接

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-29（Asia/Shanghai） |
| 席位 | 096-x0-fix（Composer） |
| 授权 | [`2026-11-29-c-d-scale-uat-authorization.md`](2026-11-29-c-d-scale-uat-authorization.md) D3-A |
| 上游 | [096 X0/X2](0c807c5e-b9b1-452c-9fcd-e7f289d10d51)：X0 存在差集阻断 X6；X2 已入库 |
| 矩阵 | [`x0-page-tab-api-503-matrix.md`](../qa/uat/suites/interactive-read-resilience/x0-page-tab-api-503-matrix.md) **v1.0-sealed** |
| 效力 | X0 分母可封存；≠ UAT PASS；≠ 可上线；≠ 已跑 X6／G1／G2 |

## 1. 差集清除表

| 项 | 结果 | 说明 |
|---|---|---|
| D-04 | **PASS** | X0-084 `/admin/audit-sources` 迁入 C；不计读 503 分母 |
| D-06 | **PASS** | 首读 API 经静态路径＋本机 demo 抽样核对，去掉「候选」 |
| D-07 | **PASS** | 14 处 UNREGISTERED 甄别为同窗噪声 → `NEAR_503_NOISE`；`check-503-registry --strict` 绿；附录 A 去掉 MCP `unavailable` 占位 |
| D-08 | **PASS** | demo 浏览器核对 usage／access-map／agents／audit／ops/calls／agent 详情／catalog tabs；交叉格书面免除＋UAT 笛卡尔积义务；Wiki 条件 tab 不计分母 |
| D-10 | **PASS** | 仅 `/connections` 卡片就绪后 `purpose=automatic`；概览／启用表范围／连通测试页载＝否 |
| PO-03 | **PASS** | 回填 `demo-mysql/dataforai/superstore_orders`、`demo_agent`、`demo_readonly`、`demo_superstore`／`demo-ss-total-sales-001`、run `8` |
| MCP 稳定码 | **PASS** | `live-smoke` → `MCP_ENDPOINT_UNAVAILABLE`（已登记 D 类） |
| 09-F | **仍阻断改前臂现证** | inbox 缺失；正式计划见 [`09f-prechange-arm-rerun.md`](../qa/uat/suites/interactive-read-resilience/09f-prechange-arm-rerun.md)；本席未重跑（避让 C103 高压窗） |

## 2. 可否放行 096-uat

**是（有条件）。**

| 可开 | 条件／不可开 |
|---|---|
| 09-A／09-B（无压冷读／局部故障） | X0 分母已封存 |
| 09-C／关闭降级臂／降级开启臂筹备 | 须规模栈＋宿主隔离；**勿与 C103 高压同窗** |
| 09-F 改前臂 | **否**，直至按 `09f-prechange-arm-rerun.md` 重跑且复现 A 类 503 |
| 主张 SC-09／X6 全绿 | **否**，须完整 09-A…F＋判定器证据 |

## 3. 授权边界（运行代码）

仅清差集必需：

- `webui/server/admin/mcp-playground.ts`：`unavailable` → `MCP_ENDPOINT_UNAVAILABLE`
- `scripts/uat/check-503-registry.mjs`（＋ test）：`NEAR_503_NOISE`
- Spec 附录 A：MCP 占位行并入 `MCP_ENDPOINT_UNAVAILABLE` 说明

未改导航；未开 X6／G1／G2 混压。

## 4. 改动文件

- `docs/qa/uat/suites/interactive-read-resilience/x0-page-tab-api-503-matrix.md`
- `docs/qa/uat/suites/interactive-read-resilience/09f-prechange-arm-rerun.md`
- `docs/reviews/2026-11-29-p175-x0-gap-clearance.md`（本文件）
- `docs/specs/lucy-20261123-interactive-read-resilience-spec.md`（附录 A）
- `webui/server/admin/mcp-playground.ts`
- `scripts/uat/check-503-registry.mjs`
- `scripts/uat/check-503-registry.test.mjs`

## 5. 验证

```text
node --test scripts/uat/check-503-registry.test.mjs  # 5/5 pass
node scripts/uat/check-503-registry.mjs --strict       # OK
```
