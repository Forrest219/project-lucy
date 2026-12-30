# REQ-0363 语义装载与恢复独立终审

| 项目 | 记录 |
|---|---|
| 范围 | [需求](../backlog/entries/REQ-0363-semantic-source-recovery.md) · [Spec](../specs/lucy-20261229-semantic-source-recovery-spec.md) · [Plan](../plans/lucy-20261229-semantic-source-recovery-plan.md) · [用例](../qa/uat/suites/req0363-semantic-source-recovery/cases.md) |
| 基线 | 2026-12-29 · S1 提交 294edd506，主干 6ea011815，v0.45.1，LUCY-057 |
| 方法 | 文档作者做隔离实验及修订。独立终审用 Codex CLI 新会话，只读、无记忆、无子代理，分别核对初稿和修订稿。本文是可复核的脱敏摘录，不收录会话日志。 |
| 授权 | 委托人要求独立终审并修订至阻断项闭合。本次只涉及设计及验证依据，无开发、正式运行验收、出包、合并或部署授权。 |
| 裁定 | 初审 BLOCKED（4 项），修订后独立复核 READY（剩余 0 项）。S2 终稿已确权，设计冻结，待开发授权。 |

## 初审与处理

| 阻断 | 反例 | 修订与反证条件 |
|---|---|---|
| B1 删除证据 | 调用失败折叠成 null，空期望能接受旧项 | D1、SC-06/07 按最终对象和同代完整输入取证。缺失与异常无法区分、移除项可编译或旧文件仍在均不得确认。 |
| B2 逐源权威 | 批次失败先于限源判断，明细被拒。旧缓存可能复用 | D2、SC-04/05/09/10 明确共同证明、签发、依赖、失效与三入口。全局被误放、重载后旧证明命中或撤权后仍送达均推翻方案。 |
| B3 升级恢复 | 工作目录可能已镜像草稿，非失败记录不能重试 | D3、SC-08/10 从已提交字节隔离物化，前后核对真实执行输入。只要草稿能读或编译、缺记录只能强清、旧尝试能清新门禁即失败。 |
| B4 交互 Q4 | 仅装载失败时错误详情入口消失 | D4、SC-11 不依赖索引失败、差异或校验错误。无差异且问数待验的独立样本必须能查看原因。初审其他五问通过。 |

## 取证 A　执行层缺失、残留与失败的对照

[Dockerfile](../../Dockerfile) 固定 @kaelio/ktx 0.16.0。使用本机同版本 npm 分发包及随包 kaelio_ktx 0.16.0 wheel（SHA-256 与随包清单一致，60c7240b…eea7a9d），未修改上游。以隔离的内存 fileStore 替代存储，调用原包 registerKtxContextTools 注册的 sl_read_source 回调、createLocalProjectMcpContextPorts 和 createPythonSemanticLayerComputePort。测试经过真实解析、合并及 Python semantic-query 编译，不执行数据库 SQL，不代表镜像进程或用户 UAT。

重建方法为准备 mysql 方言 probe 连接，dw.fact 的逻辑键 s，数字列 id，业务文件 name=s、grain=[id]、tally=count(*)。另设 dw.other 的同形健康源。每次只改下列文件条件，重复读 s 与编译 s.tally、other.tally。

| 输入 | 实际读回 | 实际编译 |
|---|---|---|
| 主定义、业务文件均在（模拟旧文件残留） | 成功，YAML 有 tally | 两个指标均产生 COUNT SQL |
| 仅移除 s 业务文件 | s 仍在，主表映射保留，度量空 | s.tally 未定义，other.tally 可编译 |
| 仅移除 s 主定义，业务文件孤立 | 工具错误 Semantic-layer source "s" was not found. | s.tally 未定义，other.tally 可编译 |
| s 的两处文件均移除 | 与上一行完全相同 | 与上一行完全相同 |
| 有主定义但业务粒度为空 | 工具错误，合并失败 | 同连接 other.tally 编译也失败，必须按连接保护 |
| 业务文件为损坏的 YAML | 工具成功，返回损坏原文 | s.tally 未定义，不可当正常退役 |
| 文件名改为 a，文件内仍为 s | 仍读到 s 的 tally | 另以计算入口捕捉到 s 的 tally，文件名不足以证明身份 |

KTX 0.16.0 的 dist/context/sl/local-sl.js 先按文件内 name 合并，缺基表时跳过，损坏时可返回原文。local-query.js 编译前再次加载同连接定义，可能丢弃无法解析的关联。mcp/context-tools.js 使用文本工具错误表达缺失；[Lucy 适配层](../../webui/server/admin/mcp-runtime-reload.ts)有多种错误出口，[结算](../../webui/server/semantic-execution-settle.ts)目前归为 null。故缺失字符串、任意报错、加载连接数和[单向包含](../../webui/server/semantic-execution-defs.ts)均不独立证明删除。

## 取证 B　共同前提、三入口与撤权

