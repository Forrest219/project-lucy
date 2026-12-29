# REQ-0344 夹具与隔离

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0344 夹具与隔离 |
| 文档类型 | UAT Fixtures |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张星辰 |
| 基于材料 | [REQ-0344](../../../../backlog/entries/REQ-0344-managed-batch-consumption.md) · [Spec](../../../../specs/lucy-20261228-managed-batch-consumption-spec.md) |
| 适用范围 | 内部 UAT 模拟数据 · S-005、SC-01～10 已执行 |
| 输出位置 | docs/qa/uat/suites/req0344-managed-batch-consumption/fixtures.md |

[套件](suite.md) · [用例](cases.md) · [12-29 内部联合验收](runs/2026-12-29-lucy-moz-s005.md) · [平台内部跑次](runs/2026-12-29-req0344-platform.md) **PASS WITH FINDINGS**，发布级 MIP 未验

夹具档 lean，小批量自建，优先复用已有 named volume。见[档位](../../scale-baseline.md)。合成库存期初 10、0、5，入库 4、7、0，出库 3、2、1，B 仅将第二项入库改为 9。另一合成产品采用两分区、共 51 行，每行数量 1，A 单价 2，B 只将第二分区的 25 行改为 3，期望合计 102 与 127。无约束来源和受保护来源分别验证，另准备漏一分区及缺键副本。

准备发布服务、独立审核、授权与未授权消费身份，并以一名已撤权者保持旧会话。按产品、连接和角色隔离。普通读者无上游权限。使用独立 Compose 项目，结束 down 保留卷。运行前核实旧连接未变，禁止使用生产凭据或把受限材料带入测试仓。

受控联调另按 project-moz S-005 执行，记录软件、快照和核验摘要。验收全量核对不能只看样本。本地内部模拟数据用隔离测试账户直接执行。线上另行确认数据驻留与运行许可，云端证据不得用合成对照替代。
