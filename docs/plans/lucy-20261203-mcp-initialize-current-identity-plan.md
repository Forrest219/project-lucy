# MCP initialize 注入 Current Identity Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | MCP initialize 注入 Current Identity Plan |
| 文档类型 | Plan |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261203-mcp-initialize-current-identity-spec.md) v0.1-draft |
| 适用范围 | 配对 Spec 的评审用实施提纲；**暂不开发** |
| 输出位置 | docs/plans/lucy-20261203-mcp-initialize-current-identity-plan.md |
| 稳定 ID | REQ-0179 |
| 状态 | S0｜**仅评审，不开发** |
| 授权边界 | 未终稿确权；未获开发授权；禁止改运行代码 |
| 验收 | SC-01–SC-10；测试台 [UAT-SUITE-MCP-INIT-IDENTITY](../qa/uat/suites/mcp-initialize-current-identity/suite.md) |

## 目标

让问数方在 MCP `initialize` 的 instructions 中看到 `## Current Identity`（Agent 显示名、id、角色列表），完整／基础／integration 指引路径均不丢身份段；不改 ACL 与 WebUI。

## 开工前置（开发授权后）

1. Spec 终稿确权（Codex CLI 终审或委托人明示确权）。
2. 委托人另发开发授权。
3. **integration 夹具必备**；SC-05／MII-05 必做。夹具不可得时该项 BLOCKED，整套不得 PASS。Docker lean；夹具 Agent（有角色＋`description`、无角色；integration workload）。
4. 可触发基础指引降级的测试钩子（既有 `instructionsDecisionTestHooks`）。

## 实施步骤（授权后；本文件不授权执行）

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | 抽出／新增身份段拼装函数，锁定 Spec §2 字段与排序 | SC-02、SC-03、SC-09 |
| 2 | interactive 完整与基础指引均插入该段（Visible Scope 之前） | SC-01、SC-04、SC-09 |
| 3 | integration 静态极简指引同样插入；不改 `tools/list` | SC-05 |
| 4 | 注入关闭与密钥不泄漏；问数主路径冒烟 | SC-06–SC-08 |
| 5 | 回写 `webui/docs/07-mcp-auth-proxy-spec.md` §4.4；跑 UAT | SC-10 |

## 浏览器验证

不适用：本条非 WebUI、交互合同豁免；不要求浏览器验证。

## 验收

以 Spec SC-01–SC-10 为准；UAT 用例 MII-R0／MII-01–10。纯 MCP＋单测取证；证据脱敏禁 Token 原文。开发台状态按 DEVELOPMENT 更新。**MIP：** 本套件范围不含问数暖态热路径；MCP 功能收口不依赖 UAT-MIP（见 suite-faces 豁免）。若未来主张问数暖态性能，须另挂 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 与可比基线（[baselines](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。本套件仍 NOT RUN。

## 风险

| 风险 | 缓解 |
|---|---|
| 只挂完整指引、降级丢身份 | SC-04 强制；共拼装函数 |
| integration 极简路径遗漏 | SC-05；与 REQ-0119 静态路径同改 |
| instructions 膨胀／宿主折叠 | 身份段固定短；宿主折叠不计入本条 FAIL |
| 与 Visible Scope／站点角色混淆 | 段职责分离；SC-07／SC-10 叙事边界 |

## 完成定义

- SC-01–SC-10 均有候选证据；测试台可记结果。
- ≠ 功能合同收口自动等于可上线；≠ WebUI whoami 已交付。
