# 配置助手 C1a：Wiki 正文 MCP Plan

| 元数据 | 内容 |
|---|---|
| 版本 | v0.5 |
| 架构对齐 | MCP §1.6 · MCP §4.5 · MCP §6.1 · MCP §6.3 · MCP Phase 0 · AUTH-02 · AUTH-06 · 治理面 §2 · AR-01 · AR-02 · AR-05 · ADJ-004 · ADJ-005 |
| 本次优化计划版本 | v0.45.0（2026-12-21 自 v0.44.0 迁回 v0.45.0；按主干规范从 `origin/main` 开单任务短分支 `feat/req0175-wiki-content-mcp`、PR 回 `main`） |
| 本次优化批次 | 0.45-完整配置助手（原 P1-A） |
| 原 S2 文档授权 | 2026-12-25 委托人批准清理 v0.44.0 注记、对齐 REQ-0251／REQ-0252 并推进 S2 定稿；仅文档维护，不发运行开发授权，不实施、不执行 UAT |
| 评估补遗 | [2026-12-27 收口前评估](../reviews/2026-12-27-ops-governance-recovery-preclosure-assessment.md) · 本次仅修订设计与验收口径，保留历史阶段与证据，不新增运行授权 |
| 撰写日期 | 2026-12-03（v0.5 修订 2026-12-25） |
| 状态 | S5｜功能合同已收口（v0.5）。Wiki 初始读者、正文与访问分授、恢复和独立问数复验。保留 12 月 25 日 CAW-09 失败及本次复测限制。[联合复验](../qa/uat/suites/ops-config-assistant-wiki-content/runs/2026-12-27-unified/report.md)。正式 UAT **PASS** |
| 授权边界 | 2026-12-25 委托人已授予 v0.45.0 梯队 A S3 开发授权（同波纳入 `gov_wiki_access_apply`），已完成实现、CR 与隔离 Docker UAT |
| 验收 | [Spec](../specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md) SC-01–17；[跑次报告](../qa/uat/suites/ops-config-assistant-wiki-content/runs/2026-12-25-req0175-lean/report.md)（15/16 PASS WITH FINDINGS） |
| 关联 Spec | [Wiki 正文 Spec](../specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md) |

## 目标

持 grant 的配置助手经 MCP 完成 Wiki 正文 upload／更新／恢复；与 `REQ-0251` 职责分授及 `REQ-0252` 单一工具注册表对齐；WebUI 主路径回归与问数保护可证。

## 开工前置（开发授权后）

1. 原 S3 授权已明确同波纳入 `gov_wiki_access_apply`，SC-05、SC-06、SC-14 均须验证。
2. 独立开工解耦：若 `REQ-0251` 尚未完成运行时落地，本条可先在 `legacy` 站点模式下按 `allow.ops` 独立运行与验收，不阻塞于 `REQ-0251` 运行时实现（后续 `enforced` 启用时复用同一 `allow.ops` 隔离契约）。
3. 隔离 Docker `lean`（复用已有 named volume）；配置助手与问数对照 Agent。
4. 可恢复 Wiki 夹具；0161 §5.2.1 写权夹具可验 SC-10。

## 实施步骤（授权后）

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | 扩展 `webui/server/ops/ops-grants.ts`（`OpsGrant` 增加 `wiki_keys` / `wiki_path_prefixes` 精确范围字段），同步登记 `gov_wiki_content_apply` 至 `webui/server/mcp/tool-registry.ts`（`CANONICAL_CONTROL_PLANE_TOOLS`）与 `webui/server/ops/control-plane.ts`（`CONTROL_PLANE_TOOLS`，同步 `admin/mcp-tools.ts`）；包装 upload／PUT／restore | SC-01–04、SC-13 |
| 2 | grant 匹配、预览提交、锁内权威复核、与 `REQ-0251` 职责边界隔离、审计 MCP 来源 | SC-02、07、10、15 |
| 3 | `gov_wiki_access_apply` 同波分授 | SC-05–06、SC-14 |
| 4 | 问数与 WebUI 回归；UAT 套件（按主干规范从最新 `origin/main` 开单任务短分支 `feat/req0175-wiki-content-mcp`、PR 回 `main`） | SC-08–12、SC-16–17 |

## 浏览器验证

不适用：本轮无新增 WebUI 交互实施；豁免仅指不改现有页面，后续既定 SC 的浏览器回归仍必做，本次不执行浏览器或 UAT。SC-11 仍须真实前台浏览器＋即时计时，页面与 API 耗时分列；缺证不得 PASS（见 [UAT-SUITE-OPS-CA-WIKI](../qa/uat/suites/ops-config-assistant-wiki-content/suite.md)）。

