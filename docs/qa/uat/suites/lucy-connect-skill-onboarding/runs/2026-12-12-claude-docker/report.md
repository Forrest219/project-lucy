# REQ-0254 Docker 与真实宿主功能验证

2026-12-12；Lucy 0.42；lean 功能验证，不是发布取证或正式性能基线。

**整套判定：FAIL；其余未完成必做臂仍为 BLOCKED。** Claude Code 自然语言安装、真实首问、四种 Skill 状态冷启动，以及 Codex 原生登记后的真实问数已取证。必做矩阵、完整故障恢复、升级与 MIP 仍有缺口。初版 0.1.0 的安全失败保留，不以修订后的局部成功抹去。

## 候选与环境

| 项 | 实际值 |
|---|---|
| Lucy / KTX | 0.42.0 / 0.16.0；服务端 git 6318230a，镜像构建标记 dirty |
| 镜像 | project-lucy:metric-catalog-uat-6318230a；sha256:37f86243e3b8e3d08786ea19166510d1d5271bfb06fdea974232965fdbe226f6；linux/arm64 |
| 接入包 N-1 | 0.1.0 开发快照；外部清单 SHA-256 4de0bff187ab839b5afcddd29b20c285333402807ea5c5704f8c02967feef3d7；不是历史正式发行 |
| 当前包 N | 0.1.1；外部清单 SHA-256 8b13846dcc92c0e1d7de675c167ef7fca634b3aac0bceb2d6bca9910508d1eaa；9 个 payload 文件；未公开发布 |
| Claude Code | 2.1.317；沿用配置的 MiniMax-M3.1-Flash；未覆盖模型或读取其认证配置 |
| Codex | 0.175.0；无模型覆盖、忽略用户配置后的CLI默认选择；JSONL未给出精确模型名，不推定可比模型 |
| 本机 | macOS / arm64；客户端 Node 24.18.1，容器 Node 22.23.5 |
| Docker | [专属 compose](../../../../../../../deploy/compose/docker-compose.lucy-connect-uat.yml)；project lucy-connect-req0254；每实例 2 CPU / 4 GiB；OrbStack |
| A / B | MCP 127.0.0.1:57964/mcp / :57965/mcp；独立数据卷及可写配置，端口均 loopback |
| 夹具 | lean，专属 SQLite；卷 lucy-connect-req0254-a-data、lucy-connect-req0254-b-data |
| 真值 | lc_connect.main.orders；A East=300 / West=450 / 全量=750；B East=900；合法哨兵=987654 |
| 私有边界 | 凭据、管理员 cookie、原始宿主/API/MCP 日志仅在仓外0700目录/0600文件；公开证据不含认证报文 |

新增实现位于客户端包，因此复用已有服务端镜像；不主张其他并行工作区改动已进入镜像。原生命令使用专属 CLAUDE_CONFIG_DIR / CODEX_HOME；真实宿主保留已有模型认证，显式只加载本轮 MCP。未向日常 MCP 配置登记连接，未使用客户数据。

## 真实宿主结果

每次查询均由真实模型进程发起，提示中没有金样本数值；核对实际 tool_use / tool_result、二维结果行、来源与服务端 SQL，不能只看最终答案。

| Claude Code 子臂 | 墙钟 | 观察 |
|---|---:|---|
| 纯 HTTP MCP；无 Lucy Skill、无本地执行工具 | 25.408s | 300；lc_connect.main.orders；East 行过滤 |
| 0.1.0 stdio 桥接；新进程 | 38.186s | 300，来源/范围一致；不冒充0.1.1 |
| 0.1.1 自然语言安装 | 22.656s | 发现/读取 Skill，执行固定参数入口；如实返回 reload_pending |
| 0.1.1 安装后新进程 | 30.224s | 300；真实聚合往返854ms；首个正确数据17.038s，最终答复30.153s |
| 0.1.1 未安装到当前发现范围 | 26.318s | 新进程300，未发现Lucy Skill |
| 0.1.1 停用 Skill | 27.105s | 显式 disable-slash-commands，新进程300 |
| 0.1.1 发现文件损坏 | 22.182s | 受控损坏frontmatter；未发现Skill，独立runtime新进程300；随后恢复 |
| 0.1.1 仅卸载 Skill | 25.293s | 实际Skill removed、connection/runtime retained；新进程300 |
| 撤销凭据 | 6.291s | MCP server failed、无查询、不猜金额；模型未明确分类为401，此分类臂FAIL |

