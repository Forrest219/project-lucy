# 2026-12-13 Tier 3 万表冷启与批量写（HWS-06 PASS WITH GAP；HWS-07 BLOCKED）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **HWS-06 PASS WITH GAP；HWS-07 BLOCKED（split 只读写 API）** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；**`target-10k`**（XL 12,000＋主库 8,000＋wide_5k 5,000）；2C／4Gi |
| 水位 | `check:target-10k` **PASS**（发现表 20,001、启用表 8,015、宽 Role 5,000、审计 1,006,538、容器资源达标） |
| 原始证据 | [`inbox/uat-0143-0202-20261213/sentinel-hws06-10k*.json*`](../../../../../../inbox/uat-0143-0202-20261213/) |

## HWS-06 万表冷启（PASS WITH GAP）

| 判据 | 实测 | 判定 |
|---|---|---|
| `check:target-10k` 退出 0 | **PASS**（2 项 SKIPPED） | PASS |
| 冷重启到 `health=200` | **11s** | PASS |
| 零 `webui-replace`／`startup_deadline`／curl reset | 0 次 | PASS |
| 5 分钟哨兵 | 21 采样，`verdict=PASS` | PASS |
| 哨兵 `eventLoop.maxMs` | **396.362ms**（<1000） | PASS |
| 哨兵 `eventLoop.p99Ms` | **115.802ms**（≤250） | PASS |
| 前台 `/api/admin/roles/uat_role_wide_5k` | **200**（0.4s） | PASS |
| 零 503／504 | 1 次 503 为下面 HWS-07 的写 API 预期 | GAP |

## HWS-07 批量启用 2,000–5,000 表（BLOCKED）

- `/api/admin/tables` 返回 **503 `ACCESS_GUARD_SYNC_UNAVAILABLE`**（「配置写入暂不可用」）。
- 根因：`splitReadOnlyTest` 模式下写 API 被禁用；批量启用需要可写入口。
- 这不是产品失败，而是测试栈只读模式的边界；HWS-07 记 **BLOCKED**，不得以只读栈主张通过。

## GAP

- HWS-06 的「前台打开 `uat_role_wide_5k` 与 `/tables` 正常渲染」只验证了 API 200，未做浏览器渲染截图与零 503／504 逐项取证。
- HWS-07 需要可写栈（非 split 只读）才能执行 2,000–5,000 表批量启用。
