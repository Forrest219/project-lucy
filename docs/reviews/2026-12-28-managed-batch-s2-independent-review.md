# REQ-0344 受管批次双仓独立终审记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0344 受管批次双仓独立终审记录 |
| 文档类型 | 设计终审 |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张星辰 |
| 基于材料 | [REQ-0344](../backlog/entries/REQ-0344-managed-batch-consumption.md) · [Spec](../specs/lucy-20261228-managed-batch-consumption-spec.md) · [Plan](../plans/lucy-20261228-managed-batch-consumption-plan.md) · [用例](../qa/uat/suites/req0344-managed-batch-consumption/cases.md) |
| 适用范围 | 2026-12-28 双仓设计确权，开发与环境授权另行办理 |
| 输出位置 | docs/reviews/2026-12-28-managed-batch-s2-independent-review.md |
| 对侧记录 | project-moz · `docs/reviews/2026-12-28-managed-batch-s2-independent-review.md` |
| 结论 | R3 通过，B1～B3 均闭合，剩余实质阻断 0 项。S2 设计冻结，待开发授权 |

## 评审范围与独立性

双方均为 docs/managed-batch-20261228 工作树，Lucy 基线 ecc00558e0，Moz 基线 322c388c56。Lucy 集成线 d48dcb626 仅作差异核对。起草会话负责修订与登记，每轮独立启动 Codex CLI 临时只读会话，无共享起草上下文、记忆、联网或再委派。按当轮磁盘文件审阅，含未跟踪新增文档。评审依据为本地设计、代码和协议，不包含私有业务包或云端访问。

R1 双仓退修，发现六组阻断。R2 确认通用性、线上链路设计及交互六问，仍有三处边界条件需闭合。下表记录最终裁决与可推翻结论的测试。S2 只冻结设计，所有运行验收均待实施。

| 审查项 | 取证、修订与反例 | 对应验收 |
|---|---|---|
| R1-1 广权 | Lucy acl.ts 原有 catalog_bound 可展开全行。Spec §2.1 先隔离受管对象再计算交集。目录角色、别名直查及旧会话不得穿透，批准角色仍可用 | V13，SC-05/06 |
| R1-2 协商与证明 | 旧版只检查 tools。规范附录 §1～3 要求双向能力与受信登记，绑定完整请求、语义、物理视图及策略。变更正文或换兼容通道必须拒绝 | V1～4、7～8，D0/L0 |
| R1-3 撤销与自批 | 统一发起自然人和服务控制人，独立复核，已知撤销立即拦截。20 秒后台续验，失联最多 60 秒，拒绝迟到续期 | V11、13，SC-07 |
| R1-4 重激活 | Moz revisions.py 代次递增但发布键固定。重激活 A 保留首封，仅查询历史状态，不能占用旧键改包 | V6、9 |
| R1-5 跨版 | 原产品级预览与缓存无法证明版本。按回执定位，staged 与 active 分离，现态、审批样本和最近失败独立 | V5、10，SC-08 |
| R1-6 恢复 | Moz §4.1 库内锁和分片账、撤写权与独立底表。Lucy §3.1 单实例持久屏障、按产品差量恢复，实查及审计后开放 | V12，SC-07 |
| R2-B1 首次未达 | 核验原主体、有效证明，锁内排除意图、批次及墓碑，只有匹配 not_received 可原包重发。已受理只查，未知不写 | V2、14 |
| R2-B2 失败代次 | 同代次复算失败保留 B 预览。新版本激活失败则 B 禁预览与新审批，A 在授权有效时仍可查 | V10a/b |
| R2-B3 历史批准 | 迟到操作只终止自身，正常替代保留 superseded。实际撤回才终结。用 state_seq 拒绝同代次乱序 | V15 |
| 四画像与工具 | P1 纯 MCP、P2 语义与权限、P3 单机运维、P4 口径可核，原路径保留。治理回执查询限原受信主体，四问见 Lucy §2.2 | SC-01～10 |
| 交互 Q1～6 | R2 全部通过。页头与列表入口、两个次动作及单一批准动作、面板状态、截断说明、基准页控件、术语与翻译防御均有设计依据。无导航变更 | E1～9，SC-10 待前台验证 |

## 可行性与证据限度

清洗后的日级与小时级资料是约定起点，不含原始 API 采集。上游在获准环境入只读区，Moz 以受审执行件从空目录重算、核验与封存，Lucy 独立审批后经纯 MCP 查询。计提与库存必须固定平台镜像、命令及调度模板，QA 另做未预告输入扰动。若需修改平台、能读旧成品、不能正确反映扰动、未获权限能查到候选，或回切不能恢复合法 A，验收失败。

仅有独立算法实验支持计算可行性。Moz 仍须补非 dbt 执行证据、容量实测和 MySQL 封存，Lucy 仍须补主干原生 schema、暂存预览、受管 ACL 与定向加载。授权、驻留、运行资源、真实调度与回读证据缺一均不得判上线。计划估算为工程假设，D0/L0 后复估。

## 独立复核与送审快照

用 Python 与 Node 分别从附录提取合成样例，核对请求、产物、来源策略和行摘要。两端样例请求 SHA-256 均为 `ce09ea07804bd9bc7a73ce7d5a2f8f12497dc8212459952a7e28eea383f74efa`，修改 Wiki 或 overlay 换行即变化。Moz 与 Lucy 集成线 JSON Schema 接受原生样例，Lucy 当前主干按预期报缺 git_sha。该负对照列入 L0。没有执行线上握手、真实库写入、浏览器或 UAT。

以下 SHA-256 对应最终送审时点。确权后 Spec 和 Plan 仅更新版本、阶段、授权说明和评审回链。按 R3 建议，S-005 另注明 V10b 在独立故障分支执行。规范性附录摘要同时锁定在 Lucy Spec。

```text
147ffc96910f5ede5b17584a8c7af8cc22ac67f9a70982f71decb0939c2193f7  docs/specs/spec-013-managed-batches.md
12ea86bdb17f2c10229bb2d8c8c64189410da7b121233e902b1a51ad87e171e0  docs/runbooks/managed-batches-plan.md
588550ef5b6aaadd300abe9de71c2a49610a2780369dbd96c953cb9af4ca37fe  docs/runbooks/managed-batches-wire.md
d974941eeba525ccf18396270729404685c52f1d78a88aa5dc1657c80741c232  docs/stories/managed-batches.md
44b57dfbb80620f59c73ec35351ab241d8b5241a205da55c170d1a1de470137e  docs/scenarios/s005-managed-batches.md
58859ef1c7dcfc6774e3fc69316fb29cf9199c612b05760b4edda5feb7ddbcb5  docs/specs/lucy-20261228-managed-batch-consumption-spec.md
404938869a46e87de8d8ac3c0ea2a728eaea103f8c7f1ec87b7623d49d9f72ee  docs/plans/lucy-20261228-managed-batch-consumption-plan.md
bb7df80eeef70c51555fe7725115bc73ba4f249ecd3686e90e5ac142ca326c47  docs/qa/uat/suites/req0344-managed-batch-consumption/cases.md
```
