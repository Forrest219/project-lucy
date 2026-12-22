# UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS — 升级/重启后明细主路径就绪自检与恢复引导

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS` |
| 总账 ID | `REQ-0286`（P0，`v0.44.0` 首版 v1.1 已合入，`v0.44.1` v1.2 热修已完成 S5；不入既有核心分母） |
| 合同回链 | [Spec v1.2](../../../../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md)（SC-01–SC-10）· [Plan v1.2](../../../../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) · 常青需求池 [REQ-0286](../../../../backlog/entries/REQ-0286-upgrade-restart-detail-readiness-self-check.md) · 勾连 [e2e-ledger](../../../../governance/e2e-ledger.md) |
| 当前判定 | **PASS（v1.1 + v1.2 范围）**（2026-12-20 Wave 1/2 隔离 Docker lean 跑次：[Wave 1](runs/2026-12-20-req0286-lean-docker/report.md) URD-R0/01–04/07 PASS；D1/D2 修订后 [Wave 2](runs/2026-12-20-req0286-urd05-06-rerun/report.md) URD-05/06 PASS；2026-12-23 v1.2 热修最终候选 `668370b2` 隔离 Docker lean 跑次：[2026-12-22-req0286-v1p2-hotfix](runs/2026-12-22-req0286-v1p2-hotfix/report.md)，URD-R0/01–10 全 PASS，真实前台 Chrome 1440×900、单测 13 文件 183/183、清理保卷） |
| 必做面 | MCP · WebUI · API · strict · Docker lean |
| 性能 | `mip local` · 记录启动只读自检耗时与零变更重索引前后交互/API 分列耗时；若实际 diff 触及共享授权屏障/全局响应提交则升级 `mip linked` |
| cases / fixtures / runs | [cases.md](cases.md) · [fixtures.md](fixtures.md) · [runs/](runs/README.md) |

## 执行顺序

1. **URD-R0 环境与基线冻结**：启动隔离 Docker lean 栈，记录镜像摘要、完整 SHA、`gitDirty=false`、KTX 版本与初始基线代次；准备管理员（`owner｜operator`）与纯 MCP 业务 Agent（站点无独立 viewer 只读角色，见 2026-12-20 D2 裁定）。
2. **启动只读自检与零变更重索引闭环（URD-01–URD-03）**：构造升级/重启后同构态（待发布文件 0 但发布权威未证明或连接未完全加载），验证只读自检输出、零自动写入与 fail-closed 拦截；管理员显式触发零变更重索引（`updated=0`），验证代次推进与「已重新确认代次；无内容变更」三处展示，验证 `verificationCheckedAt` 刷新与 `reloadFinishedAt` 不伪造语义，随后原纯明细查询原样成交。
3. **三端一致、脱敏 fail-closed、权限隔离与回归清理（URD-04–URD-07）**：核对 `runtime-status`/`publish-authority`/WebUI 三端一致与 `recovery_open` 禁同步 CTA；验证脱敏与读取失败 fail-closed；真实 Chrome 前台验证管理员动作、零控制面自动 POST 与未登录 401 隔离；完成核心回归与环境清理。

## 用例清单

| 用例 ID | 关联 SC | 验证要点 |
|---|---|---|
| URD-R0 | 环境 | 隔离 lean 栈与身份/基线冻结 |
| URD-01 | SC-01 | 升级/重启后只读自检准确产出状态，零磁盘改写、零自动 reindex、纯明细仍 fail-closed |
| URD-02 | SC-02 | 零变更重索引（`updated=0`）推进代次并在 API/发布历史/WebUI 显式标注「已重新确认代次；无内容变更」，原纯明细恢复成交 |
| URD-03 | SC-03 | 恢复后 `verificationCheckedAt` 刷新、未 reload 时 `reloadFinishedAt` 不伪造；未知/未加载连接在 `reloadReasonCode`/`staleReason` 清晰披露 |
| URD-04 | SC-04 | `runtime-status`/`publish-authority`/WebUI 三端状态口径一致；`recovery_open` 下 `close_recovery_first` 禁止一键同步 CTA |
| URD-05 | SC-05 | 自检新增字段/`publish-authority`/WebUI 提示脱敏无路径/密钥/未授权表名（既有健康路径字段另案 F-03）；状态文件不可读 fail-closed 为 `protected_blocked`+`inspect_integrity_error`（`proofReason=state_io_error`），不给盲目同步按钮 |
| URD-06 | SC-06 | 真实 Chrome 前台验证 `owner｜operator` 管理员动作、页面加载/刷新零控制面自动 POST、未登录写请求 401/403 零写入（普通查看者只读站点角色另案） |
| URD-07 | SC-07 | `REQ-0212`/`REQ-0225`/`REQ-0235` 回归臂全过与完整清理证明 |
| URD-08 | SC-08 | `v1.2` 重启冷态/待重载 `info` 视觉降级、`owner` 内联重载校验（校验 `reloadStatus==="succeeded"` 转 `ready` 与失败态报错）及 `operator` 只读提示零 403（真实 Chrome 前台 1440×900 计时+截图） |
| URD-09 | SC-09 | `v1.2` `LUCY-041` 真实重载时间戳取最新有效值（`T1 > T0`）、零变更重索引不伪造 `reloadFinishedAt` 与 `status` 防粘滞回归 |
| URD-10 | SC-10 | `v1.2` 首页 `/overview` `ready` 隐身、冷态底部单行轻量提示不占待处理计数、阻断态下沉至「系统状态」下方且默认折叠诊断详情（真实 Chrome 前台 1440×900 计时+截图） |

## 证据与总判定

按[测试台约定](../../CONVENTIONS.md)判定：每条用例保留脱敏 API/MCP 原始报文、独立 SQL 真值、发布历史记录、真实 Chrome 前台截图与网络零自动 POST 日志及清理证明；缺项或违约不判 PASS。
