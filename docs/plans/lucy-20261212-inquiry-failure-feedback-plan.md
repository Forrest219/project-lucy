# 数据问询失败解释与恢复指引 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 日期 / 稳定 ID | 2026-12-12 / REQ-0259 |
| 状态 | S5｜UAT PASS WITH FINDINGS 已收口（2026-12-13；[跑次](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/report.md) · [收口记录](../reviews/2026-12-13-req0259-s5-closure-record.md)；候选 `38545b73`；目标 v0.43.0。≠ 可上线；≠ 发布取证） |
| 授权边界 | 2026-12-12 委托人明示定稿、豁免本次终审，授权 Claude Code 开发、Codex 代码审查并指定 v0.43.0；本地隔离 Docker 功能验证属于落地验收，不发布、不改日常身份和导航，无须重复请求同范围授权 |
| 验收 | [Spec](../specs/lucy-20261212-inquiry-failure-feedback-spec.md) SC-01–16；[UAT 套件](../qa/uat/suites/inquiry-failure-feedback/suite.md) 当前 NOT RUN |
| 实施 / 审查 | Claude Code / Codex；[工作单](../reviews/2026-12-12-req0259-claude-code-handoff.md) |
| 目标版本 / 夹具 | v0.43.0；同列车非核心；lean，复用已有 named volume，小批量隔离夹具可自建 |
| 本次执行窗口 | 委托人追加授权开工，暂不做 Docker 重建；本轮由 Claude Code 实现并做本机工程验证，Codex 审查实际 diff；依赖新镜像的 Docker Day-0/正式 UAT 后置，不作产品收口 |

## 目标

按唯一 Spec 交付准确中文失败反馈和 Agent 可消费的兼容恢复信息。先盘点出口与冻结合同，再交 Claude Code 写代码、执行针对性验证，由 Codex 审查实际 diff、推动发现修正并核对证据。实现者不得自行签发代码审查通过或以 CR 冒充 UAT。

## 开工前置

1. 读取 AGENTS.md、DEVELOPMENT、user-personas、术语标准及本套件，记录现行 HEAD 与 dirty 文件清单；共享工作区有其他实施，禁止 reset/stash/清理/覆盖他方变更。
2. 委托人已明示终稿确权并豁免本次 CLI 终审；Spec/本 Plan/现有镜像登记 S3。Claude Code 依据当前会话既有授权开发，Codex 后续审查实际代码；不得把豁免终审扩大为豁免代码审查或 UAT。
3. 先建立出口清单与理由映射。核对 admission、response-gate、authorization-barrier、mcp-proxy、detail-recovery、预算/续查与上游 SSE 转换实际边界，不要求未实施的其他 Spec 作为前置。
4. 通过隔离副本或窄范围补丁管理运行变更，记录交接基线；同文件有他方修改时以最小上下文编辑，若语义冲突则保留双方并向 Codex 回报具体冲突。
5. 夹具按 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) 取最低充分 lean；本任务无规模指标，不启动万表造数或长时间压测。

## 实施步骤

1. **Claude Code：出口盘点。** 列出每个域内失败生产位置、入口/传输/安全字段、现有恢复动作与覆盖用例；识别已关闭连接/通知/长流范围外项。先对照 SC 检查，不能只改四个示例分支。
2. **Claude Code：纯反馈模块。** 实现 typed feedback、精确映射、公开字段白名单、已有恢复投影、保守冲突和固定兜底。禁止根据上游任意字符串猜根因。局部测试包含非对象 data、注入、unknown 和已执行未知状态。
3. **Claude Code：出口接线。** 在原发送与撤权门禁内接入 admission/RPC/可解码 SSE/有界上游失败；保留状态和机器字段、修正长度头。不得全局劫持 ServerResponse、放宽权限或新增正常路径往返。将出口清单逐行关联集成测试。
4. **Claude Code：指导与回归。** 只在基础指导 SOT 与现有静态核心镜像写同义消费规则；验证完整/fallback，保留既有 instructions 预算与正常查询最短路径。
5. **Claude Code：提交审查材料。** 提供基线、精确文件/符号、实际 diff、出口清单、测试命令与结果、遗留缺口、未执行项；不直接 merge/push/tag，不替 Codex 写“CR 通过”。不修改其他功能现值。
6. **Codex：代码审查与复验。** 聚焦权限信息泄漏、载荷兼容、执行状态、恢复矛盾、漏接线、SSE/长度、正常路径回归及测试真实性；发现按优先级带文件行号，交 Claude Code 修正，再审差异并运行相应回归。
7. **功能验证与状态收口。** 本次按委托人限制暂不重建 Docker，仅执行本机工程测试与代码审查；正式 Docker UAT 后置。后续实现进隔离 Docker 后先 Day-0（约 5–10 分钟），再执行本套件全部必做项。Claude Code 真宿主反馈消费单列；缺环境/宿主能力按 BLOCKED 登记，不拿 curl/脚本拼答替代。CODE REVIEW 与 UAT 分列。

