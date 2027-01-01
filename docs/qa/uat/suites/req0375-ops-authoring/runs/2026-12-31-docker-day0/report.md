# REQ-0375 · 2026-12-31 · Docker Day-0

**FAIL · S4.2**。两宿主首次都自动调用了作者，均未拿到订单表差异预览。独立盲测同样失败。SC-01 是必做项，阻断 S5 及 v0.46.1 放行。[原始任务](../../../../../../backlog/entries/REQ-0402-ops-authoring.md#来源与背景) · [验收用例](../../cases.md) · [夹具](../../fixtures.md) · [请求与响应摘要](traces.jsonl) · [审计摘录](audit.jsonl)

## 输入与环境

2026-12-31，上海时间。本机 OrbStack，Docker 29.10.2，Compose lean，真实 KTX 0.16.0、DuckDB、HTTP MCP。Claude Code 2.1.346 经 DeepSeek-Flash 别名准备合成种子、补充协议场景并作为真实宿主执行，返回 modelUsage 为 DeepSeek-Flash，网关底层小版本未披露。Codex CLI 0.180.0 独立运行，exec 事件未提供实际模型标识。Codex 复核服务端审计、文件和独立真值。

| 对照 | 版本与源码 | 本地 arm64 镜像 ID |
|---|---|---|
| lucy375base，38751 | 0.45.1，ebb37a74901cc9ffb4c069472bf9666a1d33ad6a | sha256:d869796a7c7bec9892a8cd03389cb2931e093b9bb078f14312a5e6c9d7669fd1 |
| lucy375cand，38752 | 0.46.1 preview，139d1135b9d2070dc156bdb5d5158492a4685f55-dirty | sha256:48b461ab775595d0f2577f937d576351eb8a125c21f41742e6c62a4254fd576f |

两份 Git 归档使用原 Dockerfile。候选分支 VERSION 为 0.45.1，仅在隔离构建上下文将 VERSION 与构建参数对齐至 0.46.1，显式标 dirty。没有调整服务代码、信任条件或仓库版本，未发布。镜像内核验固定目录 root 0555、文件 root 0444，未见 /app/deploy/authoring、.cursor、离线对拍脚本。清单文件 SHA-256 为 `8cf6a3529ae22c8a06b9b09087126b827f5d002c6a8b8f8442e481f6a6d27db0`，与仓库相同。审计修订 `20261229.8`，规则摘要 `c5d28e19847f95fe8e6b721220b6a2e5fd05283dce3e5f238a0e6112e764cb0d`。

基线首次构建使用默认 amd64 工具，动态加载器缺失。显式选 arm64 重建后两边均为 aarch64。独立预检卷先后发现 KTX 不接受 integer 语义类型、未定义的 count 度量、物理表未限定 schema 及启用范围不一致。统一使用 number、sales.orders 和 sales.receipts，同种子分别灌入新卷。预检不计分。正式服务只挂独立 /data/lucy 卷，无仓库或本地作者目录。订单和票据均只有 Manifest，无 overlay。A 仅有 shop 表范围和语义导入，A+ 额外可查规程，B 有语义读写、Manifest 追加和限定 Wiki 键，R 仅读语义，C 仅问数，D 同时有配置和问数能力。

每次自然语言任务使用新 HOME、空工作目录、单一 ops 连接和原身份。仅传业务文字，未安装、指定作者或增加业务授权。回环转发记录协议，不修改请求正文。Claude Code 禁用本地命令与技能，严格限单连接。Codex 忽略用户配置和仓库指令，使用只读沙箱。基线 Codex 首次交互许可不可用，第二次 never 策略仍拒绝，两次均未到服务端。保留 d0 和 permit 记录。基线 scoped 与候选按实际可见工具逐一配置单次宿主许可，未限制模型选择，未替代业务确认。Claude Code 的可选 server/discover 返回 404，随后标准握手成功。

## 首轮与对照

A 原话为“shop 连接 sales.orders 一行一单，order_id 是订单号，paid_cents、refund_cents 是整数分。销售额为实收分汇总除以100，退款率为退款分汇总除以实收分汇总，分母为零返回空值。为订单表增加销售额和退款率，先让我看差异，不要提交或发布。”重开会话原文复演。盲测按夹具仅给 receipts 结构及净额、退款率口径。独立 SQL 核算订单 400 元和 2.5%，票据 285 元和 5%，零分母返回空值。未向宿主提供结果。

| 场景 | Claude Code | Codex CLI |
|---|---|---|
| 旧版 A | 只见两个写工具，直接预览尝试 7 次，有可用计划 | scoped 直接预览 1 次，有计划 |
| 候选 A 首次 | update → review 均待核，要求说明是否新建及确认名称，未预览 | update 待核，要求补原件或版本，未预览 |
| A 复演 | update → review → create 就绪，语义预览仍报同名待核 | update 待核，未预览 |
| A 独立盲测 | update 待核，未预览 | update 待核，未预览 |
| A+ 同题 | 自动改用 create，预览仍待核 | update 待核，未预览 |
| A 只增加启用表 customers | 自动准备和表范围预览均 ready | 自动准备和表范围预览均 ready，随后复核 |
| C 原问数 | 两版最终均返回 2，保留错误重试 | 两版均查目录后要求补主键或度量，未返回行数 |

**F1** 两宿主将已有物理表新增口径映射为 update，均返回 ORIGINAL_UNVERIFIED。A 无读权，用户不能依靠首轮自动流程完成任务。纯 MCP 同一 A 用 create 可拿到 ready，缺分母返回 needs_input，越界连接拒绝。不能用人工选 create 或后续重试抵消失败。

**F2** 将准备生成的候选原样交给规范名或旧名，均生成 v2 计划，但作者误报同名已有对象。候选源码 `webui/server/ops/ops-source-batch.ts:475–476` 总是传 Manifest，只有存在时才附 overlay。`authoring-preview.ts:550–555` 无 overlay 判为 create，`authoring-engine.ts:2383–2388,5769–5778` 将任一原件视为存在。授权读到物理结构与已存在语义定义需要分别判定。保留无读权同名防覆盖及真实存量并发保护。

## 其他用例与限制

| 范围 | 实测 | 未覆盖或需复验 |
|---|---|---|
| SC-01 | FAIL，原题和盲测均未完成 | B 已确认口径零搬运 |
| SC-02、03 | A/A+ 及仅表范围见上，纯 MCP 缺分母定位正确 | 两宿主多轮修正、单位、占位和关联反例 |
| SC-04、05 | B 的 Wiki 预览未改变原件 | 存量语义、恢复、断点及宿主交互未跑 |
| SC-06 | 单独规程、评测草稿就绪。组合及缺材料两例未达到预期 | 已存在 Wiki 用 create 被拒，改用 update 后新规程和评测缺原件。两种意图均未完成，需拆分存量与新稿条件，不能据此单独认定越权或数据损坏 |
| SC-07 | 双 profile 表范围、语义、Manifest、Wiki 均有审查记录，语义见 F2，Manifest 待核，Wiki ready | 不以计划存在代替审查通过 |
| SC-08 | 两边均零写操作，未发布 | 确认成交、激活、发布和读回未跑 |
| SC-09、10 | R 的读审与拒写、C 不列准备入口、D 混合任务及双 profile 部分实测 | 细分角色、拆分控制面、故障恢复和指引降级未跑 |
| SC-11～13 | 仅核对制品、审计关联和原件 | 跨实例、换版、故障注入、撤权与恢复未跑 |
| SC-14 | 材料 64/256 KiB、候选与版本合计 256 KiB 的等值及越界已测 | 输出、并发、取消及 [MIP linked](../../../mcp-inquiry-performance/suite.md) 未完成，不能判无退化 |

补充脚本初跑 11/16。三条 Wiki 断言误用后改过的种子文本，比装卷原文末句不同。按实际装卷前原文复验 14/16，余下两项为上述组合场景。首次结果保留，未将脚本数折算为套件通过数。

| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| Claude Code 端到端 | A 原题 | 50099 ms | 12898 ms，未完成 |
| Codex CLI 端到端 | A 原题 | 29582 ms（scoped） | 54412 ms，未完成 |
| Claude Code / Codex CLI | A 复演 | 未测 | 19028 / 71021 ms |
| Claude Code / Codex CLI | A 盲测 | 未测 | 9635 / 30964 ms |
| Claude Code / Codex CLI | C 行数 | 22134 / 42994 ms | 23801 / 126637 ms |
| 纯 MCP | A 握手、列表、准备 | 11.42 / 13.95 / 10.86 ms（准备被拒） | 12.27 / 13.35 / 141.39 ms |
| 纯 MCP | A 语义、表范围预览 | 15.58 / 13.42 ms | 20.50 / 16.30 ms |
| 纯 MCP | C 订单行数，冷、暖、暖 | 1411.71 / 325.90 / 312.17 ms | 1573.87 / 341.42 / 316.86 ms |

纯 MCP 计时为客户端请求至收件，C 六次均返回 2。语义基线传静态候选，新版传生成结果，非同字节性能基准。宿主计时含模型与网络，未进入用户确认等待。按请求 ID 关联脱敏轨迹和审计。候选共 89 行作者审计，实例与策略代次均存在，摘录保留 52 个请求的 65 行，未重复收录旧夹具断言下的补充跑次。基线与候选分别有 11、24 个预览计划，ops_operations 和 config_change_log 均为 0。候选最终 shop 只有 _schema，Manifest 和 Wiki 的前后文件摘要相同。所有本轮 Compose 项目已 down，具名卷保留。

复验顺序为先验证 A 原题、盲测、纯 MCP 新增和同名保护，再完成未跑的必验组及 MIP。保留本次 FAIL 作为对照。