1. 复用 [publish-authority.test.ts](../../webui/server/__tests__/publish-authority.test.ts) 的真实消费快照、提交和受控发布回执，在隔离根写入 v1 旧门禁，只包含 other。按全局、orders、other 顺序调用 [readPublishAuthority](../../webui/server/publish-authority.ts)。批次 confirmed 时分别为 execution_gate_armed、proven、execution_gate_armed。只改批次为 failed，三者全为 execution_view_unconfirmed。再关闭准入，三者全为 serving_view_not_open。旧 v1 两字段记录可解析，未知 v2 被拒。
2. 复用 [SQLite 代理夹具](../../webui/server/__tests__/sqlite-detail-grain-publish.test.ts)，真实 Lucy HTTP 代理、同一 orders 与 people 两表、受控上游，只有 people 被拦。按 orders 汇总、纯明细、读定义、people 明细顺序，确认批次的转发次数为 1/1/1/0，改 failed 得 1/0/1/0，明细返回 execution_unconfirmed。去掉 orders 授予后为 0/0/0/0。仅能证明现有分支及可接入位置，不能据此推定未来部分失败已通过。拒绝文案还须核对不可枚举。
3. 首次受控上游只回对象行，明细已转发但结果装配失败。按协议补 headers、二维 rows、totalRows、读源 YAML 后，正控两条查询返回可核对响应，读源返回定义。原无度量请求直接交给 KTX 会缺 measures，Lucy 明细实际加了行键和技术计数。故保留原用户无度量输入，在代理后核对计划，不能手改用户问题代替成交。
4. 对 D2 的十个二值条件做离线逻辑枚举，1024 组中只有全部正向且没有任一否决条件的 1 组允许。将局部故障分别放在第 1、6、11 位，其余独立且已验证时均允许 10 个。仅为判定模型一致性检查。结合 [detail-grain](../../webui/server/proxy/detail-grain.ts) 规划及交付前复核、[ACL](../../webui/server/proxy/acl.ts) 入口，确认可以复用现有检查点。新证明未实现，不能用模型替代用户验收。

## 取证 C　旧记录与未发布草稿

用 [消费快照](../../webui/server/publish-workbench-state.ts) 实际提交 orders、order_id 粒度、total=sum(amount)。随后只把工作区 total 改成 draft。从原证明按 readVerifiedCoveredBytes 读取的内容仍等于已提交原文。把两份内容分别交给同一 KTX 读源和编译入口，输入工作区时只读到 draft 且仅 draft 产生 SUM SQL；输入已提交字节时只读到 total 且仅 total 产生 SUM SQL。两组按 order_id 和技术计数都能编译。证明独立物化有可用来源，单凭重载或健康明细不能排除草稿。

[Manifest 镜像](../../webui/server/catalog-assets.ts)会在提交前写兄弟目录，[启动脚本](../../scripts/runtime/docker-entrypoint.sh)从项目目录启动执行层。已验证字节实验不等于实际多进程切换、升级或回退演练。真实候选须验证根目录、并发隔离、重启恢复和该版本的实际补丁，任何一项不符均停止放行。

## 实验与验收边界

改前代码的 publish-authority、semantic-execution-stale-store、semantic-execution-stale-acl、req0282-read-source-resolution 四套共 54 例通过。sqlite-detail-grain-publish 与 authorization-guard-cutoff 初跑因隔离工作树缺 better-sqlite3 原生绑定，6 例失败、9 例通过，在该隔离工作树离线重建依赖后原两套 15 例通过。该结果仅用于核实既有合同与撤权截止机制。无运行代码改动，未做浏览器、Docker 场景、专项性能或版本升级验收。

## 2026-12-29 修订后独立复核

复核基线为 75c245e24（已同步主干 86af9177b）上的修订稿。第二个只读会话对照初审意见、修订条款、配对 Plan、夹具和用例重新判定。以下结论适用于本次冻结的 v1.0 设计。

| 项目 | 复核结论 | 后续验收的关键反例 |
|---|---|---|
| B1 | 闭合。明确缺失、退役意图、完整执行输入与最终定义须相互印证。 | 孤儿与真实删除返回相同文本，损坏文件返回成功，空目标仍有旧指标。 |
| B2 | 闭合。沿用共同前提，仅在约定范围内调整发布权威第 8 步，局部成功不能升级为全局确认。 | 依赖不完整、跨代命中缓存、三入口分歧或交付前撤权后仍返回数据。 |
| B3 | 闭合。隔离物化已提交内容，兼容旧门禁和非失败批次。历史缺失时可恢复备份或经授权重发。 | 草稿混入、旧尝试覆盖新状态、崩溃后失守或降级时误放。 |
| B4 | 闭合。索引成功且无差异时，问数失败或待验也能查看原因，详情只读并受权限约束。 | 无入口、展示越权细节或查看动作触发重试。 |

独立复核结论为 READY，剩余设计阻断 0 项。交互六问均通过，四类画像与治理方受限时的补偿路径已覆盖。本次只确认设计及其证据边界。正式 UAT 仍为 NOT RUN。

获得开发授权后，先在真实候选上验证执行根隔离、多进程切换、重启恢复、撤权截止及重载预算。若不能证明读源与编译使用同一代输入，须保持保护并退回复审。不得据本记录认定现场已恢复或版本可发布。
