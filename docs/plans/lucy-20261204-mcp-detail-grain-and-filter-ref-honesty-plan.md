# MCP 明细 grain 对齐与过滤值来源引用诚实 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | MCP 明细 grain 对齐与过滤值来源引用诚实 Plan |
| 文档类型 | Plan |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-04 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md) v1.1；[修订记录](../reviews/2026-12-04-req0183-document-revision.md)；初稿本地复现材料 |
| 适用范围 | 配对 Spec 的实施提纲；开发授权已获得 |
| 输出位置 | docs/plans/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-plan.md |
| 稳定 ID | REQ-0183 |
| 状态 | S4｜实现已落地，待验收；开发授权已获得（2026-12-04）；UAT NOT PASS（[isolate lean](../qa/uat/suites/mcp-detail-grain-filter-ref/runs/2026-12-06-cursor-dfr-isolate.md)：PASS 15／BLOCKED 2／PARTIAL 3；G05／G08 仍 BLOCKED） |
| 授权边界 | 终稿已确权；开发授权已获得；允许按本 Plan 改运行代码。UAT 另取证，≠ 可上线 |
| 验收 | SC-G01–SC-G10、SC-F01–SC-F10；测试台 [UAT-SUITE-MCP-DETAIL-FILTER-REF](../qa/uat/suites/mcp-detail-grain-filter-ref/suite.md) |

## 目标

修复两处 MCP 主路径缺陷：同代、可信行标识的 grain 不再因缺 overlay 被拒；结构化过滤值不再进入实际来源或 unresolved。无可信行标识、未暴露 grain 仍须诚实拒绝并给 MCP 诊断，不宣称所有有非空元数据 grain 的表均已可逐行读取。保持 REQ-0124 真明细和 P1-35 三档硬线。

## 开工前置（开发授权后）

1. Spec 终稿确权（Codex CLI 终审或委托人明示确权）。
2. 委托人另发开发授权。
3. 本机／隔离 Docker lean；Public MCP Proxy 可达。按 UAT §夹具备齐可信 fallback／overlay、真无 grain、无主键重复行、隐藏 grain、过滤字面及已知无权来源；缺少夹具须本地补造，不能改成可选。
4. 先冻结现有内容根、已生效定义／索引读取接口、完整来源身份及 grain 依据的取证入口；确认普通 MCP 不新增控制面 RPC。无法取得依据不得猜测“全列唯一”，不得把任意 WebUI 编辑态列表当编译目录。
5. 不改客户现场／腾讯云为必做环境；运行改动与夹具写入须在另获开发授权后执行。

## 实施步骤（开发授权已获得；按序执行）

| 步骤 | 范围／退出条件 | 验证 |
|---|---|---|
| 0 | 记录候选源码／镜像及 dirty digest、KTX 版本、内容根和同代 grain 读取接口；夹具 oracle 与支持／不支持参数边界冻结。接口无证据则保持 BLOCKED，不临时拼裸磁盘回退 | DFR-R0、SC-G03／G09／G10 |
| 1 | grain 解析返回列、来源依据和代次；同代有效 overlay 优先，合法缺失才回退可信编译 grain；全列／未知依据与真无 grain 分开，坏定义不吞异常 | SC-G01／G03／G05／G07／G10 |
| 2 | query／explain 共用纯明细规划；保持 grain 行投影，实际返回行数和值对账；解释不执行。拒绝包含 detail_reason 与仅推荐已授权工具的 next_step | SC-G02／G04／G06／G07／G09 |
| 3 | 对象授权后、上游执行前，按同代暴露快照检查最终 grain／dimensions／技术 count 引用；overlay 与 fallback 及兼容模式均覆盖。无权 grain 不删部分列凑成功，不在拒绝里泄露列名 | SC-G08／G09；G01／G04 合法对照 |
| 4 | 将 extractTables／collectTableRefs 与 unresolved 统一到引用位 walker；不扫描合法结构化值，所有实际来源／口径／行策略／披露消费者使用同一规则；不全局跳过名叫 value 的键 | SC-F04／F05／F07／F10 |
| 5 | 复用 JSON filters 规范化；values、类型与转义不变。公开工具形态不扩展；单测覆盖内部 sl_query／where，公开正例 query／explain 必须真实执行／诊断 | SC-F01–F03、F08–F10 |
| 6 | 在本次候选重跑跨连接／超上限／ACL／行权限／字段暴露／口径绑定硬线与合法对照；不能只贴旧 ESCAPE／SAG PASS | SC-F06 |
| 7 | 先做约 5～10 分钟 Day-0：可信 fallback、实际文本命中、重复行诚实拒绝与合法对照、隐藏 grain 零上游；再补齐全部必做项。长时高频压力仍归 QDS／MIP | 全 SC |
| 8 | 跑次写入本套件 runs；记录每个子臂结果、原始回执与 oracle，不把单测当 MCP UAT；INDEX 仅按证据更新，BLOCKED 必做项不得 PASS | DFR-R0、全部 20 条 SC |

## 文件地图（候选）

