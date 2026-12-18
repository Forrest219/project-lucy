# 角色化首问引导与可执行问数建议 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 日期 | 2026-12-18 |
| 稳定 ID | REQ-0290 |
| 目标版本 | —（待排期；不入既有核心分母；合入须晚于或同波位于 `REQ-0252` 之后） |
| 优先级 | P1（候选；同列车非核心） |
| 架构对齐 | MCP §2.2 · MCP §6.3 · AR-01 · AR-05 · ADJ-004 · ADJ-005 |
| 阶段 | S2 |
| 状态 | S2｜v1.0（配对 Spec v1.0 终稿已确权（2026-12-18 委托人明示，无需 Codex CLI）；§8 开放问题已裁定；未获运行代码开发授权；未执行 UAT；≠ 功能合同收口；≠ 可上线） |
| 授权边界 | 已获需求登记、Spec／Plan／测试台套件文档起草与终稿确权（S2，2026-12-18 委托人明示，无需 Codex CLI）；禁止在取得委托人运行代码开发授权（S3）前修改运行时代码或执行 UAT |
| 验收 | [Spec](../specs/lucy-20261218-role-aware-first-question-guidance-spec.md) SC-01–SC-10；全部未执行（UAT：NOT RUN） |
| 测试台 | [UAT-SUITE-ROLE-AWARE-FIRST-QUESTION-GUIDANCE](../qa/uat/suites/first-question-guidance/suite.md) · [cases](../qa/uat/suites/first-question-guidance/cases.md) · [fixtures](../qa/uat/suites/first-question-guidance/fixtures.md) |
| 评审记录 | [2026-12-18 Kimi Code 独立评审 R1](../reviews/2026-12-18-req0290-spec-kimicode-review-r1.md) |

## 目标

按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支、PR 回 `main`）落地 `REQ-0290`：

- **子合同 A**：生成按当前权限过滤的角色化可问清单（Starter Questions），经既有 `initialize` 动态 instructions、`lucy_catalog` 增量字段、`prompts/list`／`prompts/get` 三个通道下发；
- **子合同 B**：在数据问答规则唯一事实源补充首会话引导纪律，并补齐拒绝／空结果分类的「可执行下一步」（消费既有失败信封唯一生产者，不新建第二套错误投影）。

范围仅限纯 MCP 服务端面与规则文本；不改 WebUI 页面／导航、Token API、语义层、KTX 源码。

## 开工前置

1. 需求 [REQ-0290](../backlog/entries/REQ-0290-role-aware-first-question-guidance.md) 已入常青需求池并推进至 S1（本次）。
2. Spec 终稿确权（S2）已于 2026-12-18 由委托人明示完成（无需 Codex CLI），§8 开放问题已按推荐答案裁定；仍须由委托人另发运行代码开发授权（S3）。
3. 从最新 `origin/main` 拉取基线并记录完整 SHA、`VERSION`、KTX 版本；核对共享热点文件（`webui/server/proxy/mcp-proxy.ts`、`webui/config/data-qa-instructions.md`、`webui/server/proxy/inquiry-feedback.ts`、`webui/server/proxy/lucy-query-normalization.ts`）与在途 `REQ-0284`／`REQ-0212`／`REQ-0252` 无未合入冲突。
4. **同车依赖（硬顺序）**：本条合入须晚于或同波位于 `REQ-0252`（至少 Step A 统一注册表与双 Profile 命名源就绪）；与 `REQ-0284`／`REQ-0259` 对齐失败信封字段，避免两套生产者；依赖未就绪的候选上 SC-03／SC-05／SC-10 相关断言记 `NOT RUN`，不得以旧版冒充。目标版本挂车时再入对应范围单。
5. **规则合并清单**：先在 `data-qa-instructions.md` 中逐一对照「问询范围确认」「数据回答质量规范」「失败预算与恢复」「`[C1a]`–`[C6]`」写出 amend 清单（Spec §3.2.0），评审后再改文本。
6. 夹具档：`lean`（最低充分档），复用隔离栈既有 named volume，不启用 `target-10k`；MIP 分级默认 `mip local`（局部对照：同身份同数据改前/候选真实 MCP 耗时、调用次数、错误与恢复），若实现实际改动权限热路径或全局响应提交则按 diff 升级为 `mip linked`。

