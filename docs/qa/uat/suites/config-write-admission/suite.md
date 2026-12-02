# UAT-SUITE-CONFIG-WRITE-ADMISSION 配置写入在途限额

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-CONFIG-WRITE-ADMISSION |
| 文档类型 | Test Report |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| Suite ID | `UAT-SUITE-CONFIG-WRITE-ADMISSION` |
| 总账 | REQ-0144 |
| 关联 | [Spec](../../../../specs/lucy-20261201-config-write-admission-spec.md) · [Plan](../../../../plans/lucy-20261201-config-write-admission-plan.md) |
| 环境 | 本机 Docker lean。并发由挂起的写入制造。CWA-05 使用真实前台浏览器，浏览器耗时与接口耗时分列。CWA-04 含一次已授权 MCP 问数 |
| 测试台 | [INDEX](../../INDEX.md)。尚无跑次 |
| 结果 | NOT RUN |

## 判定

- 第 3 笔同会话写入若落盘，失败。429 之后的再提交成功，才算 SC-01 通过。
- 同一账户的第二会话被第一会话的 2 笔挡住，失败。这会说明账户上限被提前打开。
- 只验拒绝、不验限额内保存和问数仍成功，不得通过。
- 登记不等于执行。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| CWA-01 | SC-01 | 同会话第 3 笔为 429，对象未被改动。一笔结束后同一输入成功 |
| CWA-02 | SC-02 | 同一账户两个会话各持有 2 笔，第二会话不被拒绝 |
| CWA-03 | SC-03 | 全局已有 4 笔时，下一笔 429 且无写入副作用 |
| CWA-04 | SC-04 | 4 笔未结束时，读取、健康检查、一次已授权问数成功 |
| CWA-05 | SC-05 | 前台限额内保存成功，两种耗时分列。429 时现有错误提示出现且草稿仍在 |
| CWA-06 | SC-06 | 预览和校验路径不占名额。省略 `dryRun` 的角色写入占名额 |

## 跑次

尚无。登记不等于执行。
