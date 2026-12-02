# REQ-0119 系统间 MCP 容量／背压 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-29（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261127-integration-mcp-capacity-backpressure-spec.md`](../specs/lucy-20261127-integration-mcp-capacity-backpressure-spec.md)（收口后 **v1.0-r6／S5**） |
| Plan | [`docs/plans/lucy-20261127-integration-mcp-capacity-backpressure-plan.md`](../plans/lucy-20261127-integration-mcp-capacity-backpressure-plan.md) |
| 台账号 | **REQ-0119**（常青需求池；不入核心分母） |
| 层级 | **功能合同** |
| 结论 | **SC-01–SC-13 关闭；测试台 `UAT-SUITE-INTEGRATION-MCP-CAP` 判定 PASS**（冒烟 Findings F1–F5 由高压臂闭合；高压 HP-R0／01／02／03／04／05 全绿）。本条收口**不表示可上线** |
| 授权链 | 终稿确权（2026-11-27）→ 开发授权（委托人 2026-11-28；Auth HEAD `38ad1c19`）→ 冒烟＋高压 UAT（2026-11-28）→ 功能合同收口（2026-11-29） |

## 一、出口矩阵（逐条 SC → 证据落点）

证据等级：本机 vitest＋隔离 Docker demo 纯 MCP（冒烟／高压）。无 CI job、无客户环境——均不在本条出口。高压跑次以 demo **热补丁**实证；源码同批入仓。

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-01 | 通过 | 单测 `admin-agents`／`workload-class`；OpenAPI discoverability；冒烟 IMC 夹具双 class Agent |
| SC-02 | 通过 | UAT 夹具：integration＋interactive 分 Agent／Token；指引／OpenAPI 打标（SC-11 交叉） |
| SC-03 | 通过 | [高压 HP-01](../qa/uat/suites/integration-mcp-capacity/runs/2026-11-28-imc-hp.md)：`peakActive=12=borrowMax`；workload 拒绝；轻工具并发拒绝 |
| SC-04 | 通过 | HP-01／03：borrow 打满窗内 interactive 小查询成交 |
| SC-05 | 通过 | HP-02：流式触顶 `response_too_large`；同窗 interactive 成交（隔离臂 caps=2048，验后恢复默认） |
| SC-06 | 通过 | 实现 `upstream-body-limit`＋proxy 全出口挂钩；单测 `upstream-body-limit`；HP-02 实机触顶 |
| SC-07 | 通过 | integration 豁免问询预算＋影子计数单测；冒烟／高压未见 `question_budget_exhausted` 误拦 integration |
| SC-08 | 通过 | HP-03：T2 混压 ≥60s；t2Success=1，p95≤1.5×T1 |
| SC-09 | 通过 | HP-04：停压＋hold+5s；`activeAfter=0`；E／I 恢复 |
| SC-10 | 通过 | health／mcpCapacity 扩展（冒烟 F 已记；单测 capacity）；用量／影子计数模块落地 |
| SC-11 | 通过 | [`docs/user-guide/integration-mcp-python-java.md`](../user-guide/integration-mcp-python-java.md) |
| SC-12 | 通过 | HP-05：stability-sentinel 全程 PASS |
| SC-13 | 通过 | proxy initialize integration 静态极简路径；冒烟握手臂 |

## 二、状态与镜像

- Spec 阶段 `S3` → **`S5`**（功能合同已收口）；状态行同批改齐（本收口记录为现值锚点）。
- 配套镜像同批更新：Plan、`docs/README.md`、需求池 `docs/backlog/README.md`＋entry、[`docs/governance/e2e-ledger.md`](../governance/e2e-ledger.md)、测试台 [`docs/qa/uat/INDEX.md`](../qa/uat/INDEX.md) 与 [suite.md](../qa/uat/suites/integration-mcp-capacity/suite.md)。

## 三、边界与遗留

- **≠ 可上线**：发布取证、客户环境、Helm／K8s 不在本条出口。
- **HP-F2（观察，不阻塞）**：HP-01 第 13 路重查询偶发 reason 文案 `question_budget_concurrency_exceeded`（与 REQ-0122 容量拒绝 reason 统一命名同源）；轻工具／workload 计数仍证明容量墙。
- **镜像固化**：UAT 以热补丁实证；收口 commit 后建议 `npm run demo:upgrade` 把实现打进 demo 镜像（平滑升级，保留账号／ACL）。未完成镜像固化前，不得把热补丁栈当出包证据。
- 速率护栏（OQ-RATE）、health 探针轻量化（OQ-HEALTHCHECK）仍按 Spec §7 分期／另立。
