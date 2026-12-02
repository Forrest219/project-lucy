# REQ-0147 普通查数不走全域元数据工具 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-02（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261201-ordinary-query-metadata-path-spec.md`](../specs/lucy-20261201-ordinary-query-metadata-path-spec.md)（收口后 **v1.2／S5**） |
| Plan | [`docs/plans/lucy-20261201-ordinary-query-metadata-path-plan.md`](../plans/lucy-20261201-ordinary-query-metadata-path-plan.md) |
| 收口任务单 | [`docs/plans/lucy-20261202-semantic-mcp-batch-s5-closure-plan.md`](../plans/lucy-20261202-semantic-mcp-batch-s5-closure-plan.md) Wave A |
| 台账号 | **REQ-0147**（常青需求池；不入既有核心分母） |
| 层级 | **功能合同** |
| 结论 | **SC-01–SC-08 合同项均有证据；测试台 `UAT-SUITE-ORDINARY-QUERY-METADATA`＝PASS**（[2026-12-01-kscc-oqm-r0-04](../qa/uat/suites/ordinary-query-metadata/runs/2026-12-01-kscc-oqm-r0-04.md)，规模档）。本条收口**不表示可上线** |
| 授权链 | 终稿确权（委托人 2026-12-01「授权定稿」）→ 开发授权（同日「授权开工」）→ 规模档 UAT PASS → 功能合同收口（2026-12-02；批次计划批准：D4＝凭现有 PASS 直接收口） |

## 一、出口矩阵（SC → 证据）

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-01（四工具从清单消失；含 admin 名／显式 `sl_validate`） | 通过 | UAT OQM-01；单测 `mcp-proxy-acl`／`kx-acl`／`row-policy-ac-p1` REQ-0147 隐藏臂 |
| SC-02（已授予直调 `unscoped…`；正文无来源清单；修复载荷） | 通过 | UAT OQM-02；单测 `kx-acl`／`denial-repair-hint`／预设 `tool_forbidden` 臂 |
| SC-03（六条全真仍可见／可调） | 通过 | UAT OQM-03（`lucy_admin` 六条全真，未 BLOCKED） |
| SC-04（主路径 catalog→read_source→query 有事实行） | 通过 | UAT OQM-04 |
| SC-05（拒后从响应 `nextTools` 取 `lucy_read_source`） | 通过 | UAT OQM-02（审计行序 拒绝→放行） |
| SC-06（D6 中英指引同命题） | 通过 | 单测 `mcp-proxy-instructions`；UAT OQM-01 主注入断言 |
| SC-07（零来源 B15 正文干净） | 通过 | UAT OQM-02 零来源臂＋单测 B15 臂 |
| SC-08（拒绝后同身份 `lucy_query` 仍成交） | 通过 | UAT OQM-04／OQM-02 后继查数 |

## 二、状态与镜像

- Spec／Plan／需求池正文／backlog／e2e／docs／plans README：**S3 → S5**（本记录为现值锚点）。
- 测试台 INDEX 保持 **PASS**（规模档跑次不变；不改写 P1-88／REQ-0142 历史 PASS）。
- Spec 收口前状态行误写「UAT NOT RUN」：以 INDEX 与本跑次为准更正，属台账对齐，非复跑。

## 三、边界与遗留

- **≠ 可上线**；发布取证／客户环境不在本条出口。
- 不改写 P1-88／REQ-0142 已 PASS 跑次；本条新句子自 S5 起在取代范围内替代旧句（见 Spec「取代关系」）。
- 同批推进：REQ-0148 仍 S4／UAT FAIL（另 Wave B，须另行明示可改运行代码）；REQ-0128 仍 S1；P1-78 不得标 S5。
