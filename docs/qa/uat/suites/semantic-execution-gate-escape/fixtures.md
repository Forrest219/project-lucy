# REQ-0149 夹具

> 只定义本套件专属夹具；全局档位与复用规则以 [CONVENTIONS.md](../../CONVENTIONS.md) 与 [scale-baseline.md](../../scale-baseline.md) 为准。

## 档位

- **lean**：本套件不依赖万表规模或大目录压测；隔离 Docker `lean` 栈即可。
- 保留 named volume；不执行 `down -v`，除非确认弃用数据。

## 专属夹具

| 代号 | 内容 | 构造方式 | 清理 |
|---|---|---|---|
| B | 含顶层／表条目度量字段的 Schema Manifest 变体 | 在隔离栈的 `semantic-layer/<conn>/_schema/` 下复制样本并注入 `measures`／`segments`／`grain` | 恢复原文件 |
| C | 损坏的 `.ktx-ui/semantic-execution-stale.json` | 写入非法 JSON 或 `chmod 000` | 恢复原文件权限与内容 |
| R | `semanticExecutionStatus=failed` 的 release 记录 | 通过既有发布／重试 API 构造，或直接写隔离栈的 release sidecar | 删除测试 release |
| M | 纯 MCP 问数身份 | 既有 Role／Agent／Token API 创建 | 删除测试 Token／Agent |

## 禁写

- 不写客户生产环境、不读取 `.ktx/secrets/` 内容、不在报告中输出 Token／密码／连接串。
