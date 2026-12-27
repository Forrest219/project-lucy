# REQ-0301 / REQ-0302 S2 独立终审与 S3 开发授权推进记录

| 元数据 | 内容 |
| --- | --- |
| 日期 | 2026-12-22 |
| 评审对象 | `REQ-0301`（Spec `v1.0` / Plan `v1.0`）、`REQ-0302`（Spec `v1.0` / Plan `v1.0`） |
| 关联版本 | `v0.44.1`（挂车补丁候选，见 [v0.44.1-scope.md](../releases/v0.44.1-scope.md)） |
| 评审结论 | **R1 NO-GO → 全部阻断项已闭环 → S2 终稿确权通过，并按委托人 2026-12-22 明示批准推进至 S3（开发授权已获得）** |
| 授权边界 | 仅推进文档定稿与三账至 `S3`，本记录不修改运行代码；开发实施须分别在独立短分支按配对 Plan T1–T4 执行；≠ 可上线 |

---

## 1. 首轮评审发现与闭环清单

### A. 共性文档形态与治理门禁（F-01–F-09）

| 编号 | 规则 / 清单 | R1 发现 | 闭环处置（`v1.0`） | 状态 |
| --- | --- | --- | --- | --- |
| F-01 | 清单 #3、#20（`metadata` / `status-funnel`） | Spec 缺「状态」行且「阶段」格混写散文；Plan 缺「状态」「授权边界」「验收」 | 两份 Spec 拆为纯阶段码 `S3` + 中文「状态」行；两份 Plan 补齐完整头部元数据 | 已闭环 |
| F-02 | 清单 #7（`index`） | 两份新 Spec 未登记进 `docs/README.md` | 已补录 `docs/README.md` 并同步 `docs/plans/README.md` | 已闭环 |
| F-03 | 清单 #11（`close-layer`） | 两份 Spec 闭口层级缺「上线关系」行 | 均补齐 `- 上线关系：本条收口不表示可上线。` | 已闭环 |
| F-04 | 清单 #2（`pseudocode`） | 缺少标准标题 `## 核心流程（伪代码）` | 两份 Spec 均补齐可执行控制流伪代码并与 `SC-*` 映射 | 已闭环 |
| F-05 | 清单 #17（受影响画像） | 两份 Spec 均缺失 4 画像表 | 均按 `user-personas.md` 补齐 P1–P4 逐行判定与可核对依据 | 已闭环 |
| F-06 | 清单 #24（`arch-align`） | 头部 `治理面 §3（…）` 含中文括号触发正则阻断；Plan 缺字段 | 统一规范为 `治理面 §3`，Plan 头部同步登记 | 已闭环 |
| F-07 | 清单 #4（`plan-parts`） | Plan 缺显式「验收」「风险」小节标题 | 两份 Plan 对齐五段施工小节（目标 / 开工前置 / 验收 / 完成定义 / 风险） | 已闭环 |
| F-08 | 清单 #13（`interaction-contract`） | 两份 Spec 未采用标准交互合同或豁免文法 | 两份均不改变用户可见 WebUI 表面，规范采用 `## 交互合同豁免` + Plan `## 浏览器验证`（`不适用：…`） | 已闭环 |
| F-09 | 清单 #22、#23（Day-0 与最低充分夹具档） | 缺夹具档复用策略、`scale-baseline.md §0` 引用及 Day-0 分层 | `REQ-0302` 明确 `lean` 复用卷 Day-0；`REQ-0301` 明确 `lean` 功能臂 + `scale` 复用 `AAGC-04` 卷 Day-0/第二梯队分层 | 已闭环 |

### B. `REQ-0302` 技术阻断项（B-0302-1–3）

