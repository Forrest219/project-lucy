# 备份、恢复和分权验收

适用于单连接已有清单和薄覆盖文件的说明维护。需用目标实例授权的管理端和测试身份。工具只读本机材料并建立新备份，不登录、不保存到实例、不分配权限。普通问数直接使用原 MCP。无授权、导出不全、账号无法复测、无可行恢复路径时，仅做离线审查。

## 首次修改前

1. 记录实例标识、版本、连接、计划内的表、变更原因、批准人及时间窗。核对待处理清单为空，无其他人同时编辑。先核实历史版本，首次保存可能只留下新版本。另存连接原件，即使有历史也要保留。
2. 在已登录的管理端按连接导出。如使用 Lucy 0.45.0 的接口，在 /api/semantic-assets/export 选 scope.connectionId，关闭 includeWiki、includeSkills、includeEvals 和 includeSanitizedKtxYaml。下载导出 ZIP。只提取该连接 config/ 下的原始 semantic-layer 目录到空目录 base。核对表数、文件清单和命名空间。拒绝路径越界、重复路径和链接。保留 ZIP，不用合并表详情重建 YAML。
3. 按[存量维护](maintenance.md)建立 base/access.json。另加 instance，为固定实例标识、环境和版本的 SHA-256 小写十六进制摘要。roles、skills、wiki 必填。可加 git 存提交号、sources 存各表详情的 SHA-256 摘要映射，不接受其他键。最终必须复原。用同一顺序和序列化方式生成每轮文件。不要记录令牌、登录信息或查询明细。
4. 在独立受控目录工作，限制其他用户访问，备份另存受控存储。以下路径从解压目录执行，材料和日志不可写入原件目录。

```sh
umask 077
R=lucy-semantic-reviewer/scripts
python3 -B "$R/recovery.py" backup base backup > receipt.json
B=$(python3 -c 'import json;print(json.load(open("receipt.json"))["baseline"])')
python3 -B "$R/recovery.py" verify backup base "$B"
```

每步须核对退出码。备份目标必须不存在。将 receipt.json 的 baseline 独立留存，不随备份重算。首次 verify 要求 EXACT。备份不含数据库、账号、规程正文、Wiki 正文、审计与索引，摘要无法替代这些资产的备份。不要把它作为整包上传。

## 正向和反向操作

按维护流程逐单 plan、dryRun、check。只收纳 MATCH 且人工核对完毕的预览。通过实例原生流程保存后，重新导出确认字节符合预览，再开始下一单。每次变更记录 spec、preview 和该单操作前 access.json 的原始 UTF-8 字符串。preview 取响应的 data 对象。以下示例生成按保存顺序排列的 ledger.json，按实际单数调整。

```python
import json
from pathlib import Path
ops = []
for name in ['first', 'second']:
    p = Path(name)
    ops.append(dict(spec=json.loads((p/'edit.json').read_bytes()),
                    preview=json.loads((p/'preview.json').read_bytes()),
                    access=(p/'access.json').read_bytes().decode()))
Path('ledger.json').write_text(json.dumps(dict(operations=ops, restored=[])), encoding='utf-8')
```

优先核对实例原生版本恢复预览。无可用旧版本时，可在相同实例演练逐文件反向恢复。以下命令仅生成或核对请求。current、fresh、final 均按 base 方式重新导出到新目录，不从历史目录复制。

```sh
python3 -B "$R/recovery.py" undo backup current "$B" ledger.json > next.json
python3 -B "$R/recovery.py" undo backup fresh "$B" ledger.json --preview reverse.json
python3 -B "$R/recovery.py" verify backup final "$B"
```

