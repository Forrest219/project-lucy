# 配置助手 C1a：Wiki 正文 MCP Plan

| 元数据 | 内容 |
|---|---|
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 状态 | S1｜**仅评审，不开发** |
| 授权边界 | 未终稿确权；未获开发授权；本文件仅评审 |
| 验收 | [Spec](../specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md) SC-01–12；[UAT-SUITE-OPS-CA-WIKI](../qa/uat/suites/ops-config-assistant-wiki-content/suite.md)；当前 NOT RUN |
| 关联 Spec | [Wiki 正文 Spec](../specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md) |

## 目标

持 grant 的配置助手经 MCP 完成 Wiki 正文 upload／更新／恢复；WebUI 主路径回归与问数保护可证。

## 开工前置（开发授权后）

1. Spec 终稿确权；委托人开发授权。  
2. 隔离 Docker lean；配置助手与问数对照 Agent。  
3. 可恢复 Wiki 夹具；0161 §5.2.1 写权夹具可验 SC-10。

## 实施步骤（授权后）

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | 登记 `lucy_ops_wiki_content_apply` 至 CONTROL_PLANE_TOOLS；包装 upload／PUT／restore | SC-01–04 |
| 2 | grant 匹配、预览提交、审计 MCP 来源 | SC-02、07、10 |
| 3 | （可选）wiki_access_apply 同波 | SC-05–06 |
| 4 | 问数与 WebUI 回归；UAT 套件 | SC-08–12 |

## 浏览器验证

不适用：交互合同豁免仅指不改现有页面；既定 SC 的浏览器回归仍必做。SC-11 仍须真实前台浏览器＋即时计时，页面与 API 耗时分列；缺证不得 PASS（见 [UAT-SUITE-OPS-CA-WIKI](../qa/uat/suites/ops-config-assistant-wiki-content/suite.md)）。

## 验收

以 Spec SC-01–SC-12 为准；套件 CAW-01–12。证据无明文 Token。**MIP：** 本套件范围不含问数暖态热路径；MCP 功能收口不依赖 UAT-MIP（见 suite-faces 豁免）。若未来主张问数暖态性能，须另挂 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 与可比基线（[baselines](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。本套件仍 NOT RUN。

## 风险

| 风险 | 缓解 |
|---|---|
| 写权按「首次获本工具」误判 | §2.3＋SC-10 钉 §5.2.1 全集 |
| 跨角色拼接 access | SC-06 |
| Wiki 变更误伤问数 | SC-09 |

## 完成定义

SC-01–SC-12 同候选证据；测试台可记结果。开发台状态按 DEVELOPMENT 更新。本条收口不表示可上线。