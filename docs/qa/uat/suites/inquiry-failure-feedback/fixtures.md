# 数据问询失败反馈夹具

## 档位与隔离

最低充分档 **lean**，规模口径只引用 [scale-baseline §0](../../scale-baseline.md#0-环境档位选型leanscale)。复用已有 Docker/OrbStack named volume；本条无规模 SLA，不重灌万表，不借用/改动他方运行栈。可自建少量专属身份、角色、业务真值及故障来源，关闭后保卷。

启动/关闭只用 `docker compose -p <本套件项目> -f deploy/compose/<本套件文件>.yml`。一次性准备/runner 使用 `run --rm`。实施者先检查现有 compose 是否可复用隔离端口；若新增文件必须给唯一 project/端口/volume 清单，不将占位写成已经可用。结束同文件 `down`，不默认 `down -v`。

## 开跑准备输入

| 输入 | 要求 |
|---|---|
| 候选 | 精确 HEAD、dirty 文件差异范围、镜像 digest、Node/Claude Code/模型实际版本；实现与测试同候选 |
| 基线 | 修前代码/镜像可定位；原 HTTP 状态、RPC 数字码、公开 reason、recovery/next_step 清单，不以错误英文作为需保留合同 |
| 身份 | 仅本套件：合法窄权限、无目标授权、可撤权身份；无 WebUI 账号和无接入 Skill 的纯 MCP 路径。Token 私有文件引用，不放 argv/日志/报告 |
| 真值 | 自建小表或复用已知 demo 真值，查询前冻结期望值、来源、过滤与行权限；另有真空结果、含 error 的合法字段/值、多子问题金样本 |
| 故障 | 专属不变量可控：配置未就绪、容量、熔断、预算窗、响应体上限、网络/超时/坏包、投影失败。故障只作用于专属栈，保留恢复步骤和执行状态证据 |
| 泄漏负例 | 私有假凭据/SQL/路径/未授权来源/堆栈/诱导文本；证据只留模板类别与扫描计数，不粘原文 |
| 宿主 | Claude Code 独立临时配置指向专属 MCP；使用本机既有合法模型身份，不修改用户日常配置或取用客户数据库。无法运行记 BLOCKED |

准备输入不要求先有运行结果。实际启动后再补 resolved manifest（项目/端口/实际版本/摘要/准备结果/时间），执行后再追加原始样本与报告，不能形成“先有成功回执才准开跑”的前置环。

## 独立 oracle 与证据

规范 oracle 为 Spec SC 和预写 golden，不从候选 feedback 文本反推期望。测试至少断言中文含义、分类、责任方、执行状态、可达动作和协议守恒；不是只断言“包含中文”或快照实现返回值。恢复动作实际执行，逐题对账真值和来源；失败安全扫描覆盖所有公开载荷而不只 feedback。

前后对照同身份/数据/故障条件；计时分 MCP 与宿主答复，数值在执行时采集。无性能收益声明，仍审查正常路径没有新增调用/同步 IO。通知/持续订阅/已发字节按原传输语义检查，不要求不可能的补发。

私有宿主配置/凭据存系统临时私有目录（目录0700、文件0600），不进 Git、inbox、构建上下文和证据。公开过程输出先落 inbox，正式跑次仅保留脱敏且可追溯材料。

## IFF-02D 可控重复 schema 夹具

- 夹具：`fixtures/02d-duplicate-schema.yaml`。它在同一连接下再声明一次
  `superstore_orders`，使 Lucy source map 构建得到
  `duplicate_source_name:demo-mysql:superstore_orders`，而不是静默选一个。
- Runner：`scripts/uat/inquiry-feedback-02d.mjs`。自动注入到
  `config/runtime/root` 三处语义层、重索引/重启、调用 `tools/list`，断言
  HTTP 403、JSON-RPC `-32003`、`reason=source_map_compile_failed`、
  `feedback.category=governance`、中文可见、无空工具列表；最后清理夹具并
  验证 `tools/list` 恢复 200。
- 说明：KTX reindex 在重复 schema 下会报
  `TypeError: Cannot read properties of undefined (reading 'map')`，这是预期的
  故障面；断言对象是 Lucy 的 source-map fail-closed 与 `tools/list` 回执。
- 该夹具只在隔离 UAT 卷执行，不是生产配置；跑后必须恢复并复核。
