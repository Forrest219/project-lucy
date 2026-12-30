# UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS — 升级后多源明细恢复与就绪状态校准

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS` |
| 总账 ID | REQ-0286 · P0 · v0.45.1 · LUCY-027 |
| 合同回链 | [Spec v1.3](../../../../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) · [Plan v1.3](../../../../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) · [终审](../../../../reviews/2026-12-30-v0451-contract-review.md) |
| 当前判定 | **PASS WITH FINDINGS** · v1.3 S5（候选 `df404f10d`／镜像 `sha256:25023cde…`／`gitDirty=false`：[2026-12-30-req0286-v13-s5](runs/2026-12-30-req0286-v13-s5/report.md) · [S5 收口](../../../../reviews/2026-12-30-req0286-v13-s5-closure.md)；≠ 可上线） |
| 历史判定 | v1.2 · v0.44.1 · S5，原 URD-R0、01～10 PASS，历史浏览器及复测报告保留 |
| 必做面 | lean 及对应引擎隔离栈，真实前台 + API + 纯 MCP · strict · `mip local`（10 轮局部对照；正式 `UAT-MIP` 与多引擎整版升级回退归发布取证） |
| 用例与夹具 | [用例](cases.md#upgrade-0451) · [夹具](fixtures.md#upgrade-0451) · v1.3 · URD-R0、01～10 + URD-11～13 |

## 本版前置与判定

以产品合同和合成夹具为依据，另含合同负控与性能对照。升级、索引同步及重启后，获授权用户能以原参数读到真实明细。管理员能识别阻塞所在阶段并执行正确恢复动作。限隔离测试环境。基线与候选固定身份类别、入口、数据快照和配置，逐笔记录原任务、状态、语义真值、耗时及调用成本。对照为上一版本，候选留完整 SHA、镜像摘要、运行版本和策略代。换身份、改参、修正配置和替代路径单列，不能覆盖首败。

原 URD-R0、01～10 全保留，增量 URD-11～13 必做（仅用 `lean` 档，不跑 `target-10k`）。按 2026-12-30 委托人批准的拆解口径：本套件 S5 收口留存真实前台 + API 分列计时、10 轮交替局部 MCP 对照计时并关联 [UAT-MIP](../mcp-inquiry-performance/suite.md)；正式发布档 `UAT-MIP` 与跨引擎整版同卷升级回退归 `v0.45.1` 发布取证，不阻断单条 Spec 推进 S5。失败记 FAIL，仅缺前提或证据记 BLOCKED，未执行记 NOT RUN。归档到本套件 runs/ 下独立批次，保留首败和同条件复验。证据脱敏，禁止凭据、客户明细或原始 SQL。专属 Compose 项目与卷，结束后 down 保卷，撤销临时凭据。不以本版结果重写原版跑次。

原版结果与链接见[测试台历史记录](../../INDEX.md#upgrade-0451-history)。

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