| 文件 | 职责 |
|---|---|
| `webui/server/proxy/mcp-proxy.ts` | 同代 grain／纯规划／最终字段检查调用位置、query／explain 一致性与错误披露 |
| `webui/server/proxy/detail-grain.ts` | 从摘要校验的已发布 blob 读取 grain；钉住 ServingGeneration／sourceMap／暴露快照，并在规划与发送前复核 |
| `webui/server/publish-authority.ts` | 复用发布消费证明；新增单来源 executionScope 仅隔离无关 stale gate，不允许用于全目录跨请求缓存复用 |
| `webui/server/proxy/acl.ts` | `extractTables`／`collectTableRefs`／`collectUnresolvedDottedRefs`／`collectCanonicalSourceKeys` 共用引用位规则 |
| `webui/server/proxy/lucy-query-normalization.ts` | 沿用 JSON 兼容形态恢复，保持类型与错误合同 |
| `webui/server/proxy/field-exposure.ts` | 复用最终字段引用校验；不改变授权模型／暴露台账 |
| `webui/server/proxy/source-ambiguity-gate.ts` | 消费 unresolved；一般不改档位合同 |
| `webui/server/hive/source-closure.ts`、现有已生效定义读取路径 | 先只读核实主键／全列投影与代次；若需补 grain 来源依据，只限 Lucy 适配数据，不改 KTX 或另造发布状态 |
| `webui/server/paths.ts` | 复用现有内容根，不写死 sibling 路径 |
| `webui/server/__tests__/mcp-proxy-ux-resilience.test.ts`、字段暴露相关测试 | SC-G；真无 grain／全列重复行／隐藏列／代次对照 |
| `webui/server/__tests__/source-ambiguity-*.test.ts`、规范化相关测试 | 两集合、三内部工具、JSON／values／where 与引用位负控 |
| `docs/qa/uat/suite-faces.json` | strict／mcp 验收面与 MIP 豁免；已在本轮文档修订登记 |

## 浏览器验证

不适用：本条非 WebUI、交互合同豁免；不要求浏览器验证。

## 实施验证记录（2026-12-04）

委托人授权修复本轮四项 CR 发现。已发布定义读取、类型化行策略复核、grain 全量校验、结构化且按身份授权的诊断均已落地；明细规划计入现有语义在途计数，发布排空覆盖到真实 MCP 工作结束。详见[修复记录](../reviews/2026-12-04-req0183-code-remediation.md)。

相关 6 套单测 129/129 通过，定向类型检查通过；全量类型检查在未改动的 `control-tool-channel.test.ts:88` 失败。独立候选镜像 Day-0 的明细、草稿隔离、过滤及 blob 恢复子臂通过，并以直连只读 SQL 对账。[跑次](../qa/uat/suites/mcp-detail-grain-filter-ref/runs/2026-12-04-codex-review-fixes-day0.md)仅为子集，20 SC 的全部必做臂尚未跑齐，UAT NOT PASS；不宣称产品侧修复收口。

## 验收

以 Spec SC-G01–SC-G10、SC-F01–SC-F10 为准；UAT 的 DFR-R0／G01–G10／F01–F10 全部必做。合法请求须实际执行成功并对账过滤结果；错误名消失或 HTTP 200 不算成功。零上游负控须有调用观测。单测仅承担内部采集／类型等断言，不代替 Public MCP 成交。

**MIP：** 注册表中明确豁免的范围为形状／门禁／结果语义，不含问数暖态性能主张。若新增性能收口主张，须另挂 UAT-MIP 对照与可比基线；lean 功能绿不得代称性能绿。文档检查使用既有 `lint:spec-suite`、`lint:terminology`、`lint:ia-boundary`；不新增命令／CI job。

## 风险

| 风险 | 缓解 |
|---|---|
| 元数据全列 grain 被误认唯一行标识 | 默认不作为成功依据；SC-G07 必做重复行拒绝＋可信行标识重复值成交；没有可信行标识的逐行恢复不在本次承诺内 |
| grain 注入越过字段暴露检查 | SC-G08 最终字段复核、零上游、错误不泄密；不能删部分 grain 降粒度 |
| 磁盘草稿／错误内容根与执行代次分裂 | SC-G03／G09／G10；同代接口和主键依据必须取证，失败不换来源 |
| 仅修 unresolved，已知表名字面仍扩大实际来源 | SC-F05／F07 两集合与 ACL／行策略／绑定／披露目标对账 |
| 过滤值豁免过宽、拆掉未知引用硬线 | SC-F04／F06／F10 真引用负控；不全局按 value 键名豁免 |
| 与 REQ-0124「无 grain fail-closed」测试冲突 | 更新夹具：区分「仅无 overlay」与「真无 grain」；SC-G05 保留后者 |
| 误用旧 QDE／ESCAPE PASS 冒充本条 | 新套件独立 INDEX 行；登记≠执行 |

## 完成定义

- 全部 20 条 SC 及子臂在同一具名候选上有可复核证据；必做项 FAIL／BLOCKED 不得用整套 PASS 覆盖。
- G01／G04／G06 与 F01／F02／F07–F09 合法路径成交；G05／G07／G08／G10 正确拒绝，且恢复／替代路径按 G09 如实验证；文档门禁通过不代替上述运行证据。
- ≠ 功能合同收口自动等于可上线；≠ 客户 Hive／Doris 现场已修。

## 修订

| 版本 | 日期 | 内容 |
|---|---|---|
| v1.0 | 2026-12-04 | 终稿确权＋开发授权；进入实施 |
| v1.1 | 2026-12-08 | 对齐 Spec v1.1：步骤 1／SC-G05 的真实 MCP N 臂改判 `row_identity_unproven`，`no_grain` 由单测覆盖（KTX 0.16 零列不可发布）；新增 r2 复测批（G05／G08／G09／G10／F06＋G01／G04／F02 回归）。仅文档修订 |
| v0.2-draft | 2026-12-04 | 按五项审阅意见补齐实施顺序、最终字段校验、可信 grain／残余边界、两集合统一、20 SC 与真实候选取证；仅文档修订 |
