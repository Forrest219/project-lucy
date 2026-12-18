# REQ-0284 第四轮对抗性评审记录（Codex CLI，只读）

| 项目 | 内容 |
|---|---|
| 日期 / 轮次 | 2026-12-18 · 第 4 轮（委托人授权追加） |
| 评审对象 | REQ-0284 v0.4-draft（Spec／Plan／suite／cases／fixtures／runs）、REQ-0212 v0.2-draft 同步稿及 DSG 用例、三轮评审记录、三台账与范围单登记 |
| 评审方式 | 本机 Codex CLI 0.173.0，`codex exec -s read-only --skip-git-repo-check --ephemeral -C /Users/forrest/GitHub/project-lucy`；只读，未运行 lint/测试/Docker/UAT。原始输出存 `inbox/req0284-codex-review/r4-output.md`（过程 tmp）。 |
| 评审基线 | `main` @ `8b584f9f`（领先本地 `origin/main` 5 个提交），工作树干净 |
| **总体裁决** | **BLOCKED（退回修订，维持 S1，不进入终稿确权）**：REQ-0284 v0.4-draft 与 REQ-0212 联合合同均 BLOCKED；9 项 P0、6 项 P1、5 组 P2；R3 的 9 项 P0／6 项 P1 均为部分闭合（0 已闭合／0 未闭合）；SC 完整可验收 0/10、部分 6/10、不可验收 4/10 |
| 处置 | 维持 S1（v0.4-draft），终稿未确权，未获开发授权，UAT NOT RUN；不擅自进入第 5 轮或终稿确权 |

## 一、第四轮 P0 阻断项

| 编号 | 摘要 | 关键位置 |
|---|---|---|
| R4-P0-01 | 普通无带点别名的规范字段 `orders.region` 被 `dottedDeclarationNames`（误含 `field`）行 2 误拒；目标等价判重早于阶段 6.2 三段式；幂等接口未在 `planQuery()` 签名/伪代码消费 `BindingPlan`；OAE-03 仍用 E2 拒绝请求做幂等输入 | Spec §2.2.1/§2.2.3、OAE-03 |
| R4-P0-02 | `REQ-0263` 拒绝优先级与不可区分承诺冲突（成形明细显式拒绝/聚合保留/对象 ACL 无法统一配对）；OAE-03 仍要求阶段 4 三段式；6.2 规范化后曝光/护栏仍消费规范化前 `finalRefs` | Spec §2.1 阶段 6.2、SC-03、OAE-03 |
| R4-P0-03 | 正向可见列清单缺权威生成算法/完整性条件/授权快照版本与连接/Schema/来源三元组；overlay 隐藏字段与全量来源假设冲突；`finalRefs` 未覆盖 `segments`/`where`/`joins`/`having` 等引用载体；表达式正则采集不足且全拒绝可能破坏 REQ-030-113 复杂表达式 | Spec §2.2.4/§2.2.5、SC-02/05 |
| R4-P0-04 | `executionPlan` 在 `buildEffectiveArgs`（明细展开/技术度量/适配）后的新增字段未过完整复验；`detailPlan` 未生成即使用；未携带授权快照摘要/发布证明/租约/发送许可；预算结算放置缺少规划拒绝/重验失败/发送异常/断连/未知结果生命周期；`ambiguous_field/source_changed` 未登记公开码 | Spec §2.1/伪代码、SC-02/03/05/07 |
| R4-P0-05 | 公开 `reason` 允许安全字符正则导致携带私密后缀（如 `table_forbidden:secret_table`）；B1/B2 未区分本地/上游可信度；预算停止/控制面与必填规则交叉优先级缺失；F3 坏包/投影失败未区分保留 RPC 安全数字码/id/恢复字段；OAE-07 仍无条件四 trace 相等且混写 SSE/已提交/坏包 | Spec §2.5.1/§2.5.2、OAE-07 |
| R4-P0-06 | 第三级既有方言/恢复域依赖文本判定与“禁止文本提升分类”冲突；`recoveryForUpstreamResponse()` 授权正则可被上游文本影响；第四级“保留既有安全机器码”未冻结允许集合/生产者资格；`upstream_query_error` 与 `operations/retry_same_request` 缺裁决；KTX/Hive/MySQL 计数不能统一“恰好 1 次转发” | Spec §2.5.4、SC-06/07 |
| R4-P0-07 | REQ-0212 枚举 31/31 正确但事实归属错误（`identity_mismatch`、`covered_input_mismatch`、`manifest_digest_mismatch`、`release_unpublished` 等）；`definition_or_generation_unavailable` 既有治理恢复与“不附恢复”冲突；伪代码对所有 `!status.proven` 统一导同步；未同步新表还可能走 `source_unresolved`/`table_definition_absent`；`recovery_pending` 时手动 reindex 被拒却引导直接同步；canonical 工具名转换点未说明 | REQ-0212 Spec §2.2/§2.3/伪代码、DSG-02 |
| R4-P0-08 | 管理端仍无来源级状态计算后端接口/来源映射/任务拆分；`pendingDigest` 全局摘要与来源提示范围不清；确认范围跨来源；现有管理角色 `owner｜operator` 与只读查看者权限分支缺实现依据；有旧发布仍可用时不能一律提示保护性拦截；DSG 缺摘要冲突/直接越权 POST/恢复未关闭/旧版本继续可用/聚合准入不足用例 | REQ-0212 Spec §2.1、Plan、DSG |
| R4-P0-09 | 新增拒绝的补偿路径不保业务语义（粒度排序取消/改维度不等价；大小写不匹配进普通字段路径，可能命中同名真实列）；OAE 未逐类给“原请求→拒绝→修复请求→独立真值”证据链；REQ-0212 将管理员处理写成“纯 MCP 可执行恢复”且治理方子面判“未触碰”与新增发布横幅/确认冲突 | Spec §6、SC-01/04/06、REQ-0212 |

