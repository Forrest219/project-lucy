# UAT 跑次报告：UAT-SUITE-MCP-TOOL-AUTH-GUARD-ORDER（REQ-0200）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-19 |
| 套件 | `UAT-SUITE-MCP-TOOL-AUTH-GUARD-ORDER`（`REQ-0200`） |
| 候选提交 | `ee7fb08f`（分支 `feat/v044-tier2-mcp-integration`，基线 `0b021208`） |
| 隔离镜像 | `project-lucy:v044-tier2-uat`（`linux/arm64`，`gitSha=3ea0ca24`，`lucyVersion=0.43.0`，`bundledKtxVersion=0.16.0`） |
| 环境档位 | Docker `lean` 隔离栈（跑后已销毁并清理 `/tmp` 产物） |
| 判定 | **PASS**（S5｜功能合同已收口；≠ 可上线；≠ 发布取证） |
| 收口记录 | [2026-12-19-tier2-mcp-suite-s5-closure-record.md](../../../../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md) |
| MIP 关联 | [UAT-MIP](../../../mcp-inquiry-performance/suite.md)（本轮 `lean` 隔离栈验证鉴权前置顺序与空参裁剪功能合同，未主张问询暖态性能基线，完整性能归属 UAT-MIP） |

## 实机验证摘要

1. **工具级鉴权早于参数校验**：未授权角色以空参 `{}` 调用 canonical / legacy / ops 工具时，均先返回 `feedback.category="authorization"`，未落入参数缺失报错或下游对象 lookup。
2. **多态静态子动作鉴权前置**：已授权工具下的未授权静态子动作在必填目标参数校验之前被拦截。
3. **合法通道缺参保留**：已授权角色调用 `data_query_run({})` 正常进入参数校验并返回 `feedback.category="input"`。
4. **聚合探针空参裁剪**：`obs_status_get({})` 在无授权域时 fail-closed，局部授权时按已授范围裁剪返回。
5. **回归测试**：`webui` 全量 Vitest（3,038 文件 / 10,846 用例）及修复后定向 `kx-acl`（51/51）全部通过。
