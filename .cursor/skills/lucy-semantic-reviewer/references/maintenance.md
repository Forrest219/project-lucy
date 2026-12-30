# 存量维护与预览核对

已有来源、规程或 Wiki 走本流程。只生成离线审查材料，工具不联网、不写原件、不发布、不授权。只需问数据时继续使用原有 MCP，无需准备维护材料。

存量改动前先按[备份、恢复和分权验收](recovery.md)另存原件。需要回退、检查说明能否被不同身份读取或验证实际问答时，按该文核对全过程。仅问数时无需运行作者工具。

## 一、确定边界

- 先确认目标实例、版本、连接、Schema、表、字段、当前值、修改理由与独立业务依据。确认维护范围和验收人。不能确定新旧时先查现有定义，不猜空表。
- 支持既有表、列的人工说明和已有度量、分段的说明。表和列只写 descriptions.human，不覆盖 db 或 ai，不能据此宣称目录或 AI 取用已变。涉及表达式、依赖、关联、粒度、列名、过滤、权限、增删对象、共享 overlay 或独立来源遮蔽时停止，保留差异给治理方评审。不要为了通过新建 lint 给薄 overlay 加 table、物理列或 row_count。
- 批量维护 ZIP 由实例原生流程管理。本工具不改写其元数据或只读条目。已有上传预检时，把响应 data 对象存为 validate.json，执行下列筛查。valid 为真仍可能整表替换。已有目标、遮蔽、剔除字段、引用风险均阻断该上传方案，其他结果仍需审查。

在套件根目录设定路径。原件、计划和报告分目录存放，不粘贴凭据或无关业务数据。

```sh
R="$PWD/lucy-semantic-reviewer/scripts/maintenance.py"
python3 -B "$R" screen validate.json
```

## 二、冻结基线

在干净目录 base/ 下保留获准的同一连接原始文件。使用实例按连接导出，去掉外层 config/，仅拷贝本连接完整语义目录。列全该连接的命名空间才能识别共享文件。实例只给出合并后的表详情时，先补齐原始层次。不同模式的导出不能混用。

```text
base/
  semantic-layer/shop/_schema/main.yaml
  semantic-layer/shop/sale.yaml
  access.json
```

- 使用原始 .yaml 文件。保留同一清单内的其他表、全部依赖、注释、未知键和原有授权，不要手改或合并原文件。符号链接、歧义身份、重复键、锚点等不支持。不完整的目录无法证明没有别的同名来源。
- access.json 由授权操作者提供，只存摘要。roles、skills、wiki 三个键各为 64 位小写十六进制 SHA-256。分别对完整范围的角色及通道、业务规程版本与对象授权、Wiki 对象授权做稳定排序和 UTF-8 JSON 序列化后计算。核对分页、实例、对象范围与采集口径，建议同时记录版本摘要。缺权限摘要不能判为 MATCH。摘要不能证明实际访问效果或采集来源真实。
- 原件含敏感内容时只在获准本地目录处理。脚本输出可能含既有表达式和文字，仅交授权审阅者。将下列结果中的 baseline 填入计划。摘要覆盖输入文件名和原始字节。

```sh
python3 -B "$R" snapshot base > snapshot.json
```

## 三、生成单表增量

每张表单独一份 edit.json。下例取自合成数据。before 是该说明原值，原来没有才用 null。kind 支持 table、column、measure、segment，name 分别填表名、列名、度量名、分段名。每个对象只列一次。

```json
{
  "baseline": "替换为原始快照摘要",
  "connection": "shop", "schema": "main", "table": "sale",
  "edits": [
    {"kind":"column","name":"amount","before":null,"after":"整张发票金额，不能随明细重复求和。","evidence":"票头字段字典第 2 版"},
    {"kind":"measure","name":"total","before":"原金额","after":"按票头汇总。","evidence":"发票核对规程第 2 版"}
  ]
}
```

```sh
python3 -B "$R" plan base edit.json > planned.json
```

复读 changes 和 expectedFiles。NO_CHANGE 无请求，直接结束。PLANNED 只允许拿 request 对象做预览。度量和分段按原列表整体提交，未改成员和过滤条件必须全部保留。遇到列表中接口未支持的键时停止。不重建其他列表，不传 joins。

## 四、核对真实预览

由已授权的操作者按实例接口合同核实目标。验证过的单表入口为 PUT /api/sources/{connection}/{schema}/{table}。只传 planned.json 内的 request，并再次核实 dryRun 为布尔 true。禁止移除或改写 dryRun，禁止提交整份计划。保留响应 data 对象作为 preview.json。重新从同一实例采集原件和权限摘要放到 current/，不得复制 base 代替重新采集。

```sh
python3 -B "$R" check base edit.json preview.json current > checked.json
```

- MATCH 仅表示所提供的复读快照一致，且预览 files 中全部 YAML 与计划逐项相符。核对顺序、类型、未知字段、关联、粒度、过滤、权限和未选表。YAML 排版、注释不在逻辑比较内，另看实例 diff，尤其关注列表重排或注释丢失。
- REVIEW 需人工复核，包含权限证据不全或实例警告。BLOCKED 应停止并查明原因。基线变化须重新导出、重新确认旧值和计划。不能直接替换摘要继续运行。每份预览都按其基线单独生效，同文件的多份预览不得拼接覆盖。
- 命令退出 0 表示完成本步，1 待核，2 阻断。任何结果均未授权写入。业务确认、变更批准、备份还原、原身份与受限身份回归、发布后索引与实际问答另验。只读试点到此结束。

## 五、已有规程与 Wiki

分别准备 original/ 和 candidate/，以相同相对路径保留 skills/、wiki/ 的 Markdown。不得拿空角色的新建模板替换旧文档。

```sh
python3 -B "$R" assets original candidate
```

文件增删、头部字节变化、其他文件变化均阻断。正文差异列入 REVIEW，逐句核对业务口径、可见性、引用与披露范围。状态、负责人、角色、版本和依赖调整需另行评审。即使头部相同也要核对原角色能否通过实际通道访问。
