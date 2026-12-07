# REQ-0211 常青需求池正文完整性门禁（撞号与合并丢行）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | `REQ-0211` |
| 类型 | 事故修复 |
| 优先级 | P1（工程门禁） |
| 阶段 | S5（2026-12-06 工程出口；单测与旧提交回放见下文） |
| 授权边界 | 委托人 2026-12-06 会话授权：现在入池并授权，只做 `docs/backlog/entries/` 完整性检查。只改 `scripts/lint-spec-docs.mjs` 及其单测，不动产品运行代码。 |

## 来源与验收

2026-12-06 盘点 `lucy-v0.40` 时发现 5 份正文撞号（REQ-0170／0171／0175／0176／0177 各有两份），另有 REQ-0118、REQ-0174 两份正文没有池行。原因是并行分支各自分配 ID，合并解决池表冲突时只取了一边。清理和改号见 [REQ-0206](REQ-0206-governance-group-directory.md)～[REQ-0210](REQ-0210-enterprise-identity-and-delegated-governance.md)。

`lint:spec-docs` 的 `inventory-stage` 规则新增 `checkBacklogEntryIntegrity`，检查以下几项：

- 正文文件名须以稳定 ID 开头，同一 ID 不得出现两份正文。
- 头部「稳定 ID」行若存在，须与文件名一致。
- 每份正文须被同 ID 的池行链接；其他行的交叉引用不算归属。
- 池行链接的正文须存在，「正文」链接须指向同 ID 的正文。

出口证据：

- `node --test scripts/lint-spec-docs.test.mjs` 67 项通过，含本条夹具单测。
- 把新脚本放到清理前的提交 `aa368ae0` 上回放，报出全部 5 处撞号和 7 份无池行正文；清理后的工作区 0 违规。

同批附带（委托人 2026-12-06 授权）：`pm:gaps` 的 `GAP-CONN-PREMATURE` 原文案写死「待前台浏览器跑次落盘」，与 REQ-0191 已有浏览器跑次的事实不符，改为说明真实原因：测试台现行判定未达连接闸要求的严格 `PASS`。判定逻辑不变。

## 关联

- [错题：并行分支分配稳定 ID、合并时池表丢行](../../lessons/2026-12-06-backlog-id-collision-and-merge-row-loss.md)
- [门禁命令及 CI 映射](../../governance/test-layers-and-release-gates.md)
