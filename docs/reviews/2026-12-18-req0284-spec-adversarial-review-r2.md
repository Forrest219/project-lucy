# REQ-0284 第二轮对抗性评审记录（Codex CLI，只读）

| 项目 | 内容 |
|---|---|
| 日期 / 轮次 | 2026-12-18 · 第 2 轮（上限 3 轮） |
| 评审对象 | REQ-0284 v0.2-draft 套件（Spec／Plan／suite／cases／fixtures）、第一轮评审记录、REQ-0212 对齐后的 Spec、测试台与范围单登记 |
| 评审方式 | 本机 Codex CLI 0.173.0，`codex exec -s read-only --skip-git-repo-check --ephemeral -C /Users/forrest/GitHub/project-lucy`；只读，未改仓库文件、未运行测试/Docker/UAT。原始输出存 `inbox/req0284-codex-review/r2-output.md`（过程 tmp）。 |
| 评审基线 | `main` @ `eb947e05` + 工作区 v0.2-draft 修订与新增 UAT 文件 |
| **总体裁决** | **BLOCKED（退回修订）**：8 项 P0、7 项 P1、4 项 P2；SC 完整可验收 0/10、部分 5/10、不可验收 5/10 |
| 处置 | 按意见修订为 v0.3-draft，提交第 3 轮（最后一轮）对抗性评审 |

## 一、第一轮 P0 整改复核（第二轮结论）

| 第一轮编号 | 复核 | 处置 |
|---|---|---|
| P0-01 参数键与推断顺序 | 已闭合（原问题） | 保留；重验/幂等新问题见 R2-P0-02 |
| P0-02 别名与真实字段碰撞 | 未闭合 | v0.3 区分四类参数对象、`dottedDeclarationNames` 独立集合、统一比较键/去重规则与 E1–E8 样例（R2-P0-02） |
| P0-03 授权前拒绝与防探测 | 部分闭合 | v0.3 新增类型化引用模型 §2.2.4 与隐藏/未知公开等价类 §2.2.5（R2-P0-03/04） |
| P0-04 REQ-0259 兼容 | 未闭合 | v0.3 重写 §2.5.1 逐载体 JSON 路径矩阵、唯一 `feedback` 落位、非对象 `data` 区分本地/上游、成功省略 `isError`、白名单约定（R2-P0-05） |
| P0-05 明细恢复联合合同 | 未闭合 | v0.3 重写 §2.6 以 REQ-0235/0236 为基线的受控修订，同步修订 REQ-0212 Spec/Plan/suite 并登记测试台（R2-P0-07） |
| P0-06 Step A/B 波次与工具名 | 已闭合（原问题） | 保留；SC-08 改为能力子集口径（R2-P1-04） |

## 二、第二轮 P0 与修订落点

| 编号 | 摘要 | 修订落点（v0.3-draft） |
|---|---|---|
| R2-P0-01 | 别名还原后目标字段未重新经过安全校验，可能通过维度目标非法字符扩大排序表达 | Spec §2.1 阶段 5.5 最终参数安全复验（全量 `order_by[].field` 过 `isSafeSemanticFieldRef`/形状/方向，失败 `invalid_argument:*:order_by_field_unsafe` 零下游）；E8/SC-01/OAE-01 负控 |
| R2-P0-02 | 带点别名判定不可达；幂等反例；恢复重验规定互斥；`REQ-0263` 三段式未纳入 | §2.1 四类参数对象；§2.2.1 `dottedDeclarationNames` 独立集合与比较键/去重规则；§2.2.3 幂等以“规范化输出+BindingPlan 再入纯函数”定义；恢复语义从 `originalArgs`+当前快照重跑 1–6；阶段 4 并入 `REQ-0263`；SC-03/OAE-03 |
| R2-P0-03 | 度量别名保护未贯穿曝光/歧义检查，可能误拒或漏检表达式隐藏依赖 | §2.2.4 类型化字段引用模型（`measure_result_alias` 自身不查物理列、`exprDependencies` 完整授权）；所有消费者统一；SC-02 补四组裁剪身份测试 |
| R2-P0-04 | 隐藏与未知不可区分缺实现路径，无目录补证与同码同文案承诺难同时满足 | §2.2.5 公开等价类（裁剪身份下 `excluded_by_exposure`/`not_in_visible_allowlist`/`unresolvable_ref` 同 `field_not_exposed` 同文案零下游；内部类别入受保护审计；full-inventory 不本地判存在）；与 REQ-0200/030-113 差集；SC-05 配对 query/explain 与竞态 |
| R2-P0-05 | 信封与 REQ-0259 载体合同冲突（非对象 data、唯一 feedback、白名单、explain 成功 isError、SSE/坏包） | §2.5.1 逐载体 JSON 路径矩阵（8 类载体）与唯一 feedback 落位；§2.5.2 字段与白名单登记约定；成功保持 `isError` 省略；OAE-07 逐格断言 |
| R2-P0-06 | 新 retryable 定义与既有域恢复协议互斥 | §2.5.2 取消全局重定义，沿用既有域语义；§2.5.3 新码冻结、不覆盖既有可信 `retryable`/`recovery`；§2.6 采用 REQ-0236 `next_step.retryable:true` 域语义；SC-07 既有域回归 |
| R2-P0-07 | REQ-0212 联合合同违反 REQ-0235/0236 已收口语义 | §2.6 重写：既有 `detail_reason` 保留、`detail_grain_internal_error` 保持 D2；仅四类发布权威细化子码+穷举映射；`recovery` `owner:"governance"/action:"handoff"/phase:"planning"`；`next_step.retryable:true` 域语义；explain 仅条件附引导；REQ-0212 Spec/Plan/suite/cases/fixtures 同步、测试台登记 |
| R2-P0-08 | OAE-06 零上游调用与真实上游注入自相矛盾；无可信结构化分类证据 | §2.5.4 `TrustedUpstreamFailure` 类型与冻结映射表（初始空→`unknown`）；§2.2.3 不变量禁目录猜测；OAE-06 拆本地零计数臂与上游恰好 1 次注入臂（转发/编译/DB 计数）；禁止采信上游自报 `reason` 负控 |