## 实施步骤（待 S3 开发授权后执行）

按 Spec §8 第 6 项裁定：**子合同 A（Task 0–2）与子合同 B（Task 3–4）分两波提交／PR**；Task 5／6 共享回归与 UAT 证据，两子合同分列判定。

1. **Task 0：合同与命名对齐（前置）**
   - 位置：`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/mcp-tools.ts`（或 `REQ-0252` 注册表落点）。
   - 内容：确认固定 Prompt 规范名在 `REQ-0252` 注册表中的登记与 `canonical`／`legacy` 派生规则；确认 `prompts/list`／`prompts/get` 与既有 Skill 驱动 Prompt 的共存实现点（固定条目置前、miss 后再 `getSkillByName`、保留名冲突确定性，Spec §3.1.2）；确认复用既有 `catalog.examples`／`skills`／`metrics` 可见性过滤函数；盘点所有失败／空结果 `next_step` 现有出口（REQ-0259 做法）形成「生产者清单」，确保不新建第二生产者；确认不新增工具名除已注册 Prompt 外的协议面。
2. **Task 1：Starter Questions 生成器（子合同 A）**
   - 位置：建议新增共享模块 `webui/server/proxy/starter-questions.ts`（名称实现期定），由 `mcp-proxy.ts` 引用。
   - 内容：实现 Spec §3.1.1／§4 伪代码：来源优先级（source_example → measure_template → metric → skill）、去重、稳定排序、≤5 条上限、单来源约束、无可见范围返回空清单＋`no_visible_scope`；输入严格使用当前有效授权快照与目录快照；加入隐藏名负控断言与超时降级。
3. **Task 2：三通道接线（子合同 A）**
   - `initialize` role-aware 动态 instructions：新增有界「首问示例」小节（≤5 条）；超时／异常回退既有行为，保持 fail-open 与 1 秒决策线；基础指引（fallback）不加任何角色化名单。
   - `lucy_catalog`（及既有 `kx_catalog` 兼容名）：新增 `starterQuestions` 数组字段，向后兼容；更新 Tool Schema 描述（按 `REQ-0252` 双 Profile 命名派生）。
   - `prompts/list`／`prompts/get`：在既有 Prompt 装载链注册固定只读条目，返回当前权限过滤模板；不缓存跨撤权结果；响应不含凭据／未授权名。
4. **Task 3：规则文本与首会话纪律（子合同 B）**
   - 位置：`webui/config/data-qa-instructions.md`（规则正文唯一事实源）＋ `mcp-proxy.ts` 动态生成/静态核心镜像（`staticCoreRuleLines` 同步，避免两份漂移）。
   - 内容：按 Spec §3.2.0 合并方案 amend 既有小节（「问询范围确认」「数据回答质量规范」「失败预算与恢复」）并写入 §3.2.1 首会话触发／不触发／回复形态／频率／无可见数据规则；不追加平行第二套口径；确保「具体数据问题不插播引导、不加工具往返」；`applyContextAdoptionMarkdown` 等既有变换不破坏新增规则。
5. **Task 4：拒绝／空结果可执行下一步（子合同 B）**
   - 位置：`webui/server/proxy/inquiry-feedback.ts` 及 Task 0 盘点出的既有失败投影／空结果 `next_step` 生产者清单（唯一生产者），不新建码表；逐个出口映射 Spec §3.2.2 类别。
   - 内容：按 Spec §3.2.2 表格补齐各类别的用户可执行下一步与模型转述要求；来源歧义给出 `usableTargets` 中可见候选与可复制单来源重试表达式；无权限最小披露；空结果复用既有 `next_step` 并区分缺失类型；保持一致的信封字段与 `answer_verifiability`。
