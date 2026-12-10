# REQ-0237｜OrbStack HPT 取全验收

| 项目 | 内容 |
|---|---|
| 套件 | `UAT-SUITE-HIVE-PARTITION-UPGRADE`，REQ-0237 |
| 环境 | OrbStack Docker lean，Doris 2.0.14、Hive 4 HMS、HDFS 固定视图；隔离的 Lucy 候选和数据卷 |
| 候选 | 据现有 0.41 UAT 镜像构建局部运行代码候选。镜像中原健康端点 Git SHA 沿用基础镜像，候选以镜像 ID 和逐文件 SHA-256 锁定。 [镜像 ID](evidence/candidate-image.txt) · [源码基线](evidence/source-base.txt) · [候选文件摘要](evidence/source-sha256.json) |
| 授权 | 委托人授权实例开发及验收，允许仅对固定视图按绑定版本全量验证非空与唯一性。 |
| 边界 | 取全验证使用本地普通 Hive 夹具。现场数据来源及客户交付包另行取证。 |

| 用例 | 观察 | 证据 |
|---|---|---|
| HPT-01 | 纯 MCP 取全 20,000 行单分区、20,500 行双分区，逐行对照 Doris。无漏行、无重复，终态均为 `complete=true`。 | [大结果跑次](evidence/hpt-core.json) |
| HPT-02 | 短批 500 行、满批 1,000 行加空批、空结果均正确完成。截断和短批不确定性用同一续取模块的确定性故障注入覆盖。 | [MCP 结果](evidence/hpt-core.json) · [截断负控](../../../../../../../webui/server/proxy/detail-fetch-session.test.ts) |
| HPT-03 | 两条各 5,000,000 字节记录自动拆成两批。首批并发重放共用批次 ID。8,500,000 字节单行返回 `row_too_wide`。重启后使用同一凭据重放 1,000 行，累计仍是 2,000。 | [宽行](evidence/hpt-arms.json) · [重启续取](evidence/hpt-state.json) |
| HPT-04 | 同一前导键、跨分区重复局部键和重复业务值全部保留。包含空键与重复整键的冻结分区拒绝取全。二进制字符串、精确小数和严格后继谓词由单测断言。 | [组合键](evidence/hpt-arms.json) |
| HPT-05 | 快照文件指纹变更、跨凭据、篡改过滤和受控到期均无旧页重放。实际收窄行策略后拒绝继续，允许访问的分区仍可取完 500 行。 | [状态](evidence/hpt-state.json) · [实际权限收窄](evidence/hpt-role.json) |
| HPT-06 | 完整 `tools/list` 对照仅新增 `lucy_fetch_detail`。相同授权的普通预览结果一致；带度量和分区守卫可用。活动表拒绝取全并保留普通预览。 | [兼容对照](evidence/hpt-compat.json) · [活动表](evidence/hpt-state.json) |
| HPT-07 | 两个在途会话占满时第三个返回 `budget`，已有会话从确认位置成功续取至 2,000 行，取消返回终态。 | [会话预算](evidence/hpt-state.json) |
| HPT-08 | 单分区首批 788 ms，完成 16.87 s。双分区首批 1,209 ms，完成 24.77 s。普通预览独立和伴随取全各 5 次，错误均为零。样本用于功能时延观察。 | [取全分批计时](evidence/hpt-core.json) · [同窗普通预览](evidence/hpt-compat.json) |

本次候选的 `MCP-PERF` 严格规模预检未通过，缺少 50 身份凭据和全局规模底座。完整 UAT-MIP 未执行。该预检结论适用于本机 lean 夹具。 [规模预检](evidence/mip-environment-precheck.txt)

静态检查及选定回归通过。TypeScript 类型检查通过，Vitest 共 5 文件、73 项。临时 MCP 凭据已撤销，测试行策略已恢复。

**判定为 PASS WITH FINDINGS，REQ-0237 功能 S5。** 取全功能与旧查询兼容已验收。委托人裁定完整 UAT-MIP 保留在 0.41 发布门禁，当前未完成该门禁。

[功能收口记录](../../../../../../reviews/2026-12-10-req0237-s5-closure-record.md)