## 三、第二轮 P1 与处置

| 编号 | 处置 |
|---|---|
| R2-P1-01 参数边界 | §2.2.1/§2.2.2 统一比较键（trim/区分大小写/保留原值）、去重规则、E1–E8 样例、反向声明顺序等价断言 |
| R2-P1-02 审计映射 | §2.5.3 六项映射表（公开 reason/内部 reason_param/audit-classification category/audit-trace-span ReasonCode/failureDimension/feedback.category/retryable-recovery）；`invalid_arguments` 保持 `client_schema_failure`；补 `audit-trace-span.ts`/`question-experience.ts`/`detail-recovery.ts` 任务与负控；区分公开 `originLayer` 与内部 `timeout-diagnostics` 观测层 |
| R2-P1-03 入口交付 | §2.3 入口矩阵（explain 独立提前分支/零 SQL；Hive、本地 MySQL 消费 `finalArgs` 非 `argsBeforeRewrite`；`name` 投影名；MySQL 重名既有规则）；Plan Task 3 |
| R2-P1-04 冲突码与双 Profile | §2.5.3 冲突码唯一映射（对外 `invalid_arguments`、审计 `order_by_conflict`、`CONFLICTING_ARGUMENT_ALIAS` 协议标签）；SC-08 改为 query/explain 能力子集 + `REQ-0205` 完整工具面独立验证；补未授权旧名直调、独立授权、非法 Profile 头、不漂移、`gateway_*` |
| R2-P1-05 真值与负控 | cases OAE-01/03/04/05/09 增确定性数据集/唯一第二排序键/分页边界/幂等 `N(N(x))`/反向顺序/裸列同名/可控等待点撤权/聚合真值/恢复后原请求成交 |
| R2-P1-06 MIP 与清理 | 开工/合入实际 diff 风险复核（命中热路径升级 `mip linked`）；改前/候选独立数据卷或不可变快照；核心回归 FAIL 阻断；撤销凭据/恢复配置/清理证明；Plan/§4/SC-10 |
| R2-P1-07 REQ-0212 测试台与画像/差集 | 新增 REQ-0212 cases/fixtures、更新 suite（`mip local`、五类原因、recovery_pending）、登记 INDEX/`suite-faces.json`/e2e-ledger；画像仅用冻结子面并补收紧补偿；§5 补 REQ-0235/0236/0263 差集；Spec/Plan 增夹具档与复用策略 |

## 四、P2 文本修正

- 判定条目编号、Markdown 表格竖线转义、笔误（`不删不改声音明`→`不删不改声明`）、`scripts/...` 改实际归属、`REQ-0285` 章节改 §3.5/§3.6 且标注 `v0.44.x` 候选非 0.44.0 必选依赖；
- `v0.44.0-scope.md` 统计正文整体移至范围表之后，REQ-0137/0284/0212 行归位为连续表格；
- `fixtures.md` 模板路径修正为 `examples/docker-demo/project-template/semantic-layer/demo-mysql/_schema/dataforai.yaml`；方向示例统一小写 `asc`/`desc`；补 `runs/README.md`。

## 五、复审出口

v0.3-draft 提交第 3 轮（最后一轮）Codex 对抗性评审；仅当无阻塞（P0）项时按委托人指示进入终稿确权（S2）；若仍有阻塞项则维持 S1、不终稿确权，报告并停止。
