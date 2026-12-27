# REQ-0207 隔离 MIP 正向问数夹具

只在已按原流程造数、纯 MCP 已结束的 `lucy0207-mip` 实例使用。原题、原角色和预置的低权凭据仍用于低权负控与原 MCP 测程。此脚本只新增一个正向账号，不能用来补跑正式 MIP、替代低权样本或更改历史判定。只允许明确选用本夹具的 PR Agent 配对脚本使用新身份。

| 项目 | 原低权负控 | 新正向样本 |
|---|---|---|
| 身份 | `uat_compat_demo_readonly` | `uat_compat_schema_mysql` |
| 角色 | `uat_compat_readonly_mysql` | `uat_compat_schema_mysql` |
| 凭据引用 | `COMPAT_TOKEN_READONLY` | `COMPAT_TOKEN_SCHEMA_MYSQL` |
| 连接与范围 | demo-mysql / dataforai 的 superstore_orders、superstore_returns、superstore_people | 相同 |
| 工具 | lucy_catalog、connection_list、lucy_query、lucy_begin_question、lucy_continue_question | 仅额外允许 lucy_read_source（canonical 为 data_schema_get） |

从被测栈源码根运行。用原栈的专属、权限 0600 的兼容凭据文件副本，保留原文件。设置 `UAT_EXPECTED_CANDIDATE` 为已核实的 40 位版本号。两侧使用相同版本的独立增量脚本、各自的候选覆盖文件及凭据文件。

```sh
LUCY_0207_SCHEMA_FIXTURE=1 LUCY_DEMO_WEBUI_HOST_PORT=55217 \
  LUCY_0207_MIP_OVERLAY="$PWD/../c7.yml" \
  UAT_EXPECTED_CANDIDATE="$candidate" UAT_COMPAT_TOKEN_FILE="$privateCopy" \
  node "$runner/scripts/uat/api-source-mcp/mip-schema-fixture.mjs"
```

首次执行核对版本、服务、低权权限和绑定凭据。只向私有副本追加一个独立随机密钥，在原有访问配置中增加一个新身份及一个角色。仅写入步骤使用 Compose 的 `exec -T --user 0 lucy` 保留原文件 UID、GID 和权限，失败只清理新建临时文件。原子替换后通过同项目 Compose 重启 lucy。再次执行须传同一份已扩展的副本，逐项验证绑定，不重复写入或重启。发生中断时保留副本，核对服务状态及实际生效权限后再继续。

标准输出只有一行脱敏 JSON。字段 `fixtureDigest` 等于导出的 `schemaFixtureFingerprint`，使用 SHA-256 计算版本、隔离项目及正负两份声明（身份、角色、凭据引用、连接、表范围与工具）。它独立于题库、基础配置和 MySQL 种子指纹，不包含凭据或凭据哈希。本次预期值为 `sha256:ed9c95a66361dca011cbf6bfc5d6dbfac3b039c94271877596309e6532dd37d1`。

`verified` 只证明访问配置和本机凭据文件一致。采样前按真实身份核对 Public MCP 的 `tools/list` 与直接调用，验证低权仍拒绝读定义、正向只读三表且未扩大其他权限。两侧按相同口径预热。任一处不一致需保留阻断。离线负控运行 `node --test scripts/uat/api-source-mcp/mip-schema-fixture.test.mjs`，不接触容器或模型。
