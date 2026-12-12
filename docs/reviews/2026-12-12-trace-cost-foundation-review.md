# Trace 0.43 采集底座增量复核

| 元数据 | 内容 |
|---|---|
| 文档类型 / 日期 | Review / 2026-12-12 |
| 当前结论 | 本地检查与会话内R2独立复核通过，设计增量文档已补齐；Codex CLI终审被自动审批拦截，未执行。新增Spec保持S1，不能记终稿确权、运行实现或UAT通过 |
| 来源 | 委托人明确本期不做看板，只做数据采集、埋点、轻加工与底层支持 |
| 范围 | REQ-0257独立Spec/Plan/测试包、0.43范围与三台登记；[统筹Plan v1.1](../plans/lucy-20261212-trace-development-handoff-plan.md) |
| 原范围 | 原五条[终审](2026-12-12-trace-development-handoff-review.md)与[冻结快照](evidence/2026-12-12-trace-development-handoff/)保留，不自动覆盖本增量 |

## 收敛后的合同

- 必做Lucy可见的调用/尝试、指定边界UTF-8字节、本地耗时、事件时可信归属；复用已有Buffer/编码/响应准备信息，不再次复制全量载荷。
- 可选内部model usage final-snapshot writer、白名单表与revision幂等；来源未接入时保持未知，内部集成夹具不能冒充生产适配。
- 轻加工仅校验、标准化、去重、关联、分桶count/sum/min/max与有效/缺失数；新旧来源和计量边界分开，不造完整问答完成分母。
- 不做看板/UI/导航、排行/告警、费用换算、p95/复杂OLAP、外部宿主接入或模型网关；不改原三主合同的版本/SC和历史证据。

## 已核实的实施边界

实现owner只读核对源码：admitted.body.byteLength、encodeAuditExecutionArgs.originalBytes、PreparedResponseSummary.bytes可复用。执行参数是规范化/掩码后canonical、日志截断前的字节，不称wire输入；准备响应不称已送达。复核进一步确认原trace settle只唤醒Promise而未锁终点，稍后的finish可能包含end之后的工作，不能直接将旧duration宣称精确handler结束耗时。本增量须独立锁首次收尾的单调终点，保持旧trace字段不变。原审计同事务附加列是可缺失遥测，不具安全账本崩溃可重建保证；账本重建duration0不是已测零值。

真实tools/call依据ingress_kind/rpcMethod，不能用较宽的event_type=tool_call替代；protocol/probe/defaultUsage复用既有分类。外层入口、子尝试、真实重试和投影重放分开；model writer不能无条件要求异步access行已落库。新表保留与实际清理分支同时交付。

## 文档与测试出口

REQ-0257有独立SC-01–10；[测试包](../qa/uat/suites/question-cost-capture-foundation/suite.md)精确QCF-R0/01–10，QCF-v043当前NOT RUN。默认Docker lean、纯后端/MCP，无浏览器主张；MIP豁免仅限不主张用户端到端性能，局部采集开销仍按本合同验证。Spec容量增加至6/5，按治理仅软提醒，不省略独立合同以藏匿新增范围。

原Spec画像/术语/权限边界继续引用；新Spec按四画像、核心流程、术语/设计系统豁免、nullable迁移、保留/清理、主路径负控、SC与QA映射独立复核。脚本/接口/基建名称均是待交付，不写成已有或已通过。

## 复核与交接证据

逐文件严格校验、会话内独立复核、三台/范围对齐、术语/IA、补丁应用与隔离完整门禁结果归档到[增量证据目录](evidence/2026-12-12-trace-cost-foundation-handoff/)。本地严格校验与完整文档门禁通过；原包→本增量的check/apply与逐文件摘要验证、独立临时副本完整Spec套件/术语/IA门禁均通过，实际命令/摘要见机器附件。本次不修改运行代码、开0.43分支、构建镜像、启动Docker或执行UAT。

实现owner与QA owner的[内部R2复核](evidence/2026-12-12-trace-cost-foundation-handoff/in-session-review.md)均为PASS。首轮发现的四类阻断已实际修订并对齐独立金样：首次收尾锁、明确窗口/分组上限、数值溢出、固定保留锚点与清理后迟到写。没有以“无生产model来源”省略内部port测试，也没有以文档金样冒充生产适配。

Codex CLI只读终稿评审被自动审批[拒绝](evidence/2026-12-12-trace-cost-foundation-handoff/approval-block.json)，理由是可能将内部Spec/源码发送至外部模型服务，而现有文档授权未明确覆盖该披露目的地。命令在创建进程前被拒，未绕过或间接重试；会话内交叉复核不能冒充该治理终稿出口。新增Spec维持S1，最后需委托人明确授权该CLI披露/终审后再执行；此记录不是运行开发授权。

新交接包是原43文件冻结快照之上的文档增量；其manifest绑定原baseDocumentSetDigest/patch摘要与增量逐文件摘要。先应用原包、再应用本包，所有共享索引只带本批受控条目；不移动其他会话未提交修改，不覆盖原证据。
