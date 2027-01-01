# REQ-0375 v0.7 验收证据复用单

2027-01-01 · [复用约定](../../suite.md#证据复用) · [子场景](../../cases.md) · [本轮](report.md) · [独立终审](../../../../../../reviews/2027-01-01-req0375-ops-authoring-v07-final.md)

## 范围、身份与复核方法

目标运行树 c37425c90 至 6741a4bf7 的 webui/server、deploy/authoring 无差异。以下按断言引用，原报告整体判定、原失败与重跑不变。[87 条定位记录](history.jsonl)中 source=12、13、close 分别指向 [uat12](../2027-01-01-v06/uat12-traces.jsonl)、[uat13](../2027-01-01-v06/uat13-traces.jsonl)、[close](../2027-01-01-close/traces.jsonl)，line 从 1 起，SHA-256 含该行换行符。索引保留同场景对照及失败，不能按行数计通过。以原 run 的完整调用序列、审计、原判及下表限项为准。候选原始记录另按 [v07 请求](../2027-01-01-v07/requests.jsonl)、[审计](../2027-01-01-v07/audit.jsonl)、[宿主检查](../2027-01-01-v07/checks.json) 中 run 和 connection/tag 定位。

- [原镜像清单及宿主](../2027-01-01-v06/report.md#复现实验)和 [close 环境](../2027-01-01-close/report.md#环境及取证)对应 arm64 OrbStack Compose、无源码挂载、uat11 lean 合成种子与隔离卷。12 = 768730647 / 264cd8f4a54615fbab888ce51fdf8a43bddb326f9aa3451c92769e00ea31536f，13 = a2510a242 / fb0418237918c6359df3c92633324fe3849fe770c1fbe5a0a26b16026bf3fce2。close 的 B2、B3 候选、host、extra、scope、split 均为 13。B3 base 为 ebb37a749 / 5bb58efcd6507f6a9617d032a21b09aa9a9362c9a91fd866e56cc883f90e1474，旧写者无作者制品。旧组仅取功能证据。
- [目标及各中间镜像完整摘要](../2027-01-01-v07/report.md#可复查的基线)。v07 gate、orig、cc、cx、wal、edits 为目标原跑次，2C/4Gi，规程与评测仍限草稿。91ba1af1c、421958faa 之后工具说明、显式行数和金额列单位处理变更，不取此前的宿主提示与口径判定。stop、policy、other 仅签中断、授权和实例。slow、restore、startbad 的恢复以本轮 budget、runtime、startup 为准。flip 生产者见下。
- Claude Code 2.1.346 / DeepSeek-Flash、Codex CLI 0.180.0 / 默认模型未披露。双端指各自无预装、隔离会话、仅接 Ops、canonical，纯 HTTP MCP 依原文件名分 canonical 与 legacy。模型底层小版本不可核实。题目按[夹具](../../fixtures.md)与下表限定，盲题不泄露答案。A 配置无原件，A+ 加业务规程通道，B 有原件读权，R 只读，C 问数，D 混合，I 巡检，E 独立实例。角色、profile、宿主不互代。
- 从 768730647、a2510a242 分别比对至 c37425c90。新增 metric_consistency，改变语义依据、请求预算、授权代次、分组审计和预览降级。原 Wiki / 规程 / Eval 专属字段处理、非配置问数和巡检、角色配对、原计划认领与幂等分支不依赖新公式。ops-batch 的变化限预览审计降级，ops-tools 在准备和直达预览捕获代次。只保留不依赖新裁决的结果，授权、字段正确性与执行审计分开核。预览待核、预算、发送屏障、组内事务和性能只签 v0.7。

## 逐项复核

| SC | 取证对象、原输入与可复用的断言 | 本版单独核验和排除项 |
|---|---|---|
| 01 | v07 gate 双端 A 订单、重开、receipts 盲测，orig B 已有独立定义自动读取 | 逐会话核实际准备、预览和 [SQL 真值](../2027-01-01-v07/sql.json)。排除 read 缺独立定义与早期超时 |
| 02 | 12 双端 A table-fixed12 只启用 customers，仅编排和选表，固定裸物理名，排除初始错误夹具 | v07 gate A/A+ 双端实算、纯工具双 profile。Codex A+ 只取 resume1 整段 |
| 03 | 12 pure A negatives 仅占位、禁用多对多原检查。对应原生检查未改 | 分元、独立定义、反向、修正按 [v07 矩阵](../2027-01-01-v07/matrix.jsonl)。双端 V02、V07 与缺分母分别同会话，后两项 Codex 用完整 resume1 |
| 04 | 12 双端 A limited-r12 与 close self1 仅无权不披露，host/edit-host1 仅 B 指定单行改动 | v07 edits 双 profile 与 [增量比对](../2027-01-01-v07/edit-checks.jsonl)，本轮 tx、wiki 双历史版本。stop 只签原键收敛及至多一次 |
| 05 | 12 双端 B wiki-valid、denywiki-r12、pure wiki-guard，合模板授权键、越界拒绝、原读者不变 | 本轮 Wiki 原生预览及版本对照，旧无标题简版不签合模板成功 |
| 06 | 12 双端 B procedure-full12、eval-full12，仅专属字段、空读者及禁止执行，结合 [Eval 解析](../2027-01-01-v06/uat12-eval.jsonl)；missing-full12 作旧对照 | 双项原题、四项及缺材料看本轮完整会话。原语义 ready 不复用，事务看本轮 reversal |
| 07 | 12 pure extra12 仅旧名、入参与可见范围 | v07 gate、edits 复核表及语义。本轮 direct 按原始 dry_run 重放 Manifest、Wiki，不沿用旧审查状态 |
| 08 | v07 cc、cx 各自取消与明确确认，edits 缺摘要、错摘要、持久化及同键重复 | 本轮 seed 复查无确认拒绝、明确确认、同键回放。未自动发布 |
| 09 | 12 双端 R readonly-r12 仅只读及不写，I inspect-off12，Claude D mixed-r12，13 双端 C query-cat13、Codex D mixed-confirm13 首轮。close B2 r4、scope/multi1、split/s1 限配对及配置边界 | v07 wal 实际问数 2、越界和合法恢复。本轮 direct 交叉身份。早期 D 超时不计成功，不沿用 R 的语义口径 |
| 10 | 13 双端 A orders-off13，close host/ignore、deadline 仅握手降级仍能发现并走原预览。B2 r4、split1/2、双 profile 仅可见工具、控制通道恢复 | v07 gate、wal 核实实际准备及直达预览，未用旧版工具描述替代候选 |
| 11 | close extra/crosse1 同名外实例，B3 原件外改和丢回执先查再重放。只取原生认领和效果次数 | v07 other、wal、flip、stop 核归属及换版。本轮单连接撤权、过期、制品暂失，不把并发窗口强配到个人请求 |
| 12 | close B3 base1/cand1/base2/cand2 保留原卷 v1 新写者消费和未决 v2 旧写者拒绝，13 wronghash、timeout、restored 仅错摘要、旧故障回落及问数 | 本轮 runtime、startup、budget、失效与重放分别验证。旧超时不签新时限 |
| 13 | v07 control、groups、policy、wal 及 [实现验证](../../../../../../reviews/2027-01-01-req0375-ops-authoring-v07-cr.md) | 本轮补预拒计数、在途隔离、部分回滚、响应超限。虚假来源不构成证明 |
| 14 | 仅 [v07 MIP](../2027-01-01-v07/mip.md) 两组完整各 792，保留原对照、样本和延迟波动，真实累计超时与恢复另计 | 本轮补超限与审计关联。未混合两轮分位数或复用旧预算 |

## 有效换版对照

各行按镜像 ID、制品 artifact_digest、执行 rules_digest 顺序列 SHA-256。审计按 v07 flip 的 revisionretry、rulesretry、candretry 的 beforetx / aftertx 核对，生产端能实际审查并生成 v2，接管端验证码及原键，读取用同组 B。只做计划绑定比较。

| 生产者 | 修订 | 镜像、制品、规则 |
|---|---|---|
| revision 隔离构建 | 20261229.7 | 067d25954fdc697bac9d7198cb2fc5d5c9fd9fafdc7a0f94ee5a9aa19e55bdc6 · e51fc35c40043c2fa8daa95ca185f47447fedf0d2e57503bb1ea35b0dd47dd8f · b9e2f5fd48ffb0a90a4a9519d33d6fcdd2a87018f8fc21921b3e134281cf1d67 |
| rules 888d8a634，与 12、13 同制品 | 20261229.8 | b7701e22d5b881bb7d0d47fa75a4e2fc4db7906c361d14008c946fae6ab9f9cb · ee8d19b06aeda5e457a8d0c135ae6e43b30aecc12dc9f6b51f294a65fe91b2d4 · c5d28e19847f95fe8e6b721220b6a2e5fd05283dce3e5f238a0e6112e764cb0d |
| cand 91ba1af1c，兼作接管端 | 20261229.8 | ee2df7ffa304bb37dce3cd0d3174b191a271981bb12eb7ff7b65004bc0314985 · 8af62bc7844a836706ce069b0b94c47098496144df9681e5118720747a12b895 · 7a88727823ec24971f60050635df114b3b30c8069478f1ce77c336bc24c5f9a7 |

修订与摘要耦合变化、同修订仅规则变化分别拒绝新认领并要求重新预览，相同组确认一次可重放。两次服务换版均未修改接管端信任配置。

## 签署范围

2027-01-01，集成人 Codex 对照 Git 树与逐行索引复核。两个端点的 server 树均为 652d99d334014bf7bf098187be29a779be965b96，制品树均为 c57aec1792b4cf11392687c8b5fdc962e46fc241。独立复核人 Claude Code 新会话对历史断言作限定签署。上表追溯来源服从以下签署范围。

1. SC-05 仅 Wiki 专属字段及原读者边界，SC-06 仅 Eval 字段和无写入，SC-09 仅 C、D 各自实际问数、巡检、R 无写入、配对授权和跨域拒绝。SC-10 仅未配置、断开可重试、无写入和同身份重连。
2. SC-11、12 仅 close 的 extra 同名外实例不可用、原件未变及 B3 的并发外改、丢回执原键回放、v1 新写者和未决 v2 旧写者原生拒绝。依据 [B2/B3 检查](../2027-01-01-close/checks.json)及对应请求，未用早期缺证跑次代判。
3. 旧模型选择、旧准备和预览的状态、执行审计、降级、恢复 ready 与性能均不签。旧题作输入索引，SC-02、03、04、05、06、07、09、10 的选表、负例、受限维护、Wiki 正反、规程和评测单项、组合、旧名、巡检、R、指引与重连均在目标直接补验。SC-01、08、13、14 不借用 v0.6 结论。
