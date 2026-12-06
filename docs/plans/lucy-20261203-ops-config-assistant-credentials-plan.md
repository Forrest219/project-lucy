# 配置助手 C3：凭证面 MCP Plan

| 元数据 | 内容 |
|---|---|
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 状态 | S0｜**仅评审，不开发** |
| 授权边界 | 未终稿确权；未获开发授权；本文件仅评审 |
| 验收 | [Spec](../specs/lucy-20261203-ops-config-assistant-credentials-spec.md) SC-01–12；[UAT-SUITE-OPS-CA-CREDENTIALS](../qa/uat/suites/ops-config-assistant-credentials/suite.md)；当前 NOT RUN |
| 关联 Spec | [凭证面 Spec](../specs/lucy-20261203-ops-config-assistant-credentials-spec.md) |

## 目标

Agent 绑定与 Token 签发／续期／吊销 MCP 化；§5.2.1 写权三组与 WebUI 回归可证。

## 开工前置（开发授权后）

终稿确权；委托人开发授权；Docker lean；0161 §5.2.1 夹具（首次／扩权／失权重授）。

## 实施步骤（开发授权后）

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | `lucy_ops_agent_apply` 绑定／启停／个人行限制 | SC-01–03 |
| 2 | `lucy_ops_token_issue` 与共同提交／§5.2.1 写权 | SC-04–08 |
| 3 | WebUI 回归；无明文证据；UAT | SC-09–12 |

## 浏览器验证

不适用：交互合同豁免仅指不改现有页面；既定 SC 的浏览器回归仍必做。SC-09 须真实前台浏览器＋即时计时，页面与 API 耗时分列；缺证不得 PASS（见套件环境节）。

## 验收

SC-01–SC-12；CAC-06–08 子项对齐 Spec。**MIP：** 本套件范围不含问数暖态热路径；MCP 功能收口不依赖 UAT-MIP（见 suite-faces 豁免）。若未来主张问数暖态性能，须另挂 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 与可比基线（[baselines](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。本套件仍 NOT RUN。

## 风险

| 风险 | 缓解 |
|---|---|
| 扩权误整钥吊销 | SC-07 原文 |
| 部分失败交明文 | SC-08 |

## 完成定义

SC-01–SC-12 证据齐全。本条收口不表示可上线。