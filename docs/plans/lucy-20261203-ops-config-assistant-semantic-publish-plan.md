# 配置助手 C1b：语义发布 MCP Plan

| 元数据 | 内容 |
|---|---|
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 状态 | S0｜**仅评审；开发前置未满足则禁止实现** |
| 授权边界 | 未终稿确权；未获开发授权；本文件仅评审 |
| 验收 | [Spec](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md) SC-01–10；[UAT-SUITE-OPS-CA-SEMANTIC-PUBLISH](../qa/uat/suites/ops-config-assistant-semantic-publish/suite.md)；当前 NOT RUN |
| 关联 Spec | [语义发布 Spec](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md) |

## 目标

前置满足后，配置助手经 MCP 整批语义发布；D8 交接与问数装载可证。

## 开工前置

Spec §3 四项同时满足；本条不将「关闭依赖」等同开发授权。

## 评审期

核对 L25-16 W-B／D8／G15 与本 Spec SC 一一对应；跟踪 L25-11 复审与 G30／G31。

## 实施步骤（前置＋开发授权后）

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | 包装 `lucy_ops_semantic_publish`；授权 tools/list 可见性及无 grant 直调拒绝；整批阻断；不外层抢锁 | SC-01、SC-02、SC-05 |
| 2 | D8 批次交接与审计 | SC-03、04、06 |
| 3 | 问数装载与拒绝路径；UAT | SC-07–10 |

## 浏览器验证

不适用：交互合同豁免；套件 faces 仅 mcp；问数装载走 MCP 路径。

## 验收

前置关闭证据＋SC 全绿；前置未关记 BLOCKED，不得假 PASS。**MIP：** 本套件范围不含问数暖态热路径；MCP 功能收口不依赖 UAT-MIP（见 suite-faces 豁免）。若未来主张问数暖态性能，须另挂 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 与可比基线（[baselines](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。本套件仍 NOT RUN。

## 风险

| 风险 | 缓解 |
|---|---|
| 前置未关偷跑实现 | Plan 与 entry 状态行 |
| 半发布 | SC-02 整批 |
| 自死锁 | SC-05 |

## 完成定义

前置关闭证据＋SC 全绿。本条收口不表示可上线。