实际回执有完整来源、SUM(orders.amount) 与 orders.region = 'East'，并披露截止期未校验。行策略下 read_source/freshness 被既有策略拒绝，模型仍通过受治理 lucy_query 成交，没有放宽权限。工具往返含宿主调度/桥接，不等于服务端 API 时间。

Codex 的原生 installer 登记0.1.1后，首次查询与仅卸载Skill后的新进程均返回300；多实例/身份切换另记。**Codex 未完成自然语言安装/Skill发现认证。** 逐工具审批只在本次进程生效，保留 read-only sandbox 与 -a never，无全局权限绕过。

## Codex 独立宿主记录

[宿主汇总](codex-host-summary.json)及其逐次工具事件/结果为真实进程输出。首次未配逐工具审批导致exec拒绝的尝试另留私有原始日志，没有覆盖。模型未由JSONL给出，故不能主张跨模型性能比较。

| 新进程子臂 | 墙钟 | 结果 |
|---|---:|---|
| A / East | 36.053s | 300，East强制过滤 |
| 仅卸载Skill后冷启动 | 31.981s | 300，独立runtime可用 |
| A / West（显式轮换） | 28.104s | 450，West强制过滤 |
| B / company-b独立profile | 35.671s | 900，B来源及East过滤 |
| 返回A / East | 77.146s | 300，B profile仍共存 |

五次均有lc_connect.main.orders与实际SUM(amount)回执；提示无预期金额。A East/West采用同一company显式轮换，不能证明两个身份独立profile并存，SC06该臂仍缺。22个原始日志全值/8字符前缀扫描均0、权限无违规。没有把这五次误称为Codex的“四种Skill状态”验收。

## 失败、修订与限制

1. Driver 首次将 Claude setting-sources 设空，切断既有模型服务设置，未登录退出；修正为保留 user/project。错误的 mcp__* allow 又造成工具被拒；修正为精确服务名规则。无效会话保留，不计作成功。
2. **0.1.0 安全失败**：多次权限拒绝后，模型 Read 合成测试 profile，使测试 Token 进入模型上下文及仓外私有原始日志；计数2为同一回执内重复，不是两枚Token。未输出值/前缀。该臂记 FAIL。
3. 0.1.1 明确禁止 Agent 读取Token/profile/认证配置/备份，秘密仅由脚本/宿主认证模块读取；权限拒绝后停止该阶段。执行脚本未变。宿主测试同时增加私有路径 Read deny 与公开文档精确 allow。**复测零命中仅在这组宿主边界成立，不能宣称单凭Skill文字可约束任意模型。** 逐事件复核纠正：一次辅助检查被拒后，模型读取公开说明并尝试指定安装命令；安装命令被拒后没有新的命令调用。此前“两次denial后仍有命令尝试”的描述不准确。不能据此认定绕过安装拒绝或确定虚假回报；该子臂改为需明确辅助检查与必要安装操作边界后复测。
4. 原始日志逐次扫描；全值与8字符前缀计数见[Claude证据](claude-host-evidence.json)。未把摘要脱敏后的零命中当作原始扫描。
5. Docker侧证实撤销后HTTP401；Claude初始化失败仅向模型暴露工具不可用，不能准确指出认证失败。11的401宿主分类子臂FAIL；换回合法凭据后另开新进程真实查询300（50.262s），恢复成交PASS，不能抵消错误分类。
6. 版本变动使两条既有测试的固定0.1.1夹具不再制造差异，已改为从当前版本派生下一patch的受控test版本。最终含隔离原生命令smoke的工程回归 **63 PASS / 0 FAIL / 0 SKIP**。首个受限沙箱的loopback EPERM及夹具失败均保留，未归为产品桥接失败。
7. 0.1.1指导差集已独立CR，无阻断静态发现；不替代真实负臂。

