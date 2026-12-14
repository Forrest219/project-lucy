# 2026-12-13 AWL-08 前台加表反馈（FAIL）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **AWL-08 FAIL（前台反馈 2.8s／5.0s > 2s）** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi** |
| 浏览器 | 真实前台 Chrome 158.0.8127.108，1920×1080 |
| 驱动 | [`inbox/uat-0143-0202-20261213/awl08-frontend.mjs`](../../../../../../inbox/uat-0143-0202-20261213/awl08-frontend.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/awl08/report.json`](../../../../../../inbox/uat-0143-0202-20261213/awl08/report.json) |

## 结论

**FAIL**：真实前台添加 `t_03200` 到 `uat_role_wide_3k` 后，预览抽屉打开 **2,817ms**、保存确认到「已保存」**4,979ms**，均超过 Spec 的「前台反馈不超过 2 秒」硬门。保存本身成功（sourceCount 2,800→2,801）。

## 实测

| 判据 | 实测 | 阈值 | 判定 |
|---|---|---|---|
| 预览反馈 | **2,817ms** | < 2,000ms | **FAIL** |
| 保存反馈 | **4,979ms** | < 2,000ms | **FAIL** |
| 保存落盘 | sourceCount 2,800→2,801 | — | PASS |
| 控制台 503 | **5 次** | 0 | FINDING |

## 归因

- 2C／4Gi 下，2,800 表宽角色的 preview 编译本身约 1.2–3.0s；保存确认还要等待 WAL 提交与 runtime ack（AWL-09 实测 4.5s）。
- 5 次 503 与 HWS-01／03 同源：admission pause 下的非关键请求被拒。
- 该 FAIL 与 HWS-02 的 `baseline_changed` 同属「宽角色写路径时延」家族，不是浏览器渲染问题。

## GAP

- 三笔重叠时的前台超队反馈（<2s）未测。
- 加工具臂未测。
- 长占锁与底稿变更恢复未测。
