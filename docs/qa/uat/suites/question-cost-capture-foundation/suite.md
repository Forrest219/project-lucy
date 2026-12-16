# UAT-SUITE-QUESTION-COST-CAPTURE-FOUNDATION — 问询成本采集底座

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-QUESTION-COST-CAPTURE-FOUNDATION` |
| 总账 | **REQ-0257** |
| 合同 | [Spec](../../../../specs/lucy-20261212-question-cost-capture-foundation-spec.md) · [Plan](../../../../plans/lucy-20261212-question-cost-capture-foundation-plan.md)；v1.0，SC-01–13，以Spec头部现值为准；原SC-01–10及其四处修正保留 |
| 结果槽 | `QCF-v043`，`profile=v043` |
| 环境 | 单实例、隔离本机 Docker compose，显式项目名、独立端口与可写卷；最低充分档 **lean**；真实纯 MCP 与内部 typed writer／审计持久化检查；无 WebUI 必做面 |
| 验收面 | `faces=[api,mcp]`、`tier=strict`；api 指既有后端接口及内部持久化合同，不表示新增 HTTP 接口 |
| 结果 | **PASS**（strict 退出码 `0`，14/14 用例全绿）；2026-12-16 S5 隔离 lean 跑次见 [runs/2026-12-16-qcf-v043-s5.md](runs/2026-12-16-qcf-v043-s5.md)。单测绿灯不代填本槽 |

## 范围与结果语义

本套件验证未来企业内部Agent“数据消费报告”的采集／轻加工底座：Lucy调用元数据、既有审计同事务落盘、可选模型用量内部writer、事件时可信Agent／app／purpose、资产引用与动作、运行／决策版本及覆盖声明，按受限source／cohort／可信归属复算 `count/sum/min/max` 与 `valid/missing`。不新增HTTP／MCP入口、宿主适配器、页面、看板、价格／费用计算、复杂rollup、Agent行为分类器或p95功能。

字节量分别验 `requestEnvelopeBytes`（已接受请求包）、`executionArgsBytes`（掩码后 canonical 参数、截断前）与 `responsePreparedBytes`（`handler_buffer` 准备缓冲件）；互不替代。准备不等于 delivered。本地 `handlerElapsedMs` 附 `endBoundary`，不含异步 gate.prepare／finish，不代表宿主最终答案或用户完整等待；缺失值保留 null 与原因，legacy 不猜测回填。

**MIP 分级与局部对照口径（对齐 `DEVELOPMENT.md`「MIP 分级验收」）**：当前设计阶段将本条归为**普通 MCP 变更（低/中风险设计判断）**——前提是实现严格遵守 SC-09（无新增网络调用、`await` 或全 payload 复制，仅做有界同步元数据采集与同事务落盘）。**不无条件预判豁免**：开工与合入前须按实际 diff 复核；若实现触及代理热路径共享锁、请求放大或跨请求共享机制，须按治理升级对应受影响场景的专项 [UAT-MIP](../mcp-inquiry-performance/suite.md) 实测。无论是否触发专项 MIP，QCF-09 均必做两类分离证据：① 300 次采集器局部同步开销均值门（`≤max(1ms, 基线5%)`）；② 同环境、同身份、同数据的**真实 MCP 基线／候选局部对照**（记录请求耗时、成功／错误数与调用次数），且本槽不替代完整版本 MIP。

## 精确必做矩阵

QCF-R0 是测试前置门，不是新增产品 SC。详细步骤见 [cases.md](cases.md)，数据与执行交接见 [fixtures.md](fixtures.md)。

| 用例 | Spec | 本版 must |
|---|---|---|
| QCF-R0 | 前置 | 候选／基线、授权、隔离项目／端口／卷、独立元数据 oracle、prepare→resolved manifest、脚本与故障点就绪、精确集合与 evidence 槽 |
| QCF-01 | SC-01 | 三路 bytes 各按真实观察边界；UTF-8／掩码／截断差异；prepared 不冒充 delivered；只存元数据且采集 JSON ≤8192 UTF-8 bytes |
| QCF-02 | SC-02 | success／deny／budget／early／stream failure 的已观察／未观察与 endBoundary；未知不记 0；legacy NULL；采集与原审计同事务、不留半份新事实 |
| QCF-03 | SC-03 | 真正重试与重复重放分开；operation 与 attempt 层不双加；attempt 全数＋最多16项明细，溢出 omitted／partial 可见 |
| QCF-04 | SC-04 | 同进程并发、嵌套与同源单调起点／首次收尾first-wins；end后observation／auditMeta／recordAudit延迟不延长新cost；sum不伪称墙钟、旧trace／duration不改；end／close／safety分列 |
| QCF-05 | SC-05 | verified instance／project／principal 与问询快照；confirmed／candidate／unassigned 不混；缺项目为 unknown；invocationKind与usageClass分轴；并发／续档不制造用户完成分母 |
| QCF-06 | SC-06 | typed内部model final-snapshot writer：工厂签发qcfm1 key／anchor／ctx绑定，可信作用域、六类nullable token与schema；同revision重放／冲突、stale／replace；父事务重验与首次规范化关联冻结、expired／expired_parent不复活；无生产producer仍必验且纯MCP无源继续成交 |
| QCF-07 | SC-07 | 仅count／sum／min／max＋valid／missing；Lucy窗仅access_log.ts、model窗仅finished_at；派生cohortRef与可信关联分类不混。确定性前100组、group_limit明确partial无分页；2／1025×MAX_SAFE溢出整读unavailable／numeric_overflow、数值全null；2秒超时unavailable，无完成问答／费用／p95输出 |
| QCF-08 | SC-08 | nullable additive迁移，旧行不猜回填；cost随父，所有model按工厂captureAnchorMs365天到期、confirmed另随父问询清理，operation仅安全引用；364／365／366天、≤1000批、并发／续跑不误删、不让已删父confirmed重生 |
| QCF-09 | SC-09 | 正常纯 MCP、缺 producer／上下文与成本元数据异常不新增业务 gate；cost≤8192B／16 attempt、model行≤4096B／批≤32；采集不新增网络／await；lean 同形300调用新增同步均值 ≤ max(1 ms, 基线5%) |
| QCF-10 | SC-10 | 继承原权限；伪造上下文／跨身份／跨项目／未许可 producer 负控；无新 HTTP／MCP／UI；凭据、原文、参数值、结果数据不进入新增成本事实或证据 |
| QCF-11 | SC-11 | 稳定Agent与人／凭据分离；consumer各身份带来源，app／purpose仅可信runtime／governed mapping，未知不猜；凭据轮换、改名、配置热更不改历史归属 |
| QCF-12 | SC-12 | typed资产kind／完整namespace／稳定key／action／stage／version／provenance；实际解析点与inferred／requested分开，hash不当内容版本；1call×3assets不放大成本；≤16refs与8192B共享预算按固定优先级裁剪且partial，目录库存不当全部消费 |
| QCF-13 | SC-13 | 同次decision冻结、运行／build／config真实来源，bootId不代替版本；结果轴复用既有事实；受限固定分组与365天覆盖边界，旧unknown不改0，不造任务完成／采用率或费用 |

## 执行、证据与判定

1. 本次仅设计。实现交付后先执行 R0，再以 01→02→03→05→09 的少量核心动作做 Day-0；Day-0 成立后执行其余完整必做臂，不以 Day-0 代替完整套件。
2. `QCF-v043`精确包含QCF-R0、QCF-01–13。QCF-06内部typed fixture、缺源与越权负控，QCF-11–13的身份／资产／版本metadata正反金样均必做；缺真实宿主／生产模型producer不构成前置阻塞，也不能据此跳过内部合同。
3. 所有必做子项均 PASS 才可给本槽 PASS。任一 FAIL／BLOCKED／SKIPPED／NOT RUN、集合缺失、原始证据缺失或不可比基线，整套不得 PASS／PASS WITH GAP。部分执行只报子集，不覆盖本槽。
4. `npm run test:root-contracts` 是已有根测试入口；实现应先登记本条确定性回归及其实际环境。根测试／静态检查不能代替本套件真实 Docker 进程与纯 MCP 证据。待交付 strict 执行合同见 fixtures，未交付不得假称可运行。
5. 正式证据只保存元数据、操作标识、时序、边界／缺失原因、集合与摘要；oracle 独立于被测采集／聚合函数，不保存用户原文、参数值、结果数据或秘密。检查原始业务返回仅在内存比较，不归档其值。
6. 每次跑次绑定同一 resolved manifest、候选与 oracle 摘要，记录按 case 的结果；环境通过 `docker compose -p <项目> -f deploy/compose/<文件>.yml` 管理，会话结束 `down` 保留卷，不默认 `down -v`。

## 跑次

- [2026-12-16-qcf-v043-s5](runs/2026-12-16-qcf-v043-s5.md)：隔离 Docker lean，总判定 **PASS**（14/14 PASS，strict 退出码 `0`）。
- [2026-12-16-cursor-qcf-v043](runs/2026-12-16-cursor-qcf-v043.md)：隔离 Docker lean 首轮，总判定 **BLOCKED**（历史留档）。