## 验收

以 Spec SC-01–SC-17 为准；套件 CAW-01–17。证据无明文 Token。**MIP：** 本套件范围不含问数暖态热路径；MCP 功能收口不依赖 UAT-MIP（见 suite-faces 豁免）。若未来主张问数暖态性能，须另挂 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 与可比基线（[baselines](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。原跑次 PASS WITH FINDINGS，12 月 27 日联合复验 PASS。

## 风险

| 风险 | 缓解 |
|---|---|
| 写权按「首次获本工具」误判 | §2.3＋SC-10 钉 §5.2.1 全集 |
| 跨角色拼接 access | SC-06 |
| Wiki 变更误伤问数 | SC-09 |

## 完成定义

SC-01–SC-17 同候选证据；测试台可记结果。开发台状态按 DEVELOPMENT 更新。本条收口不表示可上线。

## v0.45.0／P1-A：文档差集与后续实施设计

原 v0.5 功能合同已收口，历史跑次及不足保留。后续按评估补遗补证，不将旧跑次提升为完整通过。

| 核心用户／总纲映射 | Before → After／计划承接 |
|---|---|
| 数据部门 Ops；OPS-02／04、STORY-03 | 范围二选一、正文／ACL 混淆 → 精确 key／目录段前缀、独立 grant、必要资产维护清单 |
| Explorer；EXP-03／04、STORY-07 | 保存即宣传可用 → 原消费者搜索／复读实际版本并核对业务题，未授权仍拒绝 |
| 系统运维；STORY-01／06 | 同为 Ops 便读业务规程 → 技术身份与 Wiki 正文分授，写失败给真实恢复状态 |
| CIO；CIO-03、STORY-04 | 宽授权责任不清 → 每目标完整 grant、高危所有者复核、兼岗不扩大范围 |

### 原合同增量步骤

| 步骤 | 设计落点 | 后续验收 |
|---|---|---|
| A1 | 冻结 Wiki grant 精确 key／目录段前缀字段、现有规范化助手与安全路径复用；禁止隐式实例级、通配及跨 grant 拼接 | SC-13／14 |
| A2 | 完整目标／expected／ACL 差异绑定确认；锁内重读权限和目标；复用原 Wiki 状态与幂等恢复边界 | SC-15 |
| A3 | 原消费者复读新正文与规则题；只读／正文／ACL 身份正反对照、兼岗与写权转换 | SC-16／17，原SC-08–11 |

最低充分档 **lean**，复用 named volume；自建少量目录、相邻前缀与身份，不重 seed 共享底座；水位引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续 Day-0 先合法目标成交与越界／撤权拒绝，故障恢复后重放；既有 Wiki 页回归前台浏览器＋即时计时，与 API 分列。SC-13–17 按实际覆盖记录，缺证不得预填 PASS。

风险补充：目录字符串前缀碰撞、上传包漏目标、回包丢失造新版本；分别由SC-13、SC-14、SC-15负控处理。本轮文档完成只意味着合同／Plan一致与逐文件校验通过；功能完成仍须SC-01–17实际证据，不以文档校验代替。

## 2026-12-27 评估补遗 · 待验证步骤

1. 保留原 15/16 和 CAW-09 FINDING（FAIL）。按 SC-02–06、13–14 从新建及批量上传分别验证已批准读者、空集合、全体、未批准读者、预设过期、同名路径及合法重试。预演后撤回或换版预设，验证整批零写，已存在文档读者不变。缺预设时请有权人员预建，再由正文作者维护。验证替换、版本恢复与单独改读者的最终可见范围。
2. CAW-09 在第一笔 Wiki 变更**之前**记录独立业务身份、工具集合、查询结果和授权范围。执行正文与访问变更后再用同身份复问并比对独立参考值。两次变更后读取、目录可见或仅更换夹具均不足。
3. CAW-11/16 真实前台执行上传、编辑保存、恢复和访问保存，页面与 API 耗时分列。获授消费者复读后回答规则题与无关事实题，另验未授权拒绝，记录人工确认点。按钮可见和文本标记仅作辅助证据。
4. CAW-10/17 加入失去全部有效写权后重授、旧凭证拒绝和新凭证可用。CAW-15 分别注入预演后撤权、写入失败、运行确认失败、回包丢失和真实进程重启。逐项核对零未授权写、原操作终态、仅一次效果与恢复后的合法任务。仅补缺证分支，不改原始报告。
