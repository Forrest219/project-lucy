# REQ-0290 Spec 套件独立评审记录（Kimi Code，R1）

| 元数据 | 内容 |
|---|---|
| 评审对象 | [Spec](../specs/lucy-20261218-role-aware-first-question-guidance-spec.md) v0.1-draft · [Plan](../plans/lucy-20261218-role-aware-first-question-guidance-plan.md) v0.1-draft · [UAT 套件](../qa/uat/suites/first-question-guidance/suite.md) · [REQ-0290](../backlog/entries/REQ-0290-role-aware-first-question-guidance.md) 及三台账登记 |
| 评审日期 | 2026-12-18 |
| 评审工具 | Kimi Code CLI（`kimi` 2.5.3，非交互 prompt 模式，只读评审，未修改文件） |
| 总裁决 | **CHANGES REQUESTED**（3 P1／7 P2） |
| 处置 | 已按意见修订至 Spec／Plan v0.2-draft；P1 全部处理，P2 已处理并保留终稿前确认项。2026-12-18 同日按委托人明示终稿确权推进至 S2（v1.0，无需 Codex CLI），§8 开放问题已按推荐答案裁定 |

## 发现与处置

| 编号 | 级别 | 位置 | 问题摘要 | 处置（v0.2-draft） |
|---|---|---|---|---|
| P1-1 | P1 | Spec §3.1.2、Plan Task 0/3 | `prompts/list`／`prompts/get` 现状完全由业务 Skill 驱动（prompt 名＝Skill 名，get 走 `getSkillByName`）；新增固定 Prompt 未定义 list/get 合成规则、保留名冲突行为与双 Profile 派生关系 | Spec §3.1.2 新增「Prompt 通道共存合同」：注册表同源命名派生、list 固定条目置前＋Skill 条目、get 先固定后 Skill、保留名冲突固定条目优先且 Skill 仍经 `lucy_skill_search`／`lucy_skill_read` 可达、无同名重复；开放问题 3 收窄为具体规范名确认 |
| P1-2 | P1 | Spec §3.2 与 `data-qa-instructions.md` | 新规则与既有「问询范围确认」「数据回答质量规范」三类缺失、「失败预算与恢复」重叠，触发优先级未定 | Spec §3.2.0 新增合并方案表：具体数据主题／业务词优先走既有澄清不触发引导；空结果引用既有三类缺失；重试沿用既有预算；引导不改 `[C1a]`–`[C6]`；Plan Task 3 明确 amend 既有小节 |
| P1-3 | P1 | Spec 元数据／§3.3、Plan 开工前置 4 | 依赖 `REQ-0252`／`REQ-0284`（均 S1、v0.44.0），本条目标版本「—」且无硬合入顺序约束 | Spec §3.3 新增合入顺序硬约束（须晚于或同波位于 `REQ-0252` 之后；依赖未就绪相关 SC 记 NOT RUN）；Plan 开工前置 4 与风险同步 |
| P2-1 | P2 | Spec SC-01 | 「两个身份」与所列三档不一致 | 改为 ≥3 档正控身份＋1 档无 catalog 工具权负控身份；FQG-01 同步 |
| P2-2 | P2 | Spec §3.1.1 规则 2 | 「下限 1 条」在可见 source 无可生成素材时不可达 | 补充 `no_composable_material` 边界与引导说明；SC-02、FQG-02、fixtures 同步 |
| P2-3 | P2 | fixtures.md | 引用不存在路径 `semantic-layer/dataforai/_schema/superstore.yaml` | 改为 `examples/docker-demo/project-template/semantic-layer/demo-mysql/superstore_orders.yaml`／`semantic-layer/demo-mysql/superstore_orders.yaml` |
| P2-4 | P2 | Spec SC-03、FQG-03 | 缺 `canonical` 会话首问示例小节零 `lucy_*`／`kx_*` 旧名断言 | SC-03 与 FQG-03 增补该负控检索 |
| P2-5 | P2 | Spec §3.1.2 表 2 行 | `starterQuestions` 在 catalog 的 scope／分页落点未限定 | 共存合同第 4 条限定仅 `sources`／默认范围顶层、`scope=connections` 不返回或空数组、cursor 分页不逐页重复；FQG-03 同步 |
| P2-6 | P2 | Plan Task 4 | 「唯一生产者」清单未先盘点 | Plan Task 0 增补既有失败／空结果 `next_step` 出口盘点；Task 4 改为按清单逐出口映射 |
| P2-7 | P2 | Spec SC-04、cases FQG-04 | 真实宿主「不触发」为概率判定，轮次未定 | SC-04／FQG-04 写明真实宿主每场景 ≥10 轮并记录触发一致性；增补 ④b 具体业务词多来源走既有澄清场景 |

## 确认无问题的点（节选）

- 三台账同码一致（常青池 `S1｜`、INDEX `NOT RUN`、e2e-ledger、suite-faces `faces:["mcp"]`／`tier:"strict"`／`mip.local`）；`lint:e2e-ledger` 0 违规。
- 形态门禁（闭口层级、画像 4 行、Terminology Compliance、伪代码、Plan 五段、中文状态词、阶段码 S1、索引登记）通过。
- 架构对齐引用（MCP §2.2／§6.3、AR-01／AR-05、ADJ-004／ADJ-005）均可解析。
- 授权／最小披露负控、第一性原理正反验收、纯 MCP 覆盖、MIP 分级、无越界声明、背景事实核验均成立。

## 附注

- 原始 CLI 输出留档于主工作区 `inbox/req0290-kimicode-review.txt`（过程日志，非正式证据；不入库）。
