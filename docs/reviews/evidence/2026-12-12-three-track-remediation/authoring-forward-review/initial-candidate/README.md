# 合成明细作者候选

这是依照当前四个 Lucy 作者 Skill 生成的审阅样例，作者 revision 均为 `20261212.1`，目标候选为 Lucy `0.42.x`，兼容性仍为待验证。原始任务是「用户需要按 dt 预览，并询问如何取全」。没有客户资料、目标实例、真实数据范围、Owner 确认或固定读视图证明。本目录没有被导入、发布或实际取数。

`demo.yaml` 是 Manifest；`detail.yaml` 是包含全部五个物理列的 standalone source；`evals/demo_detail/eval/demo_detail-eval-cases.yaml` 是六题最小候选。Wiki 不适用：这是简单单表明细任务，语义描述已保存必要边界，没有已确认的额外业务口径需要检索；Eval 不强加 Wiki 上下文依赖。

父目录 `physical-evidence.json` 是任务提供的合成物理材料；`fixture-demo-unbound` 仅是独立静态对账用的合成标识，不是已配置的 Lucy connectionId。`fixture-truth.json` 是未部署的独立合成真值设计，不是查询结果，也不证明来源真实日期范围。单独保存这些材料，不能作为业务语义一起上传。

已知 demo.detail 的唯一分区键是 dt，物理类型 DATE；其他四列的类型与可空性来自给定事实；无物理主键，NULL 和完全相同业务记录合法。dt 的可空性未提供，候选不猜测。没有 grain、pk、JOIN、amount 汇总度量、虚构排序键或运维固定视图配置。row_count 仅是保留 NULL 与重复记录的记录数诊断入口，不是明细或取全请求的前置。

## 待确认

- 目标 Lucy 实例、真实 connectionId、Catalog、物理表身份、实际工具及宿主映射、两类身份与实际工具通道。
- 实际 DDL 的列序、分区值格式、dt 可空性和用户本次要求的明确 dt 范围；目前证据只覆盖合成事实。
- Owner 确认的业务粒度、dt 是业务日还是分区日、时间含义、字段单位、amount 可加性、duplicate 的业务含义。
- 取全所需的原来源稳定读视图、范围与配置绑定。无物理唯一键不能用业务字段拼造唯一键；如果实际适用固定 ORC 视图及 frozen_ordinal，须由运维按真实合同证明，作者不能写声明造资格。

## 预览与取全

实际预览须先确认 dt、来源和当前身份工具；保留物理记录多重集，披露实际 rowCap 与截断边界。取全另验当前实际可见工具和原来源资格；按 resumeToken 续取并以 batchId 去重重放，只有真实 complete=true 才能说取完。若当前来源 unsupported，可继续做合法预览，原取全目标仍未完成。

## 后续导入顺序

本样例目前停在审阅阶段。将来取得目标实例、身份及材料后，先准备准确连接与表启用范围，按实际预检流程上传两份语义 YAML、Dry-Run、发布并读回；Wiki 此任务不需要；Eval 按目标工程实际入口落盘。随后核对正式发布、执行代与原问数身份的真实结果。静态通过、导入成功、业务确认、执行生效和原身份可用分别留证。

静态验证与实际运行分列在父目录 `validation-report.md`。未绑定工具映射前不添加猜测的 required_tool，不把 parser 接受或 noop 的 SKIPPED 记为业务 PASS。