## 二、第四轮 P1 摘要

| 编号 | 摘要 |
|---|---|
| R4-P1-01 | 六项映射对 `row_policy_*` 笼统归 authorization；源实现中 `row_policy_query_shape_forbidden`/`row_policy_source_ambiguous` 为 input、`row_policy_forced_filters_empty` 为 governance；`field_not_exposed` 仍写“或既有实测”；需逐生产者确定六项值 |
| R4-P1-02 | OAE-03 仍残留字符串排序项；缺双键同值/大小写/首尾空白/重复方向/规范化等价具体输入；OAE-01 证据列把正负臂计数都写 0 |
| R4-P1-03 | Plan/UAT 仍保留“如实记录”；Hive 丢弃 `name`、MySQL trim/忽略大小写判重/拒 granularity 等逐引擎 PASS 条件未冻结 |
| R4-P1-04 | REQ-0284 单方定义 `CONFLICTING_ARGUMENT_ALIAS` 为协议标签，REQ-0252 仍作立即拒绝码，双方持有关系未落实；非法 Profile 精确断言在 OAE-08 仍笼统；缺两种超时 `kind` 精确断言 |
| R4-P1-05 | 缺具体 MIP 关联套件链接/受影响用例/回归用例编号；方案计划修改共享授权/执行/失败投影，不能预设 local 足够；核心回归需细化用例 ID/必过项/未执行及例外规则（S1 不要求实跑结果） |
| R4-P1-06 | `planQuery` 声称无副作用却在伪代码多返回点调用 `audit()`；成功执行前生成 `stage=7-terminal-plan`，执行完成无统一审计出口；需区分纯 `auditRecord` 构造与唯一终态持久化，覆盖早拒绝/explain/重验失败/执行异常/取消/未知结果 |

## 三、第四轮 SC 可验收性

完整可验收 0/10；部分可验收：SC-01、SC-02、SC-05、SC-06、SC-08、SC-10；不可验收：SC-03、SC-04、SC-07、SC-09。DSG 用例中 DSG-02/05/07 不可验收，其余部分可验收。

## 四、第四轮未发现阻断（可保留）

`orderBy`/`order_by` 先合并只读规范键；`REQ-0200` 工具通道先于参数诊断；`REQ-0252 Step A/B` 波次与能力子集口径；普通唯一维度/度量成功分支、E8 合法目标复验方向、E9 成功幂等反例设计意图；成功响应省略 `isError`、`feedback` 唯一落位、上游非对象同类型安全占位；发布权威 31 枚举集合覆盖与四类子码 `next_step.retryable:true`；Docker lean/隔离快照/凭据撤销/恢复配置/Compose 停栈保卷总体安排；两条需求 S1 与授权边界。

## 五、终局状态（第 4 轮后）

- REQ-0284：**S1｜v0.4-draft**；终稿未确权；未获开发授权；UAT NOT RUN；测试台 NOT RUN。
- REQ-0212：**S1｜v0.2-draft**（联合字段/映射已按 v0.4-draft 同步）；终稿未确权；未获开发授权；UAT NOT RUN。
- 下一步须由委托人裁定是否追加第 5 轮、缩窄范围/拆分需求或重新起草。
