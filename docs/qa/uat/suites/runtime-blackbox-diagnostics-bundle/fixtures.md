# UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE 夹具说明

## 1. 环境与档位

> 最低充分夹具档与水位定义见 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)。

- 最低充分档位：`lean`（复用策略：复用已有卷＋小批量自建；独立隔离 Docker Compose 栈，挂载持久化 `.ktx-ui/` 卷，容器配置显式内存上限如 `2Gi` 以便验证 cgroup 限额读取）。
- 需准备两个登录态/凭据：管理员账号（具备导出权限）与非管理员账号（用于 `RBDB-06` `403` 权限边界验证）。

## 2. 夹具与注入清单

| 夹具 ID | 适用用例 | 构造内容 | 清理要求 |
| --- | --- | --- | --- |
| `FIX-RBDB-SIGNAL` | `RBDB-01`, `RBDB-02` | 受控 `docker kill -s TERM` / `docker kill -s KILL` 脚本与在途慢请求客户端 | 跑后恢复容器正常运行态 |
| `FIX-RBDB-ACCESS-SENSITIVE` | `RBDB-03` | 含 `Authorization: Bearer uat-secret-token`、`Cookie: sid=uat-secret-cookie`、非白名单 query `?secret=<redacted>` 的测试请求脚本，以及主动中断 TCP 连接的 `clientAborted` 脚本 | 跑后清理 `.ktx-ui/http-access.jsonl` 临时测试日志 |
| `FIX-RBDB-ROTATE-20M` | `RBDB-04` | 预填充至 19.9 MiB 的模拟 `http-access.jsonl`（用于快速触发 20 MiB 轮转），以及受控只读目录权限故障点 | 跑后恢复目录权限并删除大文件 |
| `FIX-RBDB-STALL-INJECT` | `RBDB-05` | 仅在测试模式启用的 >1,200ms 事件循环同步阻塞注入触发器（或测试配置 `LUCY_EVENT_LOOP_STALL_THRESHOLD_MS`） | 跑后关闭注入开关 |
| `FIX-RBDB-BUNDLE-TRUNC` | `RBDB-06`, `RBDB-07` | 包含失败态记录的 `config_change_log` 与超切片字节上限的模拟 `http-access.jsonl` | 跑后清理并 `docker compose down` 保卷 |

## 3. 前台浏览器与取证要求

- 视口固定 `1920×1080`，覆盖 `/admin/audit` 元素清单 `E1`–`E9`。
- 浏览器操作耗时与导出 API 耗时须分列记录，压缩包解压校验与零敏感明文扫描结果须归档至跑次报告。
