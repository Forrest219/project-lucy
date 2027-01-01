# 在独立目录试用作者工具

解压到新目录，保留六个 lucy-* 同级目录。不要解压到实例的业务内容目录。先用 Python 3.9+ 和 PyYAML 核对离线环境。若有 SHA256SUMS，在解压根目录核验。将 K 设为六个目录的共同父目录。以下例子适用于 macOS。

```bash
python3 -c "import sys,yaml; print(sys.version, yaml.__version__)"
shasum -a 256 -c SHA256SUMS
K="$PWD"
R="$K/lucy-semantic-reviewer"
D="$R/assets/demo"
python3 "$R/scripts/review.py" "$D/semantic" --mode upload --rules "$D/rules.yml" \
  --skill "$D/discount.skill.md" --wiki "$D/guide.md" --eval "$D/cases.yaml"
```

预期退出 0，businessConfirmed 和 runtimeVerified 均为 false。客户离线环境缺少依赖时按其批准的软件源提供 PyYAML，不能跳过检查。直接用本地路径指定编排入口，宿主自动发现需另验。

已有同名资产先看[存量维护](../../lucy-semantic-reviewer/references/maintenance.md)，下列清单适用于新建。

1. 在安装目录外另建工作目录。先存物理材料、独立字段与目录规则。明确 connection、schema、表和物理列，冻结用途和口径。记下不能核实的项。不要使用演示规则作为真实标准。
2. 参照 [目录约定](package-layout.md) 生成独立候选。将仅包含语义 YAML 的目录或副本设为 S。复核输入表、列和生成文件一一对应，查重、缺列、类型和单位。不要把 Eval 或规则 YAML 混入 S。
3. 按下面示例设置各文件路径，按需删除不适用的可选参数。目录规则另传 --catalog-rules。若有独立约定的正文规则，加 --body-rules 检查对应 Wiki 和规程，见[审查说明](../../lucy-semantic-reviewer/SKILL.md)。报告 bodyRulesChecked 为空即正文未检查。需要验证物理依据时另按分区明细合同传入物理清单。
4. 在另存副本做一次负控，例如把草稿改为发布态，确认审查失败。保留原文不变，修正问题后复验。审查通过仍需治理方审核和原身份实测。清理时只移走临时安装和测试副本。

```bash
python3 "$K/lucy-semantic-author/scripts/lint-semantic-yaml.py" "$S" --mode upload
python3 "$R/scripts/review.py" "$S" --mode upload --rules "$RULES" \
  --skill "$SKILL" --wiki "$WIKI" --eval "$EVAL"
```

两项命令同时检查上下文容量（`estTokens = ceil(UTF-8 字节 / 3)`，与 WebUI 导入建议值 `4,000`、宿主截断风险线 `16,000` 同源）：命中 `CAPACITY_ADVISE` 时优先拆分后再打包，命中 `CAPACITY_CLIFF_RISK` 时在交付说明中标明风险并优先拆分。
