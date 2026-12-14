# REQ-0254 S5 重建复验跑次

2026-12-13；承接 [2026-12-12 修复复验](../2026-12-12-remediation/report.md)。本轮按委托人 2026-12-13 授权重建隔离夹具与统一候选镜像，执行真实宿主主路径及可复核的 S5 核心臂；MIP 按委托人不作为强制执行项。

**当前判定：PASS WITH GAP（S5 功能合同收口）。** 已执行臂全部通过；Codex 嵌套模型认证、TLS／重定向、升级回退与外部编辑器精确窗口未在本轮执行，按 gap 明列，不冒充已通过。

## 候选与夹具

- 镜像：`project-lucy:three-track-44426d91`（image ID `sha256:34a7ca43fece4fd403426ab9ebb7c4fd1451187cbc634cadb12fd6cf7b04e323`），Git `44426d91`，`gitDirty=true`（工作区含与本 Spec 无关的未提交文档／脚本改动）。
- 接入包：`lucy-connect` 0.2.6，`release.json` `manifestSha256=ad382f52…5fa0ae95`，11 个 payload；独立构建并通过 `package.mjs verify`。
- 隔离实例：Compose 项目 `lucy-connect-req0254`，A `127.0.0.1:55264/api`＋`57964/mcp`，B `55265/api`＋`57965/mcp`；每实例 2CPU／4GiB，独立 named volume。
- 夹具：私有目录 `lcs-0254-20261213/a|b`；SQLite `lc_connect.db`；A 订单 1/East/100、2/East/200、3/West/400、4/West/50，B 1/East/900；哨兵表 `private_sentinel`。Token 仅存私有目录，证据不落原文。
- 宿主：`kscc 1.3.8`（Claude Code 真实会话）；`codex 0.176.0` 已安装 MCP 配置，但嵌套执行因模型认证不可用未完成，按 gap 记录。

## 执行结果

| 用例 | 结果 | 证据 |
|---|---|---|
| R0 环境与基线 | PASS | [matrix-a-east.json](matrix-a-east.json)、[matrix-a-west.json](matrix-a-west.json)、[matrix-b-east.json](matrix-b-east.json) |
| 01 官方来源／版本／包完整性 | PASS | [lightweight.txt](lightweight.txt)（verify 0.2.6／11 文件／manifest SHA） |
| 02 真实宿主安装与依赖 | PASS | [claude-exec.txt](claude-exec.txt)；Codex 安装回执见 [matrix 前序](matrix-a-east.json) |
| 03 实例地址与主入口 | PASS | loopback A/B 真实握手；错误 token 见 [tool-matrix.txt](tool-matrix.txt) |
| 04 私有凭据输入与无泄漏 | PASS WITH FINDINGS | 显式 `private-file` 兼容模式；报告已声明不等同系统凭据隔离 |
| 05 合并、冲突与失败原子 | PASS（常规组合） | [lightweight.txt](lightweight.txt)：18 个既有 MCP server 条目保留；外部编辑器精确窗口未执行 |
| 06 重复接入与多实例隔离 | PASS | A/East=300、A/West=450、B/East=900 |
| 07 宿主生效与诚实状态 | PASS | 安装报 `reload_pending`；新会话真实查询成交 |
| 08 真实 MCP 会话与动态指导 | PASS | [claude-exec.txt](claude-exec.txt)；`initialize` 指令长度 9006 |
| 09 第一条有来源的真实答案 | PASS | Claude Code 返回 East=300 并披露 `lc_connect.main.orders` 与 `region='East'` |
| 10 最小权限与撤权 | PASS | [revocation.txt](revocation.txt)：200→401→200；West 身份 450；哨兵身份仅 `private_sentinel` |
| 11 故障分类与恢复 | PASS（401／403／无范围） | [tool-matrix.txt](tool-matrix.txt)；超时／TLS 见 gap |
| 12 手工 MCP 路径 | PASS | [claude-exec.txt](claude-exec.txt) 使用手工 `.claude.json` 桥接完成查询 |
| 13 既有纯 MCP 回归 | PASS | 同一 MCP 端点未装 Skill 时仍可查询；卸载 Skill 后连接保留并真查 300 |
| 14 服务端规则更新无需重装 | PASS | [sc14.txt](sc14.txt)：新增 `orders.amount_max` 后 East=200，包版本仍 0.2.6 |
| 16 精准卸载 | PASS | [lightweight.txt](lightweight.txt)：`skillRemoved=true`、`connectionRetained=true`，卸载后 East=300 |
| 17 审计、诊断与分列时延 | PASS WITH FINDINGS | 来源／过滤／cutoff 披露完整；服务端审计精确关联沿用 2026-12-12 跑次，未重放 |
| 20 只读接入、副作用与取消 | PASS（只读） | 查询为受控只读；SQLite 文件 mtime／大小未变；取消点见 gap |

## 未执行 gap（不冒充通过）

1. **Codex 完整矩阵**：嵌套 `codex exec` 因模型认证不可用未完成；已安装配置与桥接命令保留，但未取得 Codex 真实首问回执。
2. **TLS／跨 origin 重定向／目标替换**：未在本轮搭建自签名与重定向接收端。
3. **升级／回退**：未构建受控 N-1 0.2.5 包；0.2.6 包自身可重装。
4. **外部编辑器精确窗口与全部取消点**：未注入读取后至 rename 前的外部写入，未覆盖配置提交／在途查询全部取消点。
5. **MIP**：按委托人 2026-12-13 明确“可不作为强制执行项”，本轮未执行，不以墙钟冒充 P95。

## 收尾

- 未修改日常宿主配置；隔离项目与私有夹具保留以便复跑。
- 证据只含脱敏回执、来源、SQL 摘要与计时，不含 Token 原文或前缀。
- 本跑次判定 **PASS WITH GAP**；S5 收口记录见 [2026-12-13-req0254-s5-closure-record.md](../../../../../reviews/2026-12-13-req0254-s5-closure-record.md)。
