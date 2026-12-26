# REQ-0316 合同拆分与 REQ-0310 功能测试交接

2026-12-27，委托人明确批准复盘方案。主控 M 负责冻结与分项复核，A 负责进程故障，B 负责严格路径，C 负责网关和直连校准。此前[撤回复核](2026-12-27-req0316-recheck.md)与失败证据留档。

## 候选身份

- [PR #260](https://github.com/Forrest219/project-lucy/pull/260) 面向 main，开测时主干 `efbd44c94`，PR 头 `47c6794f9`。交付运行代码 `7b77db53f407f046a04ec12ec0b91cf9d77f8e64`，至开测 PR 头仅文档及证据变化。本次拆分范围为合同、验收工具与取证。运行代码变化须重新绑定。
- linux/arm64 本机构建，镜像 ID `sha256:2a573a40601396dd66b37f588f1f2d7ae58fb8c44c0d739ce64ca1163932cf3d`，版本接口 0.44.2、gitDirty=false，KTX 0.16.0。版本字段不用于推导制品身份。0316 目标 v0.44.3，0310 原归属 [v0.44.2](../releases/v0.44.2-scope.md)。仅交付当前集成功能候选，未指定新发布列车，未回填历史标签、包或 RG-01–07。

[开测提交 CI](https://github.com/Forrest219/project-lucy/actions/runs/52023800543) 第一次执行成功，四项保护检查、ci-required 和 MIP PR 独立轻量栈均执行。后续提交以新回执为准。PR 检查不抵扣 RS-10。

## REQ-0316 v1.1

[Spec](../specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md) · [Plan](../plans/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-plan.md) · [用例](../qa/uat/suites/req0316-runtime-stall-watchdog/cases.md)

原先用模拟命中率签收，复核发现普通与恢复后入口均无可信证明生产方。复验计划只安排发现缺证时阻塞，没有及时决定是补齐证明还是拆分需求。此次先将同代命中率、证明生命周期、失效及负控完整移至 [REQ-0327](../backlog/entries/REQ-0327-catalog-fence-proof-and-reuse.md)（S0，未立独立 Spec）。100 req/s、命中率 ≥95% 和分路径真实计数要求保留。新条目未获开发授权，禁止在严格路径伪造证明。0310 RS-12 独立保留。

[原候选实测](../qa/uat/suites/req0316-runtime-stall-watchdog/runs/2026-12-27-recheck/report.md) 的 v1.0 结论仍是 BLOCKED。v1.1 只重划 SC-04 的缓存边界，真实编译、严格校验、访问安全、进程连续性和其余用例仍须独立通过。普通及恢复后请求均须在缺证时重新校验，权限不可决时阻止外发，并证明合法访问可恢复。

### v1.1 实测与裁定

**S4.2 / FAIL**。详见[严格路径首败及复测](../qa/uat/suites/req0316-runtime-stall-watchdog/runs/2026-12-27-strict/report.md)。两轮均为独立新卷、同一候选、2C/4Gi。先编译 501 条策略，后按同一身份 6 路各 8 笔真实 `lucy_query`。两轮均保留探活、负控与恢复信息。

| 北京时间（查询窗） | R0 开始时 1 分钟负载 / 核数 | 最长编译切片 / 编译期 livez P99 | 业务真值 | 观察 |
|---|---|---|---|---|
| 07:34:19–07:35:27 | 25.10 / 10 | 8.1 / 18.96 ms | 39/48 | 3 笔 HTTP 200 内嵌工具失败、6 笔 503 SERVICE_DRAINING，WebUI 代 1 → 2 |
| 07:38:13–07:38:32 | 9.25 / 10 | 8.1 / 9.70 ms | 48/48 | 严格回退计数 1 → 49，未发生缓存复用，策略恢复成功 |

首轮可核实 KTX SQLite 读取进程异常、8,505 ms 主线程停顿、监管 `confirmed_stall` 替换与清场 ACK 缺失。没有证据将全部退出归因于某一段代码。首轮并行实验与其他项目争用宿主，M 未充分错峰。第二轮双路径负控在 07:38:09 结束，与 R0 短暂重叠，未与查询窗口重叠。两次编译时间均过线，不能由此推断查询期间无停顿。组件 100 次守卫调用和 48 笔实栈问数各自计量，不折算缓存命中率。

Claude Code 与 Kimi CLI 根据去标识汇总作独立文字复判。双方均反对签 S5。Claude Code 建议在隔离宿主前按环境缺证处理，Kimi 建议保留产品违约。M 按[测试台判据](../qa/uat/suites/req0316-runtime-stall-watchdog/cases.md)裁定首轮存在真实业务中断，保留 FAIL；环境因素影响归因，尚未证明可剔除该轮。错峰通过和原混部通过均单列。

**返工入口**。A 和 B 在可控资源窗先固定同镜像、同初态快照与查询节奏，单变量比较独占与受控争用。对齐宿主调度、cgroup CPU 节流和内存事件、WebUI 事件循环及进程采样、KTX 子进程退出、探活和监管动作。C 逐笔复核真值、代际与恢复 ACK。若确认产品缺陷，先补反例再按授权修复。若归因为环境，须有可复核的排除证据并重验。禁止放宽阈值或以缓存优化抵扣。

### 未改项复核

M 已重算前轮 16 件 0316 与 6 件 0310 证据 SHA-256 并核对运行树、镜像与配额。R0、01、03、05、06、07 的逐项记录均通过，02 单独核对替换代次 2、3、4 与计数 1、2、3。按原判定器回放，03 为模式 0 真实清理，05 的协作超时和独立 KILL 升级均有记录。06 基线和候选各 5 笔，中位 18.2 → 14.4 ms，P95 23.1 → 24.2 ms，只作局部计时。独立 15 分钟混部 11,250 笔成功、4,412 探针均成功、P99 31 ms，28 次降级有[补采与恢复记录](../qa/uat/suites/req0316-runtime-stall-watchdog/runs/2026-12-27-recheck/health-window.json)。这些原始证据不抵扣新增严格路径的任何失败。

## REQ-0310 v1.0

[Spec](../specs/lucy-20261224-req0310-runtime-stability-spec.md) · [Plan](../plans/lucy-20261224-req0310-runtime-stability-plan.md) · [套件](../qa/uat/suites/req0310-runtime-stability/suite.md) · [Q8 首败及复验](../qa/uat/suites/req0310-runtime-stability/runs/2026-12-27-q8/report.md)

原计划停在单身份直连加速 Q8，漏交正式测试，也未先拆出无需现场的 lean 分支。现按上述候选交接 S4.1。跨环境先校验身份和镜像，再独立计数。业务失败须转 S4.2，预先登记的故障注入与判定器识别出的负控单列。

| 编号 | 状态 | 已有覆盖与剩余工作 |
|---|---|---|
| RS-00、11 | BLOCKED | [L 短窗校准](../qa/uat/suites/req0310-runtime-stability/runs/2026-12-27-dual/report.md) 120/120、65 笔网关对账、错镜像及换代负控通过。待规模栈、真实轮转迟报与全程观察 |
| RS-01、04 | BLOCKED | 单轮直连 Q8 只作开发回归。待 S、S-M/P 混合周期、四管理员与 Worker 注入 |
| RS-02、03 | BLOCKED | 待 S-M 的断连、取消、耗尽、结算、跨身份和撤权负控 |
| RS-05 | PASS | [2C/4Gi L 七种故障](../qa/uat/suites/req0310-runtime-stability/runs/2026-12-27-lean/report.md)，含父子同时消失后首次 wait 归未知 |
| RS-06 | BLOCKED | 首轮内存不足触发导出 503，4 GiB 下 owner、operator 的摘要及导出均 200。缺有效无诊断权限会话、只读目录、迟落盘与单代累计边界 |
| RS-08 | BLOCKED | 第四次替换被拦，原代恢复并完成合法读。缺 KTX 变代、不可决与未收敛的写阻断和幂等 |
| RS-09 | BLOCKED | 重载重叠 GET 和 POST 均按约拒绝，恢复后真值正确。待核已派发请求、超时、表写重叠、服务端执行次数与 S 臂 |
| RS-07 | BLOCKED | S 与 S-M 各十个独立初态，恢复中位 ≤15 秒且每次 ≤30 秒 |
| RS-10 | BLOCKED | 专用 MIP optimization-ab、实际前台三页与 API 分列。PR MIP 不能抵扣 |
| RS-12 | BLOCKED | [目录组件实验](../qa/uat/suites/req0310-runtime-stability/runs/2026-12-27-catalog/report.md) 315 组、765 次读取，独立列示，缺完整 ACL、普通问数与失效矩阵 |
| RS-13 | BLOCKED | 待 P、U、R 独立卷、慢目录、实际并发与各至少两个自然周期 |

[账户模型](../../webui/server/auth/admins-store.ts#L12)仅允许 owner、operator。[可信请求身份](../../webui/server/security/request-actor.ts#L64-L92)在开放模式映射 owner，两种正常身份在[诊断守卫](../../webui/server/admin/diagnostics-incident-bundle.ts#L66-L68)均有权限。MCP 与未登录身份的 401 只能证明入口拦截，不能充当已登录无权限的 403。C 需与权限负责人核对支持的真实身份入口。若确实没有该角色，另行确权此负控的适用层级，不新增虚构角色或静默豁免。

### 环境准入

本机 Docker 内存总量 8,424,263,680 字节，低于 S-M 单服务 8 GiB（8,589,934,592 字节），另有其他项目。默认 `npm run uat:scale-baseline` 报服务和数据库均缺失（退出 2），未借用其他项目的卷或身份。腾讯云[先前预检](../qa/uat/suites/req0310-runtime-stability/runs/2026-12-27-q8/tencent-preflight.json)为共享 3,723 MiB，不在该服务注入故障。没有据此判定产品失败。

M 与环境负责人先落实独立 S、S-M 和专项 MIP 的资源及认证。按[夹具](../qa/uat/suites/req0310-runtime-stability/fixtures.md)先 check 再决定是否补数。S-M 另核 ≥3,400 YAML、约 3,440 源、12 连接、慢目录和双审计水位。各臂保留缺测、失败、重跑与清场记录。腾讯云 RG-06 另轨，不限制本地功能取证。
