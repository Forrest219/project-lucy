# 配置助手 C2：授权面 MCP Plan

| 元数据 | 内容 |
|---|---|
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 状态 | S0｜**仅评审，不开发** |
| 授权边界 | 未终稿确权；未获开发授权；本文件仅评审 |
| 验收 | [Spec](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) SC-01–14；[UAT-SUITE-OPS-CA-ACCESS](../qa/uat/suites/ops-config-assistant-access-governance/suite.md)；当前 NOT RUN |
| 关联 Spec | [授权面 Spec](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) |

## 目标

纯 MCP 窄包改授权角色／行策略；宽包与 `allow.ops` 仍 Admin 拒绝；覆盖「MCP 追加 Token 读范围」旅程。

## 开工前置（开发授权后）

终稿确权；委托人开发授权；Docker lean；窄包／宽包夹具；已有问数 Token 热读对照。

## 实施步骤（开发授权后）

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | `lucy_ops_role_apply` 读／预览／提交；窄／宽门禁 | SC-01–06、08 |
| 2 | `lucy_ops_row_policy_apply` | SC-07 |
| 3 | （可选）对象 ACL | SC-12 |
| 4 | WebUI／问数回归；UAT | SC-09–14 |

## 浏览器验证

不适用：交互合同豁免仅指不改现有页面；既定 SC 的浏览器回归仍必做。SC-10 须真实前台浏览器＋即时计时，页面与 API 耗时分列；缺证不得 PASS（见套件环境节）。

## 验收

SC-01–SC-14 证据齐全。**MIP：** 本套件范围不含问数暖态热路径；MCP 功能收口不依赖 UAT-MIP（见 suite-faces 豁免）。若未来主张问数暖态性能，须另挂 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 与可比基线（[baselines](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。本套件仍 NOT RUN。

## 风险

| 风险 | 缓解 |
|---|---|
| 宽包静默写入 | SC-03、SC-04 |
| 并集笛卡尔放大 | SC-06 对照 0170 |

## 完成定义

SC-01–SC-14 证据齐全。本条收口不表示可上线。