# R2-W6：生产围栏、WAL 权威底稿与真实 split 取证

| 字段 | 内容 |
|---|---|
| 日期／执行人 | 2026-12-04／Codex |
| 授权 | 委托人本会话「授权你来修正，收口本次开发」；实施前已列出 W6-0～W6-5 计划 |
| 基线 | `lucy-v0.40@bfb2582c7af7ab3e0a75272bf3cab9e648207f47`＋进入本轮时已有的 R2 工作区；保留原有改动 |
| 范围 | 171-D／172-W2 的修正与取证；不进入 R3，不改导航，不升 Spec 阶段 |
| 当前裁定 | 本轮修正通过定向代码验证；R2 整批未定稿，三门禁未置 DONE，未 commit |
| 独立性 | 本文是实现者 Codex 的自查及取证记录，不冒充另一审阅人的独立 CR2 |
| 跑次 | [Docker split 定向跑次](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6.md) |

## 实现与根因

1. `admin/connection-capability-fence.ts` 原先只有 ALS 标记。改为单进程互斥＋精确存活租约；异步外部调用串行，同步外部生产者在占用／排队时拒绝；重入复用当前存活租约，已退出上下文不得继续报告 managed。Role／Agent 的争用沿原 PUBLISH_COORDINATOR_BUSY／Retry-After 路径返回，不在发布预算之外无限排队。
2. 统一锁顺序：ktx.yaml 写队列 → connection fence → display → publish；`runRolesAgentPublishWindow` 在 publish 前取得连接围栏。`ktx-yaml-write-lock.ts` 在正式配置写入前失效旧能力证明，覆盖写失败／回滚。持有旧 publish 窗而不持有连接围栏的编译调用仍可严格求值，不逆序等待连接锁，也不登记能力证明。
3. `roles.ts` 的四个 WAL 确认入口改由 WAL port 取得权限底稿。新增 `readPermissionAuthority` 在同一修订上复核 durable receipt／Proxy 当前激活、已验证发布记录及再次冷读；底稿数据来自当前权威快照。缺能力／缺方法／未确认时返回 null，不读 access.yaml 冒充 WAL 底稿。其余兼容入口保留兼容底稿。
4. 真实全新 WAL split 卷暴露 bootstrap 被全局只读实验门禁拦为 503。仅在显式 full write ports 存在时放行现有 `/api/auth/bootstrap`；端点原有引导 Token、首所有者、会话和审计检查继续执行。已通过该入口建立所有者并经正式 Token API 签发两个隔离身份。
5. 修正 `access-config.ts` 激活回执异常分支的可选字段类型，以及 `confirmCutoff` 可选方法的类型收窄；不改变失败时保持保护的口径。

## 已执行验证

- 最终定向回归：22 files／369 tests passed。包含真实互斥、保存窗口与 ktx 写不重叠、同步外来生产者拒绝、失败释放、逃逸上下文失效及 WAL 已确认／未确认／漂移／发布缺失。
- `npm --prefix webui run typecheck` 通过。
- 实际 Docker：独立 `lucy-r2-w6` 项目／数据卷／MySQL，正式 bootstrap 与所有者签发，公共 MCP 两工具写、同键重放及恢复、实际查询、长 SSE 与在途收窄、ACK 超时无提交。时延和实际覆盖见跑次；不是完整 SC-04／SC-05／06 或全套 UAT。
- 所有源码补丁 `git diff --check` 通过；进场进度板的 Markdown 尾空格在本轮回写时清理。

## 出口未关闭项

