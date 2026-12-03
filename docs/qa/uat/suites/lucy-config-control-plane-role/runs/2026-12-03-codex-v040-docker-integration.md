# 2026-12-03 REQ-0161 Docker 集成跑次

候选提交 `ba877789220662c40efc5333e652fff186a62e0d`，镜像 `sha256:e96fe1dab3b4f179ec47913b6333e05272483b64477eeb14daa5d725dbb212ef`（ARM64）。使用同一应用镜像创建两个隔离 Docker demo lean 项目，分别独立初始化凭据和数据卷。两实例均使用 2C/2Gi Lucy 上限并各自接入 MySQL 8.4。

套件结论 **BLOCKED**。已完成两种 Role 复制、独立配置凭据、启用表切换和来源导入恢复实测。完整撤权竞态、故障恢复矩阵以及 AC11 同指纹正式性能基线仍缺证据。

## 已实测

| 场景 | 结果 |
|---|---|
| LCR-R0 及 LCR-01／02 | 初始 `lucy_config` 授权仅含 `demo-mysql`、`governance` 和 `semantic` 两项对应控制面工具。所有者签发 HTTP 200。纯 MCP 初始化和工具列表分别 86 ms、41 ms，工具清单只有 `lucy_ops_connection_tables`、`lucy_ops_source_import`。第二实例使用第一实例凭据返回 HTTP 401。 |
| LCR-03 启用表子项及 LCR-10 对照 | 原问数 Agent 写前、停用 `superstore_returns` 后和恢复后查询订单数均得到 1,000，分别 1,095 ms、502 ms、531 ms。停用期原 Token 读取该来源遇到业务拒绝，恢复后通过。配置工具预览返回有效计划与确认摘要，提交、同键重复调用及恢复均返回 `operation_state=succeeded`。 |
| LCR-04 导入与恢复 | 真实配置 MCP 按版本 A → B → 恢复 A 执行。三次提交及清理均为 HTTP 200 和 `succeeded`，逐目标尝试 1 次。复读语义内容确认 A 已恢复，普通问数 Token 对原订单数仍得到 1,000。 |
| LCR-05 工具权限 | 普通问数 Agent 的工具列表无此两项。使用同一合法身份直接调用分别返回 `ops_not_granted:lucy_ops_connection_tables` 与 `ops_not_granted:lucy_ops_source_import`。 |
| LCR-07 凭据生命周期子项 | 所有者续期 HTTP 200，响应无新明文。吊销 HTTP 200，原会话与新会话使用同一凭据均返回 401。 |
| LCR-09 两种复制与目标权限 | 两份 Role 均在 Chrome 前台经确认保存，重读配置证明每份包含同两项工具和精确连接。两份 Role 分别绑定独立 Agent 并签发凭据，工具清单等价。授权连接预览成功，现有越界连接 `lucy-ops` 两次都返回 `ops_grant_unmatched` 及 `connection_out_of_scope`。测试凭据均已吊销。 |

## 前台计时

真实 Chrome `158.0.8127.89`，1920×1080，校验窗口有焦点。页面时间从实际进入、发起预览或确认保存开始，到列表、审阅抽屉或保存完成的可见反馈。API 按同一次浏览器网络请求计时。毫秒。

| 来源 | 角色列表页面／API | 预览审阅页面／API | 保存页面／API |
|---|---:|---:|---:|
| 正式 Role | 215／45 | 109／76 | 200／100 |
| 参考模板 | 247／15 | 99／35 | 195／83 |

两份 lean 容器在与规模种子并行运行时曾出现 Docker 健康检查超时。直接 WebUI 登录和合法纯 MCP API 核对均成功。首轮参考模板脚本仍用正式 Role 筛选，修正后从参考模板实际入口通过。

## 待取证

- LCR-03 的 Schema 移除、LCR-06 的全部非法连接输入、LCR-07 至 LCR-07B 的运维拒绝、凭据竞态、吊销持久化故障及恢复需独立重放。
- LCR-09 的运维复制负控、LCR-10 的零匹配独立选择器及 Schema 恢复待执行。已验证范围限启用表切换与恢复，来源越权负控需独立核验 `lucy_ops_source_import`。
- LCR-11 正式相对线缺 `SIMPLE_WARM` 和 `DENIAL_NO_QUERY_WARM` 同指纹、已具名接受的基线。现有候选基线为 `SEED_ONLY`。本跑次的单次查询时延不参与 AC11 判定。 [P1-78 基线台账](../../mcp-inquiry-performance/baselines/README.md)

原始本机脱敏结果保留于工作树 `inbox/v040-simulation` 的 `lcr-identity-probe-v2.json`、`lcr-write-restore.json`、`lcr-revoke-recheck.json`、`lcr-source-restore.json`、`lcr-browser-formal.json`、`lcr-browser-template-retry.json` 和两份 `lcr-browser-*-agent.json`。