| 编号 | 阻断问题 | 闭环处置（`v1.0`） | 状态 |
| --- | --- | --- | --- |
| B-0302-1 | Plan T1 将 `capturedSeq` 放在 `scheduleCoalescedPolicyCompile()` 入口外侧，300ms 防抖窗口内并发写盘会导致 `lagging` 永久卡死为 `true` | 强制改为在防抖窗口结束后、`compileFn()` 读盘开始前捕获 `capturedSeq`，仅推进 `compiledWriteSeq = Math.max(compiledWriteSeq, capturedSeq)` | 已闭环 |
| B-0302-2 | 未界定 `policySync` 与其他 `ktx.yaml` 写盘路由的覆盖范围 | `/api/health.data.policySync` 新增 `scope: "connection_create_and_coalesced_compile"`，在闭口层级与 D3 诚实界定范围 | 已闭环 |
| B-0302-3 | 未区分非重载异常、`writtenFiles` 类型与脱敏、以及 `policyRuntimeAck === false` 降级态 | 伪代码明确仅捕获 `statusCode === 503 \|\| code === "EXECUTION_RUNTIME_NOT_LOADED"`、其余异常补编译后原样抛出；`writtenFiles` 明确脱敏相对路径字符串数组；编译降级态不误清 `lagging`；补充 `reloadHint` 诚实说明 KTX MCP 自身待重载边界 | 已闭环 |

### C. `REQ-0301` 技术阻断项（B-0301-1–4）

| 编号 | 阻断问题 | 闭环处置（`v1.0`） | 状态 |
| --- | --- | --- | --- |
| B-0301-1 | 遗漏 `SecurityStore`（`security.db`：`firstSeqByOperations`、`listEventsByOperationsAt`、`projectionStatus`）及主线程内存单例 `readAuditWriteHealth()`、`inferredRebuildStatus()` | D1 与伪代码补齐 Worker 双只读库（`audit.db` + 可选 `security.db`，零写句柄零密钥）及主线程快照传参；明确 `handleTraceTurnDetail` 不在本条范围 | 已闭环 |
| B-0301-2 | D3 设定「单实例并发 2、每用户最大 1」与 `P1-62` `heavy-work-capacity.ts`（`total=2, per-class=1, waitPerId=4`）直接冲突，且会饿死其他重任务类并误伤单用户 `/admin/audit` 三请求并发加载 | 严格对齐 `P1-62`（`per-class=1`、`waitPerId=4`、`deadlineMs=3000`），单管理员三请求自动排队不误报 503；补齐 `ctx.signal` 与 `ctx.registerSettle` 确保 Worker 退出后才释槽 | 已闭环 |
| B-0301-3 | D1（one-shot）与 §4/T2（常驻池）自相矛盾，且 2C/2Gi 下 2×256MB 峰值内存预算未闭环 | 确定默认 one-shot Worker（仅当冷起 > 150ms 时切换 1 槽 30s 空闲预热 Worker，单任务短开短关 DB）；配合 `per-class=1` 峰值额外堆严格 ≤ 256MB；100k 行在 T4 Day-0 实测，若触顶收敛至 ≥ 50k 保守默认值 | 已闭环 |
| B-0301-4 | 未保留 `auditDb.transaction()` 只读快照；D2 误称需新增 `buildCallsWhere` 已有 SQL 过滤 | 伪代码显式保留 `auditDb.transaction()` 只读事务快照；D2 澄清复用既有 `buildCallsWhere`；D4 明确 `:memory:` 仅限单测夹具同步执行 | 已闭环 |

---

## 2. 确权与授权结论

- **S2 终稿确权**：`REQ-0301` 与 `REQ-0302` 的 Spec（`v1.0`）与配对 Plan（`v1.0`）所有形态与技术阻断项已全部闭环，`lint:spec-docs` 与 `lint:e2e-ledger` 门禁通过。
- **S3 开发授权**：2026-12-22 委托人明示批准优化套件并推进至定稿 `S3`，两项需求正式进入 `S3`（开发授权已获得），可分别从最新 `origin/main` 切独立短分支按配对 Plan T1–T4 实施。
