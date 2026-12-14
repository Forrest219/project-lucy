# 2026-12-13 同栈串行 AWL／HWS 跑次（AWL 未执行）

| 元数据 | 内容 |
|---|---|
| 套件 | `UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS`（REQ-0143）＋ `UAT-SUITE-HIGH-WATERMARK-503-504-STRESS`（REQ-0202） |
| 执行时间 | 2026-12-13 12:00–12:25 CST |
| 执行人 | Codex（委托人 xingchen 2026-12-13 授权 12:00 起执行） |
| 候选 | `project-lucy:demo` @ `d5bdcb37a8fbcd2450e0ae859ca6074c08318313`；`gitDirty=false`；imageId `sha256:79ab78a80662b2fad07dc7e888347285e46e2c54c90d202ed1f5f8bef5d9706b` |
| 环境 | OrbStack；`lucy-w1a-scale`；`target-3m` 2C／4Gi；split＋WAL |
| 判定 | **AWL-R0 PASS；AWL-01–09 NOT RUN（HWS-01 admission pause 阻塞）；AWL-10B BLOCKED；AWL-11 NOT RUN**；历史 awl-r2 FAIL 保留；不主张功能收口或可上线 |
| 原始证据 | [`inbox/uat-0143-0202-20261213/`](../../../../../../inbox/uat-0143-0202-20261213/) |

## 1. AWL-R0 基线

- 候选、卷 marker、`check:target-3m` 与资源档同 HWS 跑次：启用表 8,015、Agent 563、凭据 1,689、宽 Role 2,800；2C／4Gi 限额实测通过。
- 45 秒无注入基线 **PASS**：10/10 采样 livez／readyz／health 全 200；p99 最大 35.5ms、max 487ms；真实 MCP `lucy_query` 10/10 返回 `1000` 行；无 `confirmed_stall`、无替换。
- 伴随哨兵随后因 HWS-01 控制面替换记 **FAIL**（`unexpected_restart`、`http_availability`），不是 AWL 写矩阵结果。

## 2. AWL 写矩阵

| 用例 | 结果 | 原因 |
|---|---|---|
| `AWL-01`–`AWL-09` | **NOT RUN** | HWS-01 触发控制面 `rss-replace` 与 admission pause 后，治理读持续 `429 WORKLOAD_CAPACITY_BUSY`；继续执行会污染证据，按停止规则不跑 |
| `AWL-05`／`AWL-06`／`AWL-10A/C/D` | **NOT RUN** | 同上；未伪造恢复或手工清锁 |
| `AWL-10B` | **BLOCKED** | 仍缺 health 200 业务停滞注入能力，不以 SIGSTOP／mock health 替代 |
| `AWL-11` | **NOT RUN** | 条件未触发（WAL 切源＋0171 SC-04＋守卫 v2 增量授权未满足） |

## 3. 与历史跑次的关系

- `awl-r2`（2026-12-06）历史 **FAIL** 保留，本跑次不继承其结论，也不宣称已修复。
- 本跑次只证明 `AWL-R0` 在冻结候选上通过；写矩阵、故障注入、浏览器与纯 MCP 组合仍待稳定候选。
- `2C/2Gi` 历史合同分项未取证，不能用本次 `2C/4Gi` 结果代替。

## 4. 下一步

1. 先解决 REQ-0202 HWS-01 的控制面 RSS／替换问题；在同一冻结候选上重跑 `AWL-R0` 与 `AWL-01`–`AWL-09`。
2. `AWL-10B` 需先实现受控注入能力；`AWL-11` 待 0171 SC-04 与守卫 v2 授权。
3. 两套各自独立判定，不合并 PASS。
