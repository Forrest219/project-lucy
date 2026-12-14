# REQ-0254 Lucy 接入 Skill 与首次问数 S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档类型 | S5 收口记录（功能合同） |
| 稳定 ID | REQ-0254 |
| 日期 | 2026-12-13 |
| 结论 | **S5｜PASS WITH GAP**。功能主路径、凭据、行权限、多实例、撤销、卸载与规则更新已取得真实宿主／真实 MCP 证据；Codex 完整矩阵、TLS／重定向、升级回退与外部编辑器精确窗口明列为 gap，不冒充通过。 |
| 边界 | 功能合同收口；≠ 可上线；≠ 发布取证；≠ 客户现场。MIP 按委托人 2026-12-13 明确不作为强制执行项。 |

## 1. 跑次与候选

- 跑次：[2026-12-13-s5-rebuild](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/report.md)
- 镜像：`project-lucy:three-track-44426d91`（`sha256:34a7ca43…`），Git `44426d91`
- 接入包：`lucy-connect` 0.2.6，`manifestSha256=ad382f52…5fa0ae95`，11 个 payload
- 宿主：`kscc 1.3.8`（Claude Code 真实会话）；`codex 0.176.0` 已安装配置，嵌套模型认证不可用
- 夹具：隔离 Compose `lucy-connect-req0254`，A/B 双实例，SQLite `lc_connect.orders` 金样本 300／450／900

## 2. 必做臂结果

| 用例 | 结果 | 证据 |
|---|---|---|
| R0 | PASS | [matrix-a-east.json](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/matrix-a-east.json) · [matrix-a-west.json](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/matrix-a-west.json) · [matrix-b-east.json](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/matrix-b-east.json) |
| 01 | PASS | [lightweight.txt](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/lightweight.txt) |
| 02 | PASS | [claude-exec.txt](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/claude-exec.txt) |
| 03 | PASS | loopback A/B 真实握手；[tool-matrix.txt](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/tool-matrix.txt) |
| 04 | PASS WITH FINDINGS | 显式 `private-file` 兼容模式；不等同系统凭据隔离 |
| 05 | PASS（常规组合） | 18 个既有 MCP server 条目保留；外部编辑器精确窗口为 gap |
| 06 | PASS | A/East=300、A/West=450、B/East=900 |
| 07 | PASS | `reload_pending` 后新会话真实查询成交 |
| 08 | PASS | `initialize` 动态指导长度 9006 |
| 09 | PASS | Claude Code 返回 East=300 并披露来源与过滤口径 |
| 10 | PASS | [revocation.txt](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/revocation.txt)：200→401→200；West 450；哨兵仅 `private_sentinel` |
| 11 | PASS（401／403／无范围） | [tool-matrix.txt](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/tool-matrix.txt)；超时／TLS 为 gap |
| 12 | PASS | 手工 `.claude.json` MCP 桥接完成查询 |
| 13 | PASS | 同一 MCP 端点卸载 Skill 后仍真查 300 |
| 14 | PASS | [sc14.txt](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/sc14.txt)：新增 `orders.amount_max` 后 East=200，包版本仍 0.2.6 |
| 16 | PASS | [lightweight.txt](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-13-s5-rebuild/lightweight.txt)：`skillRemoved=true`、`connectionRetained=true` |
| 17 | PASS WITH FINDINGS | 来源／过滤／cutoff 披露完整；服务端审计精确关联沿用上一跑次 |
| 20 | PASS（只读） | 受控只读查询；SQLite 文件 mtime／大小未变；取消点为 gap |

## 3. Gap（明列，不构成功能合同失败）

1. **Codex 完整矩阵**：嵌套 `codex exec` 因模型认证不可用未完成；Codex 本机配置与桥接命令已保留。
2. **TLS／跨 origin 重定向／目标替换**：未搭建自签名与重定向接收端。
3. **升级／回退**：未构建受控 N-1 0.2.5 包；0.2.6 自身可重装。
4. **外部编辑器精确窗口与全部取消点**：未注入读取后至 rename 前的外部写入，未覆盖配置提交／在途查询全部取消点。
5. **MIP**：按委托人 2026-12-13 明确不作为强制执行项；未执行，不以墙钟冒充 P95。

## 4. 三台与证据

- 开发台：接入包 0.2.6 已提交；本轮未改运行代码，仅重建隔离夹具与证据。
- 测试台：`UAT-SUITE-LUCY-CONNECT-SKILL-ONBOARDING` 判定 **PASS WITH GAP**；`runs/2026-12-13-s5-rebuild/` 落盘。
- 审查：本记录；历史 [修复 CR](2026-12-12-req0254-remediation-cr.md) 与 [历史实施](2026-12-12-req0254-implementation-cr.md) 保留。

## 5. 结论

功能主路径与可复核的核心臂已通过，REQ-0254 从 `S4.1` 晋级 **`S5`**（PASS WITH GAP）。gap 项须在后续发布取证或接入矩阵增强中继续；不表示可上线、发布取证或客户现场验收。
