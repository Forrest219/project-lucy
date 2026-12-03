# UAT-SUITE-CONTROL-DATA-PLANE-DECOUPLING 单机控制面与 MCP 数据面隔离

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-CONTROL-DATA-PLANE-DECOUPLING` |
| 总账 | REQ-0171 |
| 合同 | [Spec](../../../../specs/lucy-20261202-control-data-plane-decoupling-spec.md) · [Plan](../../../../plans/lucy-20261202-control-data-plane-decoupling-plan.md) |
| 性能关联 | [UAT-SUITE-MCP-INQUIRY-PERF](../mcp-inquiry-performance/suite.md) |
| 判定 | [测试台](../../INDEX.md) |

## 必做用例

| 用例 | 合同 | 取证 |
|---|---|---|
| CDP-01 | SC-01 | 真实 MCP 连续负载下分别注入控制面退出、CPU／RSS 高压及语义发布争用，另测 Proxy、KTX 自恢复 |
| CDP-02 | SC-02 | 角色编译去重、保存收敛、策略激活、MCP 正确性与各阶段耗时，同负载对照 |
| CDP-03 | SC-03 | 现有配置工具转发由写者复核授权，重放至多一次提交，控制面失联时合法问数继续 |
| CDP-04 | SC-04 | 授权 ACK 超时、缺代次、在途截断、冲突无保护残留、结果不明恢复与重启复原 |
| CDP-05 | SC-05 | 既有 ACL 等价、跨对象并发、目录与启用表依赖变化；写权转换×Token 并发消费 [0161 §5.2.1](../../../../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界)（首次两顺序／扩权不重复吊销／失权重授与共享 Role；不得仅按 Wave-1 判首次） |
| CDP-06 | SC-06 | 跨域独立写、短事务、冲突和同操作 ID 重放 |
| CDP-07 | SC-07 | 存量迁移、中断恢复、吊销状态继承与回退 |
| CDP-08 | SC-08 | 前台 Chrome Day-0 和 E1–E30，页面里程碑与 API 耗时分列 |
| CDP-09 | SC-09 | 常态与各控制面故障工况的 C20→C35→C50 配对，按时正确吞吐保有率和最高达标档 |

在独立 Compose 项目上验证完整 `target-3m` 夹具，`2C/2Gi` 作门禁，`4C/8Gi` 单列摸高。基线固定 `3b0931e8`。浏览器与 API 耗时分列，原始证据附候选提交和镜像摘要。REQ-0161 缺失导致的不可验子项单独记阻塞并继续其他用例。
