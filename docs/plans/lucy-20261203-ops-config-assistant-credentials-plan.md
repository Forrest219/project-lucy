# 配置助手 C3：凭证面 MCP Plan

| 元数据 | 内容 |
|---|---|
| 版本 | v0.4 |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-A |
| 本轮文档授权 | 委托人批准 0.45 第二批套件补齐缺口并终稿确权；仅修订设计与后续验证计划，不发运行开发授权，不实施、不执行 UAT |
| 撰写日期 | 2026-12-03（v0.4 修订：2026-12-25） |
| 状态 | S2｜终稿已确权（v0.4，2026-12-25 二轮源码级独立终审裁决 READY，见[独立终审记录](../reviews/2026-12-25-req0178-s2-independent-review.md)）；设计冻结，未获开发授权；UAT：NOT RUN。 |
| 授权边界 | 2026-12-25 已完成 S2 终稿确权（设计冻结）；未获 S3 运行开发授权；后续实施与 UAT 均须另行授权 |
| 验收 | [Spec](../specs/lucy-20261203-ops-config-assistant-credentials-spec.md) SC-01–17；[UAT-SUITE-OPS-CA-CREDENTIALS](../qa/uat/suites/ops-config-assistant-credentials/suite.md)；当前 NOT RUN |
| 关联 Spec | [凭证面 Spec](../specs/lucy-20261203-ops-config-assistant-credentials-spec.md) |

## 目标

明确委托目标及动作内的普通窄包 Agent／Token 生命周期 MCP 化；高危绑定／凭据转所有者既有 WebUI；§5.2.1 写权三组及原业务路径保留。

## 开工前置（开发授权后）

终稿确权（已完成 S2 v0.4）；委托人 S3 开发授权；Docker lean；0161 §5.2.1 夹具（首次／扩权／失权重授）。先待 `REQ-0251`／`REQ-0177` 落地 `admins.yaml` 顶层保留、统一 `digest`/CAS、`mcp-delegations` 保留 ID 防撞及 `allow.ops` 双轨规范名与 `actions` 白名单；同步在 S3 封堵 `tokens.ts` 普通分支跳过 `runtimeAck`、`agents.ts` 宽包启停/删除 `every` 漏防与 `DELETE .../tokens/:label` 缺失 `dryRun` 三处现网盲区，并接入单轨幂等键映射。Owner WebUI 高危正向与 C3 MCP 负控按 Spec §7.2.2 分列。

## 实施步骤（开发授权后）

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | `lucy_ops_agent_apply` 绑定／启停／个人行限制 | SC-01–03 |
| 2 | 普通委托目标的 `lucy_ops_token_issue` 与共同提交；高危写权转换由 Owner 既有 WebUI 正向执行，C3 MCP 只做高危拒绝负控（Spec §7.2.2） | SC-04–08，入口／证据分别标记 |
| 3 | WebUI 回归；无明文证据；UAT | SC-09–12 |

## 浏览器验证

不适用：本轮无新增 WebUI 交互实施；豁免仅指不改现有页面，后续既定 SC 的浏览器回归仍必做，本次不执行浏览器或 UAT。SC-09 须真实前台浏览器＋即时计时，页面与 API 耗时分列；缺证不得 PASS（见套件环境节）。

## 验收

SC-01–SC-17；CAC-06–08 子项对齐 Spec。**MIP：** 本套件范围不含问数暖态热路径；MCP 功能收口不依赖 UAT-MIP（见 suite-faces 豁免）。若未来主张问数暖态性能，须另挂 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 与可比基线（[baselines](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。本套件仍 NOT RUN。

## 风险

| 风险 | 缓解 |
|---|---|
| 扩权误整钥吊销 | SC-07 原文 |
| 部分失败交明文 | SC-08 |

## 完成定义

SC-01–SC-17 证据齐全。本条收口不表示可上线。

## v0.45.0／P1-A：文档差集与后续实施设计

以 [Spec §7](../specs/lucy-20261203-ops-config-assistant-credentials-spec.md)（v0.4）为新增合同。当前阶段为 **S2 终稿已确权**、UAT `NOT RUN`（原 S0 历史阶段已自 2026-12-25 晋升活跃池主表）；本轮不创建、签发、续期、吊销实际凭据，不改配置或执行 UAT，未获 S3 运行开发授权。

| 核心用户／总纲映射 | Before → After／计划承接 |
|---|---|
| 数据部门 Ops；OPS-02、STORY-04／05 | 仅用Admin/Ops描述凭据管理 → 明确目标及逐动作委托，只管获授普通窄包Agent |
| Explorer；EXP-04、STORY-02／05 | 交接不明确影响范围 → 原人撤权、新合法身份问数、其他人继续可用分别证明 |
| 系统运维；STORY-01／06 | 安装／巡检被推定能发钥匙 → 元数据读、凭据写与技术职责分授 |
| CIO；CIO-03／04 | 高危签发疑似有Admin MCP例外 → Owner既有WebUI处理，账户与MCP撤权分别核对 |

### 增量步骤（独立开发授权后）

| 步骤 | 设计落点 | 后续验收 |
|---|---|---|
| D1 | 引用0177 §8.2.1／0251同一权威扩展与Owner可信创建／撤销路由，冻结目标Agent／完整候选Role／行模板参数／逐动作上限；账户UID不推导Agent，受托Explorer可无站点账户，完整ops grant与委托同时满足 | SC-13／14 |
| D2 | 每次预演与共同提交窗口重读完整角色集；高危MCP拒绝、Owner路径；一次明文与脱敏幂等重放 | SC-14／16 |
| D3 | 离职／交接旧凭据拒绝、新身份成交；普通委托MCP正向。原SC-06–08由Owner既有WebUI执行首次／扩权／失权重授及并发恢复，高危MCP一律负控，合法兼岗／Explorer／单钥不退化 | SC-15／17及原SC-06–09，正负入口分列 |

最低充分档 **lean**，复用既有卷，专属普通／高危目标、独立读者与委托者、小批量并发夹具；水位引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续Day-0先合法新凭据问数与旧凭据拒绝，再补持久化／运行确认／回包丢失／重启；凭据证据全程脱敏。SC-09既有Agent／Token页回归须前台浏览器＋即时计时，与API分列；测试台增量后续另行登记执行。

后续验收先在 `/admin/accounts` 的拟新增 Owner 委托动作建立普通目标上限，再以具完整 ops grant 的纯 MCP Agent 管理普通凭据；撤销和角色转高危使旧预演失效。该 Owner 委托 UI 扩展由0251承载，不能用纯 MCP 豁免替代其浏览器计时。SC-06／07／08分别记录Owner WebUI高危正向回执、对应MCP拒绝、原新凭据验活及无关身份同窗成交，不将MCP拒绝本身当作高危治理成功。本次均不执行。

风险补充：同幂等键重放不能再次返回或重生Token；吊销已落盘不能因后续失败复活；系统运维身份不能通过启停／改绑绕过高危门禁。分别由SC-16、原SC-08、SC-14证明。功能完成仍须SC-01–17实际证据，本轮仅文档校验。
