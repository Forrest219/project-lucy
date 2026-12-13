# REQ-0259 Claude Code 实施工作单

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Handoff / v1.0 |
| 日期 | 2026-12-12 |
| 依据 | 委托人授权起草套件并交 Claude Code 落地，Codex 做 code review |
| 状态 | S4.1：Claude Code实现已交付，Codex工程CR与相关回归通过；目标v0.43.0；Docker/正式UAT/真实宿主待测，暂不重建Docker |
| 合同 | [Spec](../specs/lucy-20261212-inquiry-failure-feedback-spec.md) · [Plan](../plans/lucy-20261212-inquiry-failure-feedback-plan.md) · [UAT](../qa/uat/suites/inquiry-failure-feedback/suite.md) |

## 给 Claude Code 的任务

读取上述合同、AGENTS.md、DEVELOPMENT 和当前工作树状态。完成 REQ-0259 的 Lucy 运行实现、针对性工程回归、逐出口覆盖清单与隔离功能验证。遵循 Spec，不能降低 SC、隐藏必做缺口或修改其他任务状态。当前会话已明示确权定稿、豁免本次终审，并授权此范围开发与本地验收；目标 v0.43.0，按本工作单即可施工，不重复索取相同授权。

1. 先写 `inbox/req0259/implementation-plan.md`：实际基线/dirty 文件、生产出口清单、准备修改的符号/文件、测试与隔离策略；再实施。目录只放脱敏工作材料。
2. 优先新建纯反馈模块，最小改动接线；现有主工作区 `mcp-proxy.ts` 有其他功能在途，禁止 reset/stash、整文件替换或回滚他方 diff。不得修改 KTX 源码、现有凭据、日常客户端设置、导航、ACL 语义、预算额度和并发阈值。
3. 兼容已有 recovery/next_step；正常返回不变；不新增正常路径 IO/工具调用。公开失败文本必须中文，固定模板不回显外部异常。不能靠模糊字符串猜根因，不能全局劫持 ServerResponse。
4. 为分类/安全/兼容/出口覆盖添加有意义测试，按改动运行现有回归。新增 root 测试或命令按治理登记；测试英文断言只改有意变化部分，状态/机器字段断言保留。
5. 把源代码 diff、测试命令/结果、生产出口矩阵、已知限制与未执行项写 `inbox/req0259/implementation-report.md`，交 Codex 审查。不得写“Codex CR 已通过”。暂不提交/推送/合并/tag，避免包含共享工作区他方工作。
6. 本次委托人追加授权开工，**暂不做 Docker 重建**。本轮只实现、工程验证与 Codex CR，不运行镜像构建/demo:upgrade/compose build/up --build 或改动其他运行栈。正式 Docker Day-0/UAT 后置，保留真实宿主三臂必做合同，不以反馈模块测试冒充 UAT；INDEX 保持未执行。

## Codex 审查清单

- 精确分类，不把容量/故障/配置错误说成用户无权；unknown 不编根因。
- 未授权存在性、异常注入、元数据泄漏、发送前撤权/response gate。
- HTTP/RPC/JSON/SSE/null ID/data 非对象/UTF-8/CL-TE；成功数据与续取凭据保持。
- recovery/next_step/retryable/unknown 一致，不偷偷新增重放/预算逃生。
- 出口无遗漏、动态/fallback 同义，正常查数无额外前置或同步 IO。
- 真正执行的工程测试与 UAT 证据、缺口及状态镜像；禁止将 CR 作为 UAT。

审查发现按优先级与行号落 `docs/reviews/2026-12-12-req0259-code-review.md`，交 Claude Code 修复后复审。仅当全部必做 UAT 有证且通过才推进 S5。实际 CLI 接单/实施回执和代码审查记录在发生后补记；本次终稿由委托人明示确权，不再等待 CLI 终审。

## 实际交接状态

2026-12-12 委托人明示：“本次 spec 不用终审，授权定稿交付Claude Code 的开发，计划放在 0.43 版本上线，登记一下 spec”。据此 Spec/Plan 升为 v1.0、登记 S3，需求池与 0.43 范围同步，CLI 终审不再是前置；Claude Code 负责实现，Codex 负责后续实际代码审查，UAT 保持 NOT RUN。

前一轮仅完成工作单与套件登记，没有调用外部 CLI。委托人现追加“授权开工，暂不做 docker 重建”，本轮开始派发 Claude Code 实施并由 Codex 审查；实际 CLI 接单/实施结果在发生后补记。前轮 CLI 终审受自动审批拒绝是历史事实，委托人已取消该终审步骤，不继续等待终审。原本地检查见[套件检查记录](2026-12-12-req0259-suite-review.md)。

## 本次开工回执

Claude Code CLI 已实际接单并产生首批反馈模块、测试和 instructions 增量；Codex 首轮审查发现已记录于[代码审查](2026-12-12-req0259-code-review.md)，正在修正。运行增量已通过校验补丁从共享0.42工作区迁入 `/private/tmp/lucy-v043-inquiry-feedback`（分支 `feat/v043-inquiry-feedback`，基线 `802a6346`），共享工作区保留需求/授权登记，后续实施与工程验证在功能工作树进行。未合入0.42、未操作Docker、未主张UAT通过。

## 工程交付回执

本条运行增量已在上述功能工作树交付，Codex实际审查并推动反例闭环；Claude Code执行了经Codex审阅且dry-run通过的后续修正补丁。见[最终CR](2026-12-12-req0259-code-review.md)与[出口覆盖](2026-12-12-req0259-failure-exit-coverage.md)。33文件498项工程用例按批次复验通过，TypeScript与登记机检通过；NOT RUN的正式UAT保留。未重建Docker，未合入0.42或发布。
