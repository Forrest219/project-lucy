# REQ-0208 夹具

> 只定义本套件专属夹具；全局档位与复用规则以 [CONVENTIONS.md](../../CONVENTIONS.md) 与 [scale-baseline.md](../../scale-baseline.md) 为准。

## 档位

- **lean**：本套件不依赖万表规模；隔离 Docker `lean` 栈＋双数据源即可。
- 保留 named volume；不执行 `down -v`，除非确认弃用数据。

## 专属夹具

| 代号 | 内容 | 构造方式 | 清理 |
|---|---|---|---|
| S | 慢源 A＋健康源 B | 使用 `deploy/compose/` 既有双源样本；源 A 通过代理／延迟注入制造慢查 | 停止测试容器，保留卷 |
| Q | 大表 `query_guard` 配置 | 在隔离栈 `ktx.yaml` 连接级与源级写入 `query_guard` | 恢复原 `ktx.yaml` |
| F | 上游超时／`aborted` 故障缝 | 复用现有受控故障注入或代理层测试缝 | 删除故障配置 |
| M | 3 个独立纯 MCP 问数身份（A1／A2／A3，各自独立 Token，用于连接级 scope 归因与源 B 同窗对照） | 既有 Role／Agent／Token API 创建 | 删除测试 Token／Agent |

## 禁写

- 不写客户生产环境、不读取 `.ktx/secrets/` 内容、不在报告中输出 Token／密码／连接串。