## 验收

工程测试按实际改动选择：反馈模块、admission、detail-recovery、MCP ACL/UX/upstream/SSE、question-budget continuation/auto-escape、instructions。使用仓库已有测试入口；新增测试纳入 root registry（如归该门禁），新命令/CI 必须登记测试门禁正文。禁止为旧英文断言保留错误文案，应只更新合同变化涉及的断言，保留机器码/状态断言。

文档检查：每个新 Spec/Plan 严格单文件 `lint-spec-docs`，以及 `lint:spec`、`lint:terminology`、`lint:ia-boundary`、`lint:inventory-stage`、`lint:e2e-ledger`、`lint:uat-verdict`。工作区全仓失败与本条失败分列，不修改他方条目凑绿。

UAT 详见 [cases](../qa/uat/suites/inquiry-failure-feedback/cases.md) 与 [fixtures](../qa/uat/suites/inquiry-failure-feedback/fixtures.md)。所有 case 及子臂都是必做；拟交付执行脚本在落地前不能写成已有命令或 CI。记录请求到回执与宿主最终答复墙钟，前后同一基线；本条不主张性能优化，MIP 豁免仅指无性能 SLA，不免除正常路径额外调用/IO 检查和实际计时。

## 浏览器验证

不适用：无 Lucy WebUI 变更，纯 MCP/CLI 不强制浏览器。SC-15 用本机真实 Claude Code 客户端和 Docker Lucy，禁止用手工粘贴期望反馈替代；若扩大 WebUI 面，先补合同与前台浏览器即时计时。

## 完成定义

- 文档出口：套件可定位、SC 与 UAT 一一映射、委托人定稿/授权记录、三台勾连齐全；工作单已准备，实际接单/运行回执在发生后补记。
- 工程出口：运行实现、针对性测试、出口覆盖清单及 Codex CR 发现闭环；此时 UAT 未全过只能 S4.1/按实测 S4.2，不能 S5。
- 产品出口：SC-01–16 与全部必做臂取得真实证据，INDEX 按跑次判定，Spec/Plan/已有索引同步 S5。可选未来宿主不计本条分母，当前必做项不得改成可选。
- Compose 显式 `docker compose -p <project> -f deploy/compose/<file>.yml`；一次性任务 `run --rm`；结束 `down` 保留 named volume，只有明确弃用才 `down -v`。不得操作他方运行栈或全局 Docker 设置。

## 风险

| 风险 | 应对 |
|---|---|
| 新 feedback 与旧恢复动作冲突 | Spec 唯一投影、SC-11；不另加机器重试协议 |
| 回显原文/未授权对象泄漏 | 可信码与固定模板、负例、发送前撤权；SC-03/10/12 |
| 只接工具调用，握手/入场仍英文 | 出口清单逐行覆盖、真实进程 SC-02/16 |
| 序列化改变 HTTP/SSE、绕过响应门禁 | 原出口内集成、有界处理、UTF-8/CL/TE 与失败注入；SC-12 |
| 宿主只看到英文或不转述 | 可见 text/message 中文、真实宿主三臂 SC-15 |
| 工作区他方变更混入交付 | 基线与文件清单、最小上下文、禁止整文件回滚；差分审查 |

## 落盘清单核对

DEVELOPMENT 第1–23项：同编号路径；核心伪代码；元数据；Plan五类小节；术语/设计四段式；双索引；无新增运行命令或CI（实施新增时再登记）；台账号无；严格机检；功能闭口；无作废状态；非WebUI豁免；先入池；三台/strict面登记；合法与拒绝双向；四画像；无浏览器主张；中文阶段镜像；零导航；Day-0优先；lean及保卷复用。执行结果另存审查记录，不将本清单当运行证据。

## 本次工程交付

实现位于 `/private/tmp/lucy-v043-inquiry-feedback`（`feat/v043-inquiry-feedback`，基线 `802a6346`＋本条diff），未合入0.42。[代码审查](../reviews/2026-12-12-req0259-code-review.md)与[出口覆盖](../reviews/2026-12-12-req0259-failure-exit-coverage.md)已登记；33文件498项工程用例按批次复验通过，TypeScript通过。工程出口完成，正式UAT保持NOT RUN；未重建Docker、未发布。
