# UAT-SUITE-REQ0400-ACCESS-MAP-EVIDENCE

| 字段 | 内容 |
|---|---|
| 套件 ID | `UAT-SUITE-REQ0400-ACCESS-MAP-EVIDENCE` |
| 关联需求 | [REQ-0400](../../../../backlog/entries/REQ-0400-access-map-evidence.md) |
| 配对文档 | [Spec](../../../../specs/lucy-20270101-access-map-evidence-spec.md) · [Plan](../../../../plans/lucy-20270101-access-map-evidence-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md) |
| 验收面 | 本机 Docker Compose 最低配置 `2C/4Gi`，`lean` 小批量自建，复用已核验同构种子，真实前台 Chrome 1440×900 |
| 当前判定 | NOT RUN · S4.1 复验待执行 · [前两轮 FAIL](runs/2027-01-01-codex-amev.md) |

[独立终审记录](../../../../reviews/2027-01-01-access-map-decision-review.md) · 与本目录用例、夹具同版冻结。

## 前置与判定

合同回归，源于需求正文中的源码对照，未认定现场事故。核心任务为 02。 管理员能从访问关系图判断当前差异是否有调用时越权证据，且不会把缺数读成闲置。 按夹具记录基线与候选 SHA、身份、输入差异，按序执行 UAT-AMEV-01 至 06，全部必做。无跨套件门禁，不增 MIP。前置缺失记 BLOCKED，实际不符记 FAIL，未跑记 NOT RUN。仅六项全部满足判据方为 PASS。任一反例误放、合法路径误拒或恢复失败均阻断本项。

## 证据

在 runs/ 下以日期、执行者和批次新建记录。逐例列预期、实得、耗时、证据路径、清理结果和判定，脱敏后回链 INDEX 和勾连表。保留首败和复验差异，不合并旧跑次。
