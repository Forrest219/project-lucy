# 宿主隔离与轨迹核对

仅用于授权的独立问答验收。作者套件本身不联网，不修改宿主，也不能枚举或隔离实际进程。由验收人员或可信适配器提供独立计划、完整配置和两侧记录。不能确认生效配置时，停止在发题之前。不要把“请只使用某连接”、界面显示在线或回答正确当作隔离证明。

## 发题前

1. 冻结 `plan`。写明宿主与版本、实例标记、身份别名、快照（含策略和语义版本）、本次唯一运行号、预期端点和所有配置层。独立列出唯一允许的连接、模式、该身份完整可见来源，以及已获准的稳定汇总探针及其期望。控制值只给验收器，不进入题面。相同汇总不能区分角色时另选探针。多身份再做[分权回读](recovery.md)，包括预期拒绝。
2. 单独建临时用户配置和空工作目录。使用宿主支持的登录渠道，勿复制凭据、改权限、停用用户原连接或退回混用环境。检查全局、项目、命令行、环境及自动加载来源，禁止继承其他服务器。每个实际层提供一个无凭据的 mcpServers JSON。确认不存在的层才可记为空映射。未知、合并不明或需要从含密文件猜测时停止。只接受一个明确的 HTTP MCP 映射，远程须 HTTPS，HTTP 仅限 IPv4 本机回环，路径以 /mcp 结束。不得在 URL 写密钥。
3. 先运行配置检查，保存返回的 binding 与原计划。使用只读目标，禁用重定向和自动回退。核实实例、路由和角色绑定，直接对同一端点复核完整目录与控制聚合，要求成功且未截断。再用实际宿主新会话只调用一次 data_catalog_list。核实有效连接清单、初始化、工具清单、宿主实际调用和目标端收到的调用。用宿主返回的完整目录填 catalog，用独立探针返回值填 control。未确认目标端命中、截断、身份不明或探针失败时停止。不得用计划填充观测。
4. 复核 probe 通过才发题。前后沿用同一隔离配置、身份、路由和快照，每题新会话。配置、授权、语义、端点或实例变化时重做预检，不跨任务沿用摘要。Kimi CLI 核实用户目录、工作目录、技能目录和实际选择的 MCP 前缀；mcode 核实独立 profile 的登录和配置；Comate 核实任务实际启用的全部连接，临时任务关闭记忆不能证明连接隔离。

## 发题后

同时保留脱敏的宿主工具事件和目标端收件记录。按独立通道、运行号和调用时间核对每次请求与返回，再归一化到样例格式。active 是宿主实际启用清单，otherTools 记录意外工具或其他连接选择；仅列举被允许的工具名不计 MCP 调用。received 的 connection 来自实际参数，无连接参数时写 null。scopeOK 只在逐项核对来源、筛选、角色与返回范围通过时填 true。拒绝、错误和重试也要记录；不得用最终答案推断过程。无法确认就阻断。运行结束关闭临时通道，移除临时配置，复核原环境。

native 保留每个 MCP 调用的 id，results 按实际工具返回逐条记录对应 id。两端分别用完整参数字典计算 argsHash，采用 Python 的 `hashlib.sha256(json.dumps(args, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()`，仅限本地核对。脚本按工具名、参数摘要和次数比对两端，允许并发乱序。同一调用号仅当事件完全相同且只有一次结果和一次收件时才合并。不同调用号的重试全部计数。只适用于需要真实聚合的题。每题计所有 tools/call，预检与协议握手分列。超过 15 次阻断；有工具错误需复核。单独对照独立真值、适用范围及附加断言。通过只说明所给材料一致，不能证明采集完整、配置未被伪造、宿主自动读到规程或答案正确。摘要仅供比较，不提供身份认证或防重放保证。

### Kimi CLI 原生记录

将计划中的 host 写成 Kimi 开头并附版本。使用单次新会话的 `--output-format stream-json` 输出，预检和业务会话分别保存在受限目录，不上传。CLI 检查 probe 时加 `--kimi-probe pre.jsonl`，检查 audit 时还须加 `--kimi-audit qa.jsonl`。可省略 JSON 中的 native 和 results，检查器从原始流生成这两项，另核对 select_tools 和末轮答复。若已填写则要求两者一致。仍须独立提供启用清单、端点和服务端记录。仅验证过 Kimi CLI 2.10.2 的这类记录，格式不符时停止。

## 本地自测

从解压目录执行，使用新的空目录保存示例。真实验收按上文分步录入，先配置、再预检、最后复核。任一步非零退出都不得自动放行。报告不回显文件内容。

```bash
R=lucy-semantic-reviewer
python3 - "$R/references/host-example.json" <<'PY'
from pathlib import Path
import sys, json
for name, data in json.loads(Path(sys.argv[1]).read_bytes()).items():
    with open(name+'.json', 'x') as output:
        json.dump(data, output)
PY
guard_host_trial() {
  python3 "$R/scripts/host_guard.py" plan.json --layer home home.json --layer project project.json "$@"
}
guard_host_trial && guard_host_trial --probe probe.json && guard_host_trial --probe probe.json --audit audit.json
```

合成材料应依次返回 PROFILE_MATCH、PROBE_MATCH、TRACE_MATCH。把 project.json 改为 home.json 的副本后，应返回 BLOCK。REVIEW 表示需复核。真实证据留在获准环境，不把宿主日志、身份配置和内部探针附进业务规程或客户安装包。
