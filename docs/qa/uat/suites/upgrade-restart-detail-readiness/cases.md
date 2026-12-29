# UAT 用例 — `UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS`

| 用例 | 合同 SC | 输入／步骤 | 期望（可判定断言） | 证据 |
|---|---|---|---|---|
| URD-R0 | 环境 | 隔离 Docker lean 栈启动；记录镜像摘要、完整 SHA、`gitDirty=false`、KTX 版本与初始基线代次；准备 `owner｜operator` 管理员、纯 MCP 业务 Agent（当前站点无独立 viewer 只读角色） | 栈健康可复现；管理员与纯 MCP 权限实测符合 | `evidence.json` `URD-R0-*` |
| URD-01 | SC-01 | 构造升级/重启后待发布文件 0 但发布权威未证明/连接未加载状态；重启服务后读取只读自检报告并执行纯明细 `lucy_query` | 启动自动运行一次只读自检，产出 `detailReadiness`/`blockedReasonCodes`/`executionReloadSummary`/`selfCheckCheckedAt`；基线代次未变、零自动 `reindex` POST、零下游 SQL；纯明细仍 fail-closed 拒绝 | `URD-01-*` |
| URD-02 | SC-02 | 管理员在待发布文件 0 状态下显式调用/点击 `POST /api/semantic-assets/reindex`；检查响应、发布历史与 WebUI；随后重放原纯明细 `lucy_query` 并对照独立 SQL | `updated===0 && deleted===0`，`baselineGeneration` 推进 `N → N+1`；API 响应、发布历史与 WebUI 均含 `reconfirmationMode:"generation_reconfirmed_no_content_change"` 与「已重新确认代次；无内容变更」；原纯明细原样成交且与独立 SQL 真值一致 | `URD-02-*` |
| URD-03 | SC-03 | 复现陈旧 `verificationCheckedAt`/`reloadFinishedAt` 与 `reload_required` 场景：① 全部连接已加载完成零变更重索引；② 保留部分未知/未加载连接完成零变更重索引 | ① `verificationCheckedAt` 刷新为当前时间、`status==="ready"`，未执行真实 reload 时 `reloadFinishedAt` 保持原值不伪造；② 保持 `status==="reload_required"`，但 `verificationCheckedAt` 刷新且 `reloadReasonCode`/`staleReason` 清晰列出已加载/配置/未知连接数与明细影响边界 | `URD-03-*` |
| URD-04 | SC-04 | 分别在 `protected_blocked` 与 `recovery_open` 态同时读取 `runtime-status`、`/api/semantic-assets/publish-authority` 与 WebUI 前台页面 | 三端 `detailReadiness`/`recommendedAction`/`blockedReasonCodes` 完全一致；`recovery_open` 时 `recommendedAction==="close_recovery_first"` 且 WebUI 禁止展示一键同步按钮 | `URD-04-*` |
| URD-05 | SC-05 | 检查自检新增字段、`publish-authority` 响应与 WebUI 提示脱敏；注入发布权威状态文件不可读故障后触发自检 | 自检字段/`publish-authority`/WebUI 提示零本地路径/基线文件名/凭据/未授权对象名（健康/运行状态既有路径字段另案 F-03）；故障态 fail-closed 输出 `detailReadiness:"protected_blocked"`、`recommendedAction:"inspect_integrity_error"`（`proofReason="state_io_error"`）且不给盲目同步按钮 | `URD-05-*` |
| URD-06 | SC-06 | 真实 Chrome 前台（1440×900）以 `owner｜operator` 管理员访问管理页并刷新监控网络；未登录/无效会话直接向写接口发 POST | 管理员见对应动作且加载/刷新零控制面自动 POST（仅 `ui-usage/page-view` 统计不计）；未登录写请求返回 401/403 且零写入；浏览器与 API 分列计时 + 截图（普通查看者只读站点角色另案立项） | `URD-06-*` |
| URD-07 | SC-07 | 执行 `REQ-0212`/`REQ-0225`/`REQ-0235` 核心回归臂；撤销临时凭据、恢复测试配置、`docker compose down` 保卷 | 核心回归臂全 PASS；清理证据齐全、无遗留无主容器 | `URD-07-*` |
| URD-08 | SC-08 | 构造 `proofState=proven` 且 `unknownConnections>0`（及 `unknownConnections=0 && status=reload_required` 对照），分别以 `owner` 与 `operator` 在真实 Chrome 前台（1440×900）访问 `/publish/history` 并验证取消/确认重载与失败态（`failed`/`unsupported`/400/403） | 卡片呈 `info` 态并按原因诚实区分标题与说明（零「读取异常/降级保护」）；`owner` 取消零 POST、确认后仅 `reloadStatus==="succeeded"` 时自动重检转 `ready` 且不伪造未查询连接观测，失败态就地报错；`operator` 隐藏重载按钮、显示联系所有者提示、零 403；留存截图与分列计时 | `URD-08-*` |
| URD-09 | SC-09 | 预置 `runtimeState.executionHealth` 含 `T0` 与 `status="ready"`：① 真实重载落盘 `T1 > T0` 后自检；② 零变更 `reindex` 后自检；③ 探针返回 `reload_required` 后自检 | ① 两时间戳均更新为 `T1`；② `verificationCheckedAt` 刷新且 `reloadFinishedAt` 保持 `T1` 不伪造；③ 合并结果不粘滞为 `"ready"` | `URD-09-*` |
| URD-10 | SC-10 | 真实 Chrome 前台（1440×900）在 `ready`、重启冷态、`protected_blocked`/`inspect_integrity_error` 三态下访问 `/overview` 并点击「查看诊断详情」 | `ready` 态不渲染该卡；冷态不渲染大卡且不增加 `ops-action-required-count`，仅在 `ServiceHealthSummaryView` 底部展示 `overview-detail-readiness-cold-hint`；阻断态渲染于「系统状态」下方、紧贴「待处理事项」顶部，默认折叠代次与三类英文时间戳，点击可展开；留存截图与分列计时 | `URD-10-*` |

