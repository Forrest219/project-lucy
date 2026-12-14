# 三线续轮优化证据

当前说明：[续轮结果与 Action](../../2026-12-12-h42-optimization-round2.md)；编排：[总 Plan](../../../plans/lucy-20261212-partition-detail-three-track-remediation-plan.md)。本目录证明工具检查和 owned Docker 数据／物理资格，不是统一镜像、正式发布、原47＋20或新套件运行 UAT。Release Gate 仍 FAIL。

| 材料 | 内容与适用范围 |
|---|---|
| [环境总盘](environment-summary.json) | 17目标、15本地结构通过、35,892合成行，13当前合同＋2历史；2未知，没有客户行 |
| [最终逐源结构](local-structures-v6-all.json) | 实际容器、端口、挂载、原默认库、SHOW CREATE／DESCRIBE前后摘要；13 exact type＋2 MySQL8.4 canonical等价。关闭栈后仅是历史取证，不是实时ready |
| [物理manifest](physical-manifest-v3.json) | 已实际对账合同；native RANGE(dt)补正，不将业务grain当主键 |
| [可重新准备的合并输入](merged-current-v3.json)／[重生成核对](regeneration-v3.json) | 当前13＋补证v3；离线prepare的身份／类型／NULL／列序／分区键／原默认库与实际合同一致。旧v2输入及已消费资产字节没有覆盖 |
| [ORC实际账](orc-materialization-v5.json) | 11来源35,850行、文件SHA和完整多重集；该账中的其他六项是当时阶段阻塞，native/text后续分账完成，仍缺两项 |
| [native首次](native-first-pass.json)／[只读重验](native-readonly-reverification.json)／[摘要](native-summary.json) | 3来源各12行，Doris411分区、约束及类型分判；第二次不重插入 |
| [text实际账](text-actual.json)／[资格摘要](text-qualification-summary.json) | 原表和同文件STRING-id诊断表均6行完整多重集、1NULL、1重复。仅本地绑定文件资格，不证明客户文件同构或空串／字面NULL运行覆盖 |
| [text首败](text-first-failure.json)／[挂载顺序证明](text-mount-order-proof.json) | 无序Mounts误判、排序修正与code-only rebind；旧失败不覆盖、数据不重载 |
| [固定视图实际账](fixed-views-actual.json)／[摘要](fixed-views-summary.json)／[配置候选](fixed-view-config-candidate.json) | 4来源8分区、快照／独立导出／reader父目录无写权限、真实产品helper对HDFS校验；35,730行包含在总盘内。未发布，六任务MCP取全未运行 |
| [资产完整性](assets-integrity.json) | 合成资产32文件hash及主键唯一对照；不保存INSERT／数据文件 |
| [HDFS恢复说明](hdfs-recovery-diagnostic.md)／[回执](hdfs-recovery-receipt.json) | 既有VERSION／blocks保留、受控恢复；首次退出255原因未知，不能归因已证实OOM |
| [环境工具输出](environment-tests.txt)／[结构工具校验](structure-tool-validation.json) | 101项全通过＝22工程＋25结构＋11 ORC＋16固定视图＋17native＋10text；不等于原47题验收 |
| [作者最终校验](authoring-final-validation.json)／[输出](authoring-final-tests.txt) | 四作者20261212.2；Node2（含Python15）＋Skill quick_validate4，无运行消费／发布主张 |
| [清理终验](cleanup-verification.json) | 所有已启profile关闭、两个owned项目零容器、5卷保留、VM参数262144、原demo两容器健康／API200；无浏览器验收主张 |
| [归档回执](archive-receipt.json) | 首批19份源材料逐文件精确复制及SHA，后续新增证据另由最终指纹清单覆盖 |
| [最终集成检查](validation.json)／[当前文件指纹](source-fingerprints.json) | 五份Spec／Plan严格检查、全量规范套件、术语／IA、独立临时index的根测试登记及材料完整性；保留37条legacy告警，不升级为运行PASS |
| [Claude Code协助](claude-assistance-receipt.json)／[合成建议](claude-synthetic-test-design.md) | 仅合成SQL测试设计，实际后端MiniMax-M3.1-Flash；私有源码外发自动审批拒绝，没有成功外发或客户资料输入 |

产品续轮90项／全量TypeScript等检查在[SC-07最终回执](../2026-12-12-three-track-remediation/product-sc07-canonical-validation.json)，首轮134项历史不相加。七源管理API及归因修正在[语义证据](../2026-12-12-h42-round2-semantic/README.md)；完整原文件导出0、Owner未确认、候选应用0。

私有原DDL、凭据、原管理响应／YAML和待审片段保存在Git忽略的inbox，不进入本目录。历史native／text review记录的旧collector完整源码字节未归档，重放受限；不得把旧review用于当前已变源码。后续保卷恢复时按最终源码／Compose／输入重新review并获取fresh证据，不能直接复用旧PASS。工具入口见[README](../../../../scripts/uat/hezhou-042/README.md)。

链接检查区分本轮新增与存量：本轮新增失效链接为0；四份共享索引另有8个已存在于HEAD的历史相对引用／临时文件缺失，逐项记录在validation中，未混报为本轮新增或擅自改写历史。
