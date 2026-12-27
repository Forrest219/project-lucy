# REQ-0178 配置助手 C3：凭证面 MCP

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0178` |
| 类型 | 需求 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S4.1｜v0.4。已接入助手和凭据元数据受托只读工具及兼容别名。已验证单体文件模式普通助手受托启停、撤权和重启重放。受托绑定、私交、续期、吊销、分离写入与恢复已验证，CAC-11 前台复验待补。[分离及恢复](../../qa/uat/suites/ops-config-assistant-credentials/runs/2026-12-27-credentials-wal/report.md)。[集成裁决](../../reviews/2026-12-27-ops-s5-integration.md) |
| 目标版本 | v0.45.0（计划标签） |
| 授权边界 | 2026-12-25 已获 S3 开发授权，工程核验见 [Wave-3](../../reviews/2026-12-25-v045-batch2-s3-wave3-uat-evidence.md)。正式 UAT BLOCKED，2026-12-27 已授权继续开发与隔离验收。 |

## 来源与目标

经 MCP 管理 Agent 绑定与 Token 签发／吊销；高危与首次写权转换对齐 REQ-0161／0170。

## 期望结果

目标为 `gov_agent_apply`／`gov_token_apply`。创建凭证、私有交付和本人首问分别核验，证据无明文。

## 关联

- [REQ-0182](REQ-0182-ops-full-config-assistant-mcp.md)
- [Spec](../../specs/lucy-20261203-ops-config-assistant-credentials-spec.md) · [Plan](../../plans/lucy-20261203-ops-config-assistant-credentials-plan.md)
- [UAT](../../qa/uat/suites/ops-config-assistant-credentials/suite.md)

## 2026-12-12 套件优化

按委托人批准纳入[MCP P0／P1套件优化](../../reviews/2026-12-12-mcp-p0-p1-spec-suite-optimization.md)，本次仅修订Spec／Plan并标记v0.45.0计划；Spec头部仍为S0，终稿与运行开发授权不由本次文档授权代替，未执行UAT。原历史记录只说明当时范围。
