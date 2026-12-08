# 2026-12-08 正式 nightly 三跑次记录（kscc 席位）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-08（Asia/Shanghai，01:04–10:05 区间执行） |
| 需求 | REQ-030-099（P1-78）· REQ-030-100 题组消费方 |
| 栈 | `lucy-mip-uat` 隔离栈（裁定 B 扩容），候选 `git:ecc187d78c1e178b612c30017a529cad2cfaf3ef+clean`（含 8 项测试基建修复） |
| 宿主 | kscc CLI 1.3.8；模型 `MiniMax-M3`（#1，403 拒绝）→ `glm-5.3-flash`（#2/#3，实测可用） |
| **≠ S5** · **≠ UAT PASS** · 证据链按原样归档，判读见 [D13 修订记录](../../../../reviews/2026-12-08-p1-78-d13-concurrent-budget-recalibration.md) |

## 1. 跑次清单

| runId | 触发 | 起止 | 判定 | 摘要 |
|---|---|---|---|---|
| `mip-mxdisyvn-4e5bf69d-2715-41ac-9281-ae3c9b5aa258` | nightly | 01:04→02:07 | **FAIL** | MCP 主流场景全 PASS；C20 样本 60<100 BLOCKED（计划器缺陷，已修）；C50 initialize 绝对线 FAIL（401/730ms）；agent lane 全 BLOCKED（根因：宿主模型 403＋适配器缺 parseStreamEvent）；SOAK/LF 全灭（下游） |
| `mip-mxdlqsoi-efa68865-b65c-4476-8b69-fe265e361e1f` | nightly | 02:26→03:22 | **FAIL** | MCP 13 PASS／16 crash（Docker Desktop 后端失联窗口，事后证实 daemon 无响应）；agent 1 FAIL＋16 BLOCKED（单并发 glm 实跑验证模型可用）；SOAK FAIL（错误＋排空超限）；LF BLOCKED |
| （中止） | nightly | 09:17→10:55 | 无证据 | 委托人于 10:55 决定中止（运行 98 分钟）；无证据落盘（runner 结束时才写） |

## 2. 根因与修复（全部已提交）

| # | 缺陷 | 根因 | 修复 | 提交 |
|---|---|---|---|---|
| 1 | 哨兵 gate 必 FAIL | 隔离栈管理员从未认领，login 400 AUTH_BOOTSTRAP_REQUIRED | seed 流程幂等管理员引导＋凭据落 0600 仓外文件 | `ce2be6bb` |
| 2 | access seed EPERM | 离线写入器以容器用户 fchown 宿主属主文件 | 写入器固定 root | `ec3ac423` |
| 3 | 边界夹具 498/499/500 缺位 | 生成区间＝1..(目标−基座) | 固定生成 001..TARGET_AGENTS | `ddb84d20` |
| 4 | 复核 198<200 | baseRoleCount 误计其他 seeder 的角色 | 基座仅计模板角色 | `f5cea90a` |
| 5 | compat 重跑 YAML 重复键 | profile 合并不幂等 | 合并前剥离历史块 | `f9f1f158` |
| 6 | agent lane 事件流恒空 | 适配器缺 parseStreamEvent | 实现 stream-json 解析＋D21 回执提取＋result.is_error 判失败 | `ecc187d7` |
| 7 | 并发 spawn 无记录 | sandbox-exec profile 临时文件名碰撞被 finally 删除 | per-invocation UUID | `ecc187d7` |
| 8 | C20 样本 60<100 | 计划数＝waves×lanes 低于合同下限 | max(waves×lanes, floor) 补足波次 | `ecc187d7` |

## 3. 运营事实

- **宿主模型白名单变更（运营侧）**：`kscc -p --model MiniMax-M3` 与 `--model kimi-k2.7-code` 均被网关 403（「模型限制」）；默认路由 `glm-5.3-flash` 实测可用（单并发直连验证 exit 0＋真实答复）。模型切换对 MCP lane 无影响（无模型依赖），agent lane 无已接受基线、不构成基线可比性破坏（D9）。
- **Docker Desktop 两次不稳定**：第一次委托人重启（夜间），第二次后端失联（socket ping 超时）与 nightly#2 中段 crash 窗口吻合。
- **D13 口径变更**：并发档 initialize／C50 首条正确预算重冻，见 [修订记录](../../../../reviews/2026-12-08-p1-78-d13-concurrent-budget-recalibration.md)。

## 4. 证据

| runId | attempts.ndjson（gz） | formal.json | SHA-256（attempts 原文） |
|---|---|---|---|
| `mip-mxdisyvn-…` | [attempts.ndjson.gz](../../../evidence/mip-mxdisyvn-4e5bf69d-2715-41ac-9281-ae3c9b5aa258/attempts.ndjson.gz) | [formal.json](../../../evidence/mip-mxdisyvn-4e5bf69d-2715-41ac-9281-ae3c9b5aa258/formal.json) | `8445e9e10f3c6d5f1d95e6a29961f9d9…`（见 EVIDENCE_SHA256.txt） |
| `mip-mxdlqsoi-…` | [attempts.ndjson.gz](../../../evidence/mip-mxdlqsoi-efa68865-b65c-4476-8b69-fe265e361e1f/attempts.ndjson.gz) | [formal.json](../../../evidence/mip-mxdlqsoi-efa68865-b65c-4476-8b69-fe265e361e1f/formal.json) | 见 EVIDENCE_SHA256.txt |