6. **Task 5：单测与回归**
   - `/api`／proxy 单测：多身份 starter 过滤矩阵、隐藏名负控、空范围、去重排序确定性、超时降级、fail-open、`prompts` 双 Profile 命名、instructions 长度与内容断言、失败类别下一步矩阵、既有 `REQ-0259`／`REQ-0284`／`REQ-0252` 回归。
7. **Task 6：隔离 Docker UAT 实跑与证据**
   - 按 [UAT-SUITE-ROLE-AWARE-FIRST-QUESTION-GUIDANCE](../qa/uat/suites/first-question-guidance/suite.md) 与 cases 执行 `FQG-R0`、`FQG-01`–`FQG-10`（映射 SC-01–SC-10），落盘脱敏 MCP 原始 JSON-RPC 报文、`mip local` 对照、清理记录；隔离 Compose 项目名、端口、镜像标签独享，结束 `docker compose down` 保卷。

## 验收

- **单测必过**：Task 5 全部矩阵与既有回归。
- **隔离 Docker UAT 必过**（`UAT-SUITE-ROLE-AWARE-FIRST-QUESTION-GUIDANCE`）：`FQG-R0`、`FQG-01`–`FQG-10` 全通过（SC-01–SC-10），含真实纯 MCP 身份（无 WebUI 账号）与必要的前台浏览器禁区核对（证明无 WebUI 用户可见面变更；如有涉及须补浏览器计时，见规范）。
- **`mip local`**：同身份同数据改前/候选真实 MCP 耗时、调用次数、错误与恢复对照；记录 `initialize` 握手时延与业务查询耗时。
- **门禁**：`npm run lint:spec-suite`（含 `lint:spec`／`lint:spec-docs`／`lint:uat-verdict`／`lint:e2e-ledger`）；相关术语／IA 门禁在触及范围适用时通过。
- **清理**：`docker compose -f deploy/compose/<file>.yml down` 保卷；确认无无主容器与测试凭据残留。

## 完成定义

- Spec SC-01–SC-10 全部具备可复核证据（单测＋UAT 跑次＋`mip local` 对照），测试台 INDEX 判定为 `PASS` 或符合约定的 `PASS WITH GAP／PASS WITH FINDINGS`；
- 开发台（Spec 头部阶段）、需求台（常青池阶段码）、测试台（INDEX）三台账同码镜像一致，配对 Plan 状态同步；
- 不新增无可逃生的门禁；主路径（具体事实题最短路径）与 `initialize` fail-open 有正反验收；
- `REQ-0254`／`REQ-0283`／`REQ-0259`／`REQ-0284` 既有合同无回归。

## 风险

- **握手时延回退**：新增 starter 小节与生成计算可能突破 1 秒决策线 → 设字符上限、复用既有缓存快照、超时降级回既有输出；SC-03／SC-07 实测把关。
- **权限泄露**：示例由模型可见元数据生成，若过滤遗漏可能暴露隐藏对象名 → 统一复用既有 ACL 过滤函数，负控成对验收（SC-01／SC-09），撤权重验。
- **与在途 MCP 改造冲突**：`REQ-0252`／`REQ-0284`／`REQ-0212` 改同一热点文件 → 开工前对齐波次，小步 PR，不一次混入多条。
- **规则文本漂移与冲突**：`data-qa-instructions.md` 与静态核心镜像双处改动，且新规则可能与既有小节重叠 → 按 Spec §3.2.0 amend 清单先评审再改，以一致性单测＋同源生成约束防止分叉。
- **与在途 MCP 改造的顺序依赖**：`REQ-0252` 未就绪时命名前提不成立 → 按 §3.3 硬顺序排车，未就绪候选上相关 SC 记 NOT RUN，不宣称通过。
- **模型不遵守首会话纪律或过度插播**：通过 UAT 用真实 MCP 客户端/合成对话验证触发与不触发边界；必要时调整规则措辞而非增加服务端往返。
- **`prompts/list` 客户端可见性差异**：部分客户端不展示 Prompt → 主引导仍经 instructions 与 `lucy_catalog` 可达，Prompt 仅增强通道（SC-08）。