## 判定规则

逐用例全量满足方可登记 PASS；任意静默自动 reindex、伪造 `reloadFinishedAt` 或放宽 fail-closed 直接记 FAIL；环境缺口记 BLOCKED；清理完成方可收口。

<a id="upgrade-0451"></a>

## v0.45.1 · LUCY-027 · URD-11～13

前置与来源见[套件](suite.md)和[本次夹具](fixtures.md#upgrade-0451)。第一项重放原任务，后续各项验证边界和恢复。

| 用例 | 合同 | 输入与步骤 | 必须断言与留证 |
|---|---|---|---|
| URD-11 | SC-11 | 同卷升级后、显式同步后、重启恢复后三个时点，对 MySQL 组 先原身份原明细，再同表聚合。另注入未知选项、非法 TLS、两读之间变更或读失败 | 逐源比对原因、受控键、派发计数与对账真值。非法配置和漂移零派发，稳定合法配置同一请求返回两行。单独保留需要配置纠正的首败及复验，不把聚合成功抵作明细。 |
| URD-12 | SC-12 | 同三时点逐一跑 其他引擎组和独立对照，再分别移除必要分区或粒度证明、撤销列权限并恢复。用同代与旧代交叠测试 | 合法明细与独立逐行真值及重复次数相等，真空集须有执行证明。证明缺失、未授权及旧代不下发，恢复后原请求成功。每个时点与来源组合逐格记录结论，任一漏项不得通过。 |
| URD-13 | SC-13 | 模拟历史加载成功而本代未知、发布已就绪但配置拒绝、健康、真正保护阻塞、诊断超时五态。补同源同代成功消除旧拒绝、换代重置未核验、旧回执迟到仍不覆盖。检查两页、健康及发布权威，按角色复测 | 各状态、时间与当代观测一致，未观测不声称全源可用。操作权限与原合同一致，诊断零自动写及探库，配置错误无同步误导，健康摘要无敏感内容。 |