| ID | 范围 | 剩余事实／下一动作 |
|---|---|---|
| W6-GUI | 当前候选 Day-0／WebUI | CUA 浏览器宿主 unavailable；Chrome 名称、Chrome bundle ID、Safari 三次均 cgWindowNotFound。必须恢复前台可视连接后执行真实保存及浏览器／API 分列计时；没有以 HTTP 替代 |
| W6-FENCE | G-171-FENCE | 本轮已覆盖真实长 SSE、收窄／恢复和 ACK 超时不提交；返回前换代的真实消费、缺口补齐、释放回包丢失、活跃保护下重启等矩阵仍须逐项挂证；切源后的完整 171-SC-04 在 R3 重跑 |
| W6-WRITE | G-171-WRITE | 两工具正式身份真实跨进程成交／重放、客户端回执交付丢失重放、五笔同操作 WAL 回执映射和当前 UDS active=true 已取证；私有 UDS 丢回包等未覆盖故障分支及R2 末轮出口复核仍保留 |
| W6-B2 | G-172-B2 | 真实互斥与 WAL 底稿端口已接；默认可外部改盘内容不能凭锁标记变成不可变内容。生产预览 mint 到确认、编译器共用快照及受保护不可变夹具仍需验明；172-SC-04 P95／零目录 I/O 未执行，不以严格复算成功代替快路径 |
| W6-REST | 171-B／C／E、161、173 | 原有 byUserId／ACL 等价／内存、共同提交全矩阵、消费与性能残项不因本轮回归自动关闭；仍按 Taskboard 各自出口 |
| W6-DOC | 仓库文档门禁 | 本轮改文档前执行即已失败：spec-docs 10 项（含进度板／Taskboard 命名、作者包索引等），e2e-ledger 缺 0175–0179 五行。保留原始日志，不新增 baseline，不为绿灯放宽 lint 或改固定入口文件名 |

以上残项必须按 gate 分别裁定。没有R2 末轮定稿及三门禁 DONE 前不执行 R2 commit，不开 R3。0170／概念仍按原调度留 R4；其授权镜像差异保留待同步，不在此扩大运行实现。

## 委托人所供 review 的复核与修正

委托人提供的 review 正文作为本节输入；其 UI 引用为 `76b67755-6e79-405f-8766-143833d6144c#changes`。本节记录核查结果，不据该引用自行证明独立审阅身份。

**裁定：本轮修正有条件接受；R2 出口未通过，继续补证，暂不 commit、不进入 R3。** approve-with-nits 仅适用于保留本轮修正，不是整批出口的批准。

| 项 | 复核结果／处理 |
|---|---|
| 第18条 TODO 与 §1 REVIEW | 第19条已有 W6 记录；第18条补标「W5 历史快照，当时 TODO，现值见 §1」，不另加重复 W6 条目 |
| 可选链缺方法可能 TypeError | **撤销该 nit**。`roles.ts` 的 `await wal.port.readPermissionAuthority?.(wal.snapshot).catch(() => null) ?? null` 在方法缺失时沿连续可选链短路，最终为 null；原表达式本机实测无异常。未因此改生产代码 |
| BLOCKED 后 commit／开 R3 | 纠正为三核心门禁全部 DONE → Codex 末轮定稿 → R2 commit → R3；仅其他非核心残项可具名转承。未批准核心门禁 BLOCKED 跳批 |
| 派生镜像／158ms／丢回执 | 保留原证据边界：gitDirty 的 demo 层派生候选；158ms 是管理请求起点的黑盒时间；故障点是客户端回执交付。均不能替代最终候选 Day-0、内部 ACK 起点硬封顶或私有 UDS 丢包分支 |
| SSE TypeError 信息不足 | 原始 `sse-evidence.json` 保持不变；补充探针记录 name／message／code／causeCode、观测阶段、撤权是否已请求及客户端是否主动 abort。另存补充跑次，不回填旧异常的未知 message，也不只凭 TypeError 名称判定产品缺陷 |

本节为文档口径及测试探针修正，不升 Spec 阶段，不改变三核心门禁的 REVIEW 状态；原 369 测记录是前轮结果，本次不重复主张执行该套代码回归。

补跑已完成：32 秒持续订阅、撤权 403、无关身份 200、恢复 200；异常记录为撤权阶段的 `TypeError: terminated`／`causeCode=UND_ERR_SOCKET`，客户端当时未主动 abort。新黑盒截断观测为 230ms；原 158ms 与原始异常记录不改写。补充证据和复现入口见 [跑次补充观测](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6.md#review-修正后的补充观测)。本轮只完成 review 修正，不将补跑扩写成门禁放行。
