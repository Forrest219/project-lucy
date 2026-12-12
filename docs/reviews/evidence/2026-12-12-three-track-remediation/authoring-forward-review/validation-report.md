# 作者实际使用报告

本次只使用当前作者 Skill 起草合成 `demo.detail` 候选，所有写入限于本 inbox 子目录。未联网、启 Docker、连接 Lucy、读客户数据、修改运行配置或修改 Skill／脚本。四个 Skill 的 revision 均为 `20261212.1`；候选 Lucy 为 `0.42.x`；宿主 Darwin arm64、Python 3.9.6、Node v24.18.1。目标实例、服务器工具名与客户端完整工具名均未绑定。

## 实际产物与使用决策

- `package/demo.yaml`：五列 Manifest。
- `package/detail.yaml`：五列完整 standalone source，仅声明规定的 `row_count=count(1)`，将它与明细预览明确分开；不猜测 amount 的单位或可加性。
- `package/evals/demo_detail/eval/demo_detail-eval-cases.yaml`：六题，分别覆盖多重集预览、记录数诊断、取全终态、空集、两身份围栏、拒绝与合法路径。
- `physical-evidence.json`：任务给定合成事实的独立对账材料；`fixture-demo-unbound` 不是真实连接。dt 的 nullable 未提供，所以两份语义均未填写该属性。
- `fixture-truth.json`：未部署的独立合成真值设计，包括 NULL／空串、完全重复、空集和 10002 条同值记录的压缩多重集；不是查询结果或真实范围。
- `package/README.md`：中文审阅说明、待确认项和后续导入顺序。Wiki 本任务不适用，未生成 Wiki、未选择 Role、未写 ACL。

业务粒度未确认，所以 source 不写 grain；无物理主键，所以不写 pk；不将 amount、duplicate 或全列拼进粒度／游标。语义候选不写固定视图运维字段。原请求和取全目标保留；候选没有把 unsupported、零行预览、计数或自述当作取全成功。

## 已实际执行

| 检查 | 实际结果 | 能证明什么 |
|---|---|---|
| 现有 semantic lint 默认 upload 模式 | exit 0，2 个 YAML，静态 PASS | YAML 的当前作者静态规则；仍有缺 grain 与缺物理材料 WARN |
| 同脚本加 `--physical-manifest`、合成 connection id | exit 0，2 个文件均 `compared_to_supplied_evidence`，五列及 dt 分区材料对账；缺 grain WARN 保留 | 只对给定合成材料，不是实时 DDL、唯一性、业务粒度或取全资格证明 |
| 现有 `parseEvalSuite` canonical parser | exit 0，`ok=true`，接受六题 | 导入形状可解析；没有业务执行 |
| 现有 `lucy-eval-runner.mjs --adapter noop` | exit 0，六题全部 `SKIPPED`，零题业务 PASS | runner 可读取此候选；没有工具成功或业务断言证据 |
| 候选中文与合成真值内部检查 | 37 个描述／问题／解释字段含中文，无缺项；压缩多重集计数与列数自洽 | 作者内容自检，不证明任何真实数据库结果 |

原始报告分别为 `semantic-static.json`、`semantic-physical-coverage.json`、`eval-parser.json`、`eval-noop-result.json`。`validation-summary.json` 记录完整命令、环境、四个 Skill／引用／验证脚本及资产 SHA256；最终验证前后输入 SHA 相同，`inputHashesStableDuringValidation=true`。`validate-candidate.py` 只是本 inbox 的可复跑记录器，调用现有脚本／parser，没有修改它们。

静态与物理材料覆盖有上述结果；业务确认、正式发布读回、执行代一致、原问数身份消费、两身份实际工具通道、取全 complete=true 均未验证。合法预览的实际可用性也没有运行证据。

## 使用时遇到的歧义及具体建议

1. `.cursor/skills/lucy-semantic-author/SKILL.md:59` 工作流写「写每个 overlay：name/table/grain/measures/segments」，但本任务没有 Owner 粒度，分区合同又明确不能拼造唯一键。实际处理是省略 grain 并保留 lint 的 `source grain not supplied` WARN，候选仍静态通过。建议在该条旁直接补「粒度未知可省略并列为待确认候选；不得为消除 WARN 拼字段」，使作者无需自行协调两处文字。当前强约束没有诱导我造键。

2. `.cursor/skills/lucy-config-package/SKILL.md:45-49` 清单仍逐行写「连库」「跑 wiki-author」「引用 wiki + measures」，结尾第 3 项又固定写 Wiki 上传；正文前面已允许未选资产标不适用，Eval Skill 也明确 Wiki 可选。实际我跳过连库、Wiki 与权限选择，只基于给定材料生成候选。建议清单项直接标注适用条件，并允许「离线物理材料 → 待绑定候选」路径，以免简单任务被清单扩成整套工程。

3. `.cursor/skills/lucy-eval-author/references/case-template.md:11-21` 示例含 `metadata.runner_schema_version` 和 `safety_contract`。依模板保留后，实际 canonical parser 返回的 suite 不保留 `metadata`、`safety_contract`，见 `eval-parser.json` 与 summary 的 `canonicalParserTopLevelFieldsNotRetained`。因此这些字段不能视作已导入或已执行的安全合同。建议模板明确标注它们是作者注记，并分别指出真正承接这些约束的现有 runner／配置入口；本次没有测试任何危险动作或扩大验证范围。

4. 同模板 `:31-35` 使用 `required_tool: lucy_query`，旁文要求先绑定实际工具。本次没有目标实例，因此有意省略 required_tool、在 notes 明确待验；没有伪造工具名。建议提供一个「无实例」最小模板（不含猜测的 required_tool），让离线作者直接复制也保持诚实。

5. Eval 的取全、围栏、多重集和权限验收要求目前留在中文 explanation／notes。实际 canonical 解析成功和 noop SKIPPED 均不检查这些业务条件；我没有新增未实现的 assertion 类型，也没有把六题描述说成六题已通过。Skill 已正确提醒这一边界；建议模板进一步给出原生支持断言与待人工／外部证据项目的对应表，尤其区分「正确 unsupported」和「原取全完成」。

本次没有观察到必须补金额指标、假取全、擅自选 Role 或接受未知工具别名的必然要求。row_count 的新增确实由当前新上传候选规则要求，但其描述和 Eval 都把它限定为独立聚合诊断，未用于替代用户原始明细任务。
