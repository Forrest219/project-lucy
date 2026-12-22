# UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF 用例清单

> 逐条对齐 `REQ-0296` Spec `SC-01`–`SC-08` 与元素清单 `E1`–`E18`。

| 用例 ID | 对齐 SC / 元素 | 档位 | 场景与输入 | 预期结果与通过标准 |
| --- | --- | --- | --- | --- |
| `AAGC-R0` | 前置门禁 | `lean` / `scale` | 核验容器版本 SHA、`/api/health`、`/api/livez` 初始状态与夹具水位 | 镜像 SHA 与待测候选一致，`/api/livez` 返回 `200 { ok: true }`，夹具水位检查通过 |
| `AAGC-01` | `SC-01` / `E1, E5, E6, E8, E9` | `lean` | 不传 `since`/`until` 调用 `GET /api/admin/audit`；同时在 Chrome `1920×1080` 首访 `/admin/audit` | 返回 `200`，响应含 `effectiveWindow.defaulted === true` 且跨度为 24h；页面默认填入最近 24h 时间窗并回显生效窗口；0 条窗口正常展示 0 而非报错 |
| `AAGC-02` | `SC-02` / `E4, E9` | `lean` | 传入跨度 32 天的 `since`/`until` 调用 `GET /api/admin/audit`；并在 `/admin/audit` 选择超限区间点击查询 | 返回 `400`，错误码 `AUDIT_TIME_RANGE_EXCEEDED`、`detail.maxDays === 31`；页面面板内提示 31 天上限并保留用户已选筛选条件，无静默重试 |
| `AAGC-03` | `SC-03` / `E3, E4, E6, E7, E9` | `lean` | 并发发起多路 `GET /api/admin/audit?includeSummary=1`（超出 `audit_summary` 许可）、同窗重复查询、以及注入汇总超时 | 超限请求快速返回 `503 AUDIT_QUERY_BUSY` 且含 `Retry-After`；同窗重复请求命中 30s TTL 缓存；汇总超时返回 `200`、分页列表完整且 `summaryDegraded === true`，页面顶部展示降级提示且不阻断明细展示 |
| `AAGC-04` | `SC-04` / `E3, E6` | `scale` | 在 100 万级模拟审计行夹具上并发发起 `GET /api/admin/audit?includeSummary=1`，同时以 200ms 间隔持续探测 `/api/livez` | 压测全程 `/api/livez` 100% 返回 `200 OK` 且 P99 < 200ms，无 502 或进程重启（超出许可的 `503 AUDIT_QUERY_BUSY` 为设计内背压，单列记录）；v1.2 加测页面增强读路径（`traceSchema=1`）：超 20,000 行的时间窗返回 `400 AUDIT_TRACE_WINDOW_TOO_LARGE`、进程不崩溃，24h 视图 P99 如实记录（缺口转 REQ-0301） |
| `AAGC-05` | `SC-05` / `E10`–`E18` | `lean` | 分别以默认参数、`writeStatus=failed`、`writeStatus=pending`、`writeStatus=rolled_back`、`writeStatus=all` 及 `writeStatus=invalid` 调用 `GET /api/admin/config-audit` 与 `/export.csv`；同步在 Chrome `1920×1080` 验证 `/admin/config-audit` | 默认仅返 `committed`；`failed` 仅返失败写入且包含脱敏后的 `errorReason`（零敏感凭证明文）；`all` 展示全状态并区分状态徽标；CSV 导出行数与内容与列表严格一致；非法值返回 `400 INVALID_WRITE_STATUS` 且页面保留上次有效结果 |
| `AAGC-06` | `SC-06` | `scale` | 在 3,500 源模拟目录夹具下冷启动容器，启动全程以 200ms 间隔探测 `/api/livez` 并采集事件循环最大停顿 | 冷启动期间 `/api/livez` 持续返回 `200 OK`，事件循环最大单次停顿 < 1,000ms（无现网 5.6–11.3s 长停顿） |
| `AAGC-07` | `SC-07` | `lean` | v1.2：在唯一可合并触发点（新建连接）先做 100ms 间隔 5 次突发（观察项），再做 5 次间隔大于执行层重载时长的连续新建，同步采样 `/api/livez` 与读取 `causal-diagnostics.jsonl` | 连续新建 5 次均 200；每次编译记录合并请求数、执行次数与编译耗时；运行时策略版本与第 5 次写入回执及最后一次编译一致；期间 `/api/livez` 全程 `200 OK`；突发结果（既有重载单飞 `503`）如实记录、不作判据（REQ-0302） |
| `AAGC-08` | `SC-08` / `E2, E11, E14` | `lean` | 以旧客户端签名（不传 `since`/`until`/`includeSummary`/`writeStatus`）调用调用审计与配置审计接口，并验证空态/0 条展示 | 旧调用方零破坏，既有审计查询与导出回归全绿；空态与 0 条均在面板内写明当前过滤条件 |
