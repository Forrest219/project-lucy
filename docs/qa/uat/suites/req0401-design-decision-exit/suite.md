# UAT-SUITE-REQ0401-DESIGN-DECISION-EXIT

| 字段 | 内容 |
|---|---|
| 套件 ID | `UAT-SUITE-REQ0401-DESIGN-DECISION-EXIT` |
| 关联需求 | [REQ-0401](../../../../backlog/entries/REQ-0401-design-decision-exit.md) |
| 配对文档 | [Spec](../../../../specs/lucy-20270101-design-decision-exit-spec.md) · [Plan](../../../../plans/lucy-20270101-design-decision-exit-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md) |
| 验收面 | 本机 Node 静态检查，按 `2C/4Gi` 预算，`lean` 小型 Markdown 和 Git 夹具，每例复制隔离，不启动服务或复用业务卷 |
| 当前判定 | PASS · S5 功能合同已收口 · [跑次](runs/2027-01-01-codex-tdex.md) |

[独立终审记录](../../../../reviews/2027-01-01-access-map-decision-review.md) · 与本目录用例、夹具同版冻结。

## 前置与判定

治理合同与对抗样例，源于 TD-187-01 升格及旧分支延期，核心任务为 03、05。 维护者能追溯每条临时决策的延续或退出依据，并在记录不完整时获得可操作的纠正提示。 按夹具记录基线与候选 SHA、身份、输入差异，按序执行 UAT-TDEX-01 至 06，全部必做。无跨套件门禁，不增 MIP。前置缺失记 BLOCKED，实际不符记 FAIL，未跑记 NOT RUN。仅六项全部满足判据方为 PASS。任一反例误放、合法路径误拒或恢复失败均阻断本项。

## 证据

在 runs/ 下以日期、执行者和批次新建记录。逐例列预期、实得、耗时、证据路径、清理结果和判定，脱敏后回链 INDEX 和勾连表。保留首败和复验差异，不合并旧跑次。
