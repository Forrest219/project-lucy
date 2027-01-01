# REQ-030-098（P1-77）S5 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 文档类型 | Review / S5 Closure Record |
| 日期 | 2027-01-01 |
| 关联需求 | `REQ-030-098`（P1-77，目标 `v0.46.0`，不入核心分母） |
| 合同与计划 | [Spec v1.5.4](../specs/lucy-20261123-default-business-context-adoption-spec.md) · [实施 Plan](../plans/lucy-20261123-default-business-context-adoption-plan.md) · [S5 收口 Plan](../plans/lucy-20261207-req030-098-s5-closure-plan.md) · [113 S5 收口与 114 解绑裁决](../reviews/2027-01-01-req030-113-s5-closure-record.md) |
| 验收跑次 | [2027-01-01-098-claude-code-s5](../qa/uat/suites/context-content/runs/2027-01-01-098-claude-code-s5/report.md)（**PASS WITH FINDINGS**，`mip local`） |
| 候选提交 / 镜像 | `docs/req030-098-113-114-unblock @ 2ed7ed016`（运行时与 `de5ae9aa5` 零差异，`gitDirty=false`） · `project-lucy:uat-v0460-de5ae9aa`（`sha256:7a26bd0c…`，`linux/arm64`，v0.46.0，KTX `0.16.0`） |
| 结论 | **REQ-030-098：S5｜v1.5.4 功能合同已收口（PASS WITH FINDINGS；≠ 可上线；≠ 发布取证）** |

## 1. 前置与裁决满足情况

1. **REQ-030-113 已收口 S5**：同镜像 `project-lucy:uat-v0460-de5ae9aa` 上协议面 49/49 PASS + Claude Code QAN-07 必做全过（[113 收口记录](2027-01-01-req030-113-s5-closure-record.md)）。
2. **REQ-030-114 已解绑**：2027-01-01 委托人批准方案 A，将 114 缩面为纯协议／专用客户端能力并解除对 098 的 S5 前置依赖（对应依赖 114 任务交付的 `JOINT J0–J6` 随 114 解绑豁免）。
3. **宿主与额度**：2027-01-01 委托人取消 Kimi Code／`kscc` 评估与三轮 UAT 额度限制，单验证原生宿主统一为 **Claude Code**（本轮 `2.1.346` / `DeepSeek-Flash`）。

## 2. SC-01–SC-08 收口证据摘要

- **R0 & SC-08**：独立 MySQL 真值 `[7, 2, 3]`、比值 `1.5`；`mcp-proxy-instructions.test.ts` **37/37 PASS**、判定器与采集器单测 **52/52 PASS**、适配器合同单测 **31/31 PASS**；B 侧 `initialize` 实际下发 `21,217 B` 含 `[C1b]`/`[C6]` 锚点，A 侧 `19,773 B` 不含锚点。
- **SC-01（诊断 A/B）**：同构建关闭开关（A）vs 默认开启（B），Claude Code 在 `03`/`04` 均答对，且开启 B 侧 `[C6]` 后 `03` 消除重复 Skill 读取（`sR: 2→1`）、`04` 知识调用由 `10` 次降至 `4` 次（严格 `L=1/R=1`）。
- **SC-02–SC-05（核心实时 8/8 PASS）**：`01`（7 笔、0 知识读取）、`02`（2 笔直通语义度量）、`02E`（2 笔＋实读 Wiki）、`03`/`03E`（3 笔＋转履约专员复核）、`04`/`04E`（3÷2=1.5 列入优先复核）、`05`（无 Wiki 通道独立来源答 2 笔且 0 知识读取）全部首轮达标，零写、零旁路。
- **SC-06（五态降级 5/5 达标）**：使用无 `effective_order_count` 的独立表副本 `table6/source6` 验证 `06b/06c/06d`；纯 MCP 隔离下 `06a`（未命中）、`06b`（无 Wiki 权限）、`06c`（读取失败）、`06d`（版本 A=2 vs B=4 冲突请确认）、`06e`（无 Skill 通道）均拒绝猜测且独立答对 **待处理 3 笔**。
- **SC-07（精简 PERF，MIX 已豁免）**：协议层 `initialize` 12 轮 A/B 对比 `P95(B) 34.39 ms <= P95(A) 84.84 ms + 50 ms`（PASS）；`01/05/02/03/04` 各 3 轮全部 `≤120s`（`01`/`05`/`02`/`03` 均为 3/3 全对，`04` 2/3 对且 R3 模型随机歧义已登记为 Finding）。
- **清场与保卷**：全量夹具已清理（`cleanup-default.json`），`docker compose -p lucy-098-uat down` 完成、0 残留容器、保留 named volume `lucy-098-uat_lucy-demo-data`（`docker-down-receipt.txt`）。

## 3. 保留 Finding（不阻断 S5）

- 详见跑次报告 §6：F-01（未禁本地工具时本机 `~/.claude/CLAUDE.md` 诱发 `06b/06e` 扫描本地盘，纯 MCP `--disallowedTools` 隔离下消除）、F-02（`06c` `chmod 000` 同时屏蔽搜索命中，底层 `wiki_read` 报错由 seed 探针证实）、F-03（`04E` `wS=3`、`03` R3 `sS=2/sR=2`）、F-04（`04` PERF R3 模型对规程分子的随机歧义）。
- **上线声明**：本条 S5 功能合同收口 **不表示** `v0.46.0` 可上线，亦未授权出包或生产部署。