- PREVIEW_REQUIRED 给出一项反向请求。target 为连接、schema、表。PUT 使用 /api/sources/{连接}/{schema}/{表}，POST 使用该路径下的 /import。只把 request 发给目标预览接口，保留 dryRun。反向结构请求只含原表，度量或分段恢复原列表。将该步预览的 data 原样存为 reverse.json。核对当前版本、权限和待处理范围。
- PREVIEW_MATCH 仅核实逻辑内容。查看字节差异和注释，尤其是序列化丢失空行的情况。共享文件在中间步骤仍可能保留前一单。未经授权或无法接受差异时停止，不自动写入。获得恢复授权后由操作者通过实例原生流程执行这一项。保存成功且复读符合该步预览，才在 ledger.json 的 restored 末尾追加该步 reverse.json 对象，保留各步证据。重复 undo 直到没有下一项。保存失败或中断时先查实际文件和版本，不盲目重试或跳步骤。
- 正向生效及恢复均先核对 /api/diff 仅含本批文件。用最新 pendingDigest 提交 /api/semantic-assets/reindex，遇 409 重新取证，禁止强制覆盖。核对索引成功、删除数、待处理为空、新会话查询和权限。首次未初始化有其他待处理项时请管理员另行处理。
- EXACT 仅说明本地材料字节一致。REVIEW 表示逻辑相同但文件字节有差异，请保留差异并交维护人员核实。BLOCKED 时停止并留存原件。若需逐字节还原而原生接口无法做到，转 Ops 用受控备份核对每个目标的当前摘要后恢复，仅恢复本批文件，再建索引并完整复验。不得重置整个项目或改授权。不能将 Ops 代恢复算作客户自助成功。

## 按身份验证实际消费

在变更前、生效后和恢复后三轮分别建新会话。为每一轮独立准备 contract.json，使用已批准的角色与独立聚合真值。以下为单个表检查项。完整可运行样例见同目录 consumption-example.json。

```json
{"deny":false,"measures":["total"],"rows":[[12]],"fullYaml":false,"catalog":"订单","fields":{"table":null,"measure.total":"销售额"},"absentText":{"table":"人工说明"}}
```

- contract 的 instance、phase、roles 分别表示与备份一致的实例摘要、阶段和测试身份别名映射。各身份的 visible 为完整可见表名集合，tables 按表列出核对项。至少一个表同时有可读与拒绝对照。行级过滤另取子集真值。字段路径可用 table、column.列名、measure.度量名、segment.分段名。null 表示应不可见，须同时给出应缺失的具体文本。目录值、结构值和自然语言引用分别判断。
- evidence.json 的 instance 和 phase 与合同一致，roles 下每个身份含独立 run 代号和 calls 数组。不得使用真实会话令牌作代号。按顺序记录一次完整 data_catalog_list，然后按表名升序逐表记录 data_query_run 和 data_schema_get 的 params、http、err、result。保留真实结构或拒绝消息，不自行补结果。只支持单连接单 schema、非分页目录与单行聚合。目录不全、返回格式不符或拒绝原因不明均按待核处理。
- 运行下方命令。MATCH 仅核对提供的记录。人工另查实际身份、工具调用时间、错误是否夹带未授权数据和是否出现跨连接读取。禁止通过放宽权限让规则可见。对于必须被模型消费的口径，优先在该身份可见的度量说明或已授权业务规程上验证。
- 在隔离的客户端配置中先确认只有试用连接可用。若未加载、工具指向其他连接或身份不明，立即停止。使用新会话自然提问，避免提供目标工具顺序和答案。区分汇总与逐项一致、开票与收款、可见子集与全量。单列宿主失败、到达实例的调用、答案及证据。无真实调用不能凭正确数字判通过。

```sh
python3 -B "$R/consumption.py" contract.json evidence.json
```

离线自测时，从套件根将合成样例拆到两个新文件，再执行上面的检查。合成样例只验证输入格式，不能作现场证据。

```python
import json
from pathlib import Path
example = json.loads(Path('lucy-semantic-reviewer/references/consumption-example.json').read_bytes())
for name in ('contract', 'evidence'):
    with open(name+'.json', 'x', encoding='utf-8') as output:
        json.dump(example[name], output)
```