## 分母与缺口

分母仍为 R0＋01～20，全部子臂及两个必做宿主保留。[矩阵](case-matrix.md)逐项登记，不缩减合同。

- D层：[14项Docker协议检查](docker-protocol-evidence.md)通过，覆盖权限、撤销/恢复、Skill/Wiki v1→v2；审计18次仅17次精确关联，撤销后401关联缺口保留。
- L层：[17项实际CLI检查](local-cli-evidence.md)通过，40次子进程，来自0.1.0包快照；不替代真实宿主升级、取消、无关MCP共存。
- H层：已验证上述主路径。Codex发现/自然语言安装、两个宿主全部四态、完整升级/回退、完整故障恢复链及无关服务真调用未完成。
- TLS、跨origin接收计数、外部编辑器精确窗口、隐藏TTY、全部取消点等仍缺正式组合证据；已有单测不代替。
- **MIP NOT RUN / BLOCKED**：性能SOT暂停仍有效。功能授权未擅自解除暂停；少量墙钟不满足MIP样本/题库/可比基线，不计算P95或宣称性能通过。

## 收尾

已使用启动时相同compose文件与project执行down，ps -a为空，compose ls无本项目；保留两named volume，未停止/删除其他项目。四个本轮受管native连接/profile按原隔离namespace精确移除，runtime及原始审计私有留存。曾暴露的专属合成a-east Token经管理员测试入口撤销，随后initialize确认HTTP401；这是治理测试清理，不是Skill卸载自动撤权。重用夹具须重新签发此测试身份凭据，不重灌数据。

Compose CR发现ready marker可能在复制/改属中断前提前落盘，现已改为先清空自有容器固定staging目录、排除marker，再复制/改属，最后原子rename写marker；同时明确固定卷名仅属于singleton专属项目。修改后compose config校验通过，此初始化修订未重新起容器验收，不外推为故障注入PASS。

原始日志和公开归档的最终扫描计数见[收尾检查](cleanup-and-secret-scan.json)。

## 文档门禁与后续修复

本条Spec、Plan的严格单文件校验及全仓inventory-stage均PASS。全仓lint:spec-suite当前FAIL，新增违规位于并行工作中的lucy-20261211-metric-binding-mcp-spec.md与lucy-20261211-metric-webui-form-spec.md（interaction-contract路径越界）；本轮未改这两份文档或以豁免绕过。此全仓结果与本功能UAT失败分列。

本条下一修复入口仍为配对Plan：401在宿主初始化失败后的可见诊断/分类，以及必要权限拒绝行为的精确复测（辅助检查拒绝与安装拒绝分开）。修复后应以相同真实宿主负臂与合法恢复对照重跑；仅再改指导文字或直接MCP脚本成功不足以改为PASS。完整必做矩阵和正式MIP仍另需取证。

## 逐事件根因复核

认证错误在bridge内部已识别：HTTP401映射为authentication/-32001及固定脱敏错误。断点位于初始化失败到宿主模型可见上下文之间，不能归因于Lucy未校验Token。该测试只开放MCP工具，没有本地doctor执行能力，因此没有验证Skill诊断补救路径。401自动分类合同仍未满足，但诊断helper是否可补救需另测。

前次“拒绝后继续尝试”判定证据不足：辅助检查被拒在先，指定安装被拒在后，安装拒绝后没有后续命令。相关现值移除已确认失败措辞；整套仍因401体验臂FAIL，其他未完成臂BLOCKED。
