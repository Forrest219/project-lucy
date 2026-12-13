# 原始明细跨 Schema 与原生 Doris 来源路由修复

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec |
| 版本 | v1.2 / 2026-12-12 |
| 阶段 | S5 |
| 状态 | S5｜PASS WITH GAP。跨 schema／native Doris 原始明细保留重复与 NULL；Q08／Q13／FE-09 真实 MCP 通过；API-15 35 列保留字明细可执行；API-20 16 列明细与取全首页取得。4 来源（admin_vip／tblu 历史 DDL、finance／marketingapi unknown）、四视图发布与完整取全为明列 gap；MIP 按委托人不强制。收口记录见 [2026-12-13-req0255-0256-s5-closure-record.md](../reviews/2026-12-13-req0255-0256-s5-closure-record.md)。 |
| 需求 | [REQ-0255](../backlog/entries/REQ-0255-plain-detail-source-routing.md)；目标 v0.42.0；关联 REQ-0244、REQ-0246，不改写既有 scoped 收口证据 |
| 授权边界 | 2026-12-12 委托人授权优化计划及产品／UAT／语义多 Agent 并行推进；本产品线仅修改 Lucy 来源路由及定向测试；续轮按委托人继续优化授权推进，镜像／本地环境／整批运行 UAT 由统筹串行管理，不写客户生效配置。 |
| 配对 Plan | [实施 Plan](../plans/lucy-20261212-plain-detail-source-routing-plan.md) · [三线总 Plan](../plans/lucy-20261212-partition-detail-three-track-remediation-plan.md) |
| 测试台 | [三线联合套件](../qa/uat/suites/partition-detail-three-track/suite.md)，**PASS WITH GAP**；[2026-12-13 S5 重建跑次](../qa/uat/suites/partition-detail-three-track/runs/2026-12-13-s5-rebuild/report.md)；原 Hive 套件保留历史 FAIL，不被本条工程测试覆盖 |
| 证据基线 | `5b6d0237`；[三层分析](../reviews/2026-12-12-v042-failure-causes-and-actions.md)、[47 题矩阵](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/case-matrix.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：已发布、已授权且满足既有单物理来源资格的无度量明细，在同 Catalog 跨 schema 或显式原生 Doris 连接上保留真实原始行、NULL 和完全重复次数，并处理合法保留字列；已满足现有固定读资格的 external Catalog 取全不再因默认 schema 不同而被错误拒绝。
- 本条出口：SC-01–07 定向自动化及后续同候选真实纯 MCP／独立数据库对账；本阶段只实现和验证工程检查，不以 UT 代替 UAT 收口。
- 不在本条出口：取全读视图资产准备及资格放宽、取全状态机／分页协议或 native Doris 取全扩展、DQC 聚合超时、三段字段输入扩展、普通 MySQL／StarRocks 等额外引擎的原始明细支持声明、完整作者工具包及客户升级。
- 上线关系：本条收口不表示可上线；0.42 发布仍受原 47＋20 checklist 约束。

## 问题与最小变更

现有 `readPublishedDorisDetail` 只接管默认库为 `catalog.database` 且物理来源 schema 等于默认 database 的 mysql 协议连接。`hive-1` 的默认 `hive.dw` 与 `dm.*`／`ods.*` 不同，`doris-main` 的默认 `chatbi` 没有外部 Catalog 形式，均未接管。Q08／Q13／FE-09 actual 的上游 GROUP BY 合并重复，API-15 保留 `duplicate AS duplicate` 编译错误。ORC 控制路径已有原始行与引用实现，本条复用它，不添加字符串替换补丁。

新增集中、可单测的来源路由解析，接管资格与目标 schema 不再由“等于默认库”决定：

| 连接配置 | 允许范围 | 行为 |
|---|---|---|
| mysql 协议、默认 `catalog.database`，engine 为既有 mysql／显式 doris | 已发布物理来源在同 Catalog、启用表集合内；允许 schema 与默认库不同 | 在同连接先切换已验证 Catalog，再执行 AST 校验后的 `schema.table` 或匹配 Catalog 的完整来源 SQL |
| mysql 协议、显式 `engine=doris`（含既有 `driver=doris` 归一结果），默认单段 database | 已发布、启用的两段 `schema.table`，允许跨默认库 | SQL 已完整限定 schema，无默认库猜测，不发送外部 Catalog SWITCH |
| 普通 mysql、默认单段 database；或其他引擎／协议 | 不增加支持 | 不接管，保留既有规划路径，不凭端口、连接名或 mysql 协议猜 Doris |
| 已属于受支持 Doris 路径，但来源跨 Catalog、标识符不合法或不在启用集合 | 不可执行 | 返回既有明确未完成错误，不能返回合并后的明细冒充成功 |

外部 Catalog 的旧 mysql 配置是本条保留的既有兼容形态；不要求用户为本次修复先批量更改 engine。原生 Doris 必须有显式引擎证据，不将所有单段默认库的 mysql 连接提升为 Doris。配置中显式其他 engine／非 mysql 协议不进入本条路径。

普通明细仍使用已发布来源读取器：单物理表、无改变成员集合的 SQL／filter／JOIN、无隐藏或类型改写、所有声明物理列与 grain 可验证。存在不支持的计算语义仍沿既有规划，不扩大 raw 支持范围。

## 核心流程（伪代码）

```text
若不是既有 grain_row_projection 或没有已授权 pinned view → 不接管
校验语义工作租约和发布/字段曝光代 → 失效时不发数据库查询
读取 publication covered bytes 得到合资格单物理来源
读取连接快照，并按 engine + wireProtocol + 默认 Catalog 形式识别路由族
  普通单段 MySQL/其他引擎 → 不接管
  已支持路由族 → 标记已接管；其后任何失败均不可回退为分组明细
按严格标识符解析物理来源并核对启用集合
  外部：物理 Catalog 如显式存在必须与连接 Catalog 相同；schema 从物理来源取
  原生：来源必须 schema.table；默认库不得替换已授权 schema
用既有编译桥编译固定来源/字段/过滤/排序/身份限额
引用标识符；仅移除确切的技术 COUNT/GROUP BY 形状
以现有 AST 检查来源、投影、强制行策略谓词、限额
复核租约/发布代 → 绑定连接快照的 host/port/database/Catalog 读取
  外部在同一连接 SWITCH 授权 Catalog；原生不 SWITCH
执行前/后复核租约、行宽及发布代
成功返回现有 execution_adapter；编译/读取失败返回未完成，不返回旧分组结果
```

本条不读取任意模型 SQL，不跳过 source map／ACL／字段曝光，不放宽凭据路径白名单，不修改 KTX 源码。

## 续轮：固定读取全的同 Catalog 路由

`prepareFrozenDorisDetail` 仍把 canonical 物理 schema 限定为连接默认 database：原 API-20 的 `hive-1` 默认 `hive.dw`、真实来源 `rpt.rpt_feed_ad_video_stock`，即使固定读视图资格全部成立，也在源路由阶段直接返回 unsupported。本续轮仅修复同族路由限制，不把普通预览通过当成取全资格通过。

复用 `resolvePlainDorisDetailRoute`，在既有授权 view、冻结 source 配置和 canonical source 之后识别连接；常规来源必须为 `ok + external_catalog`，且物理 schema 与 canonical identity.schema 一致。Catalog 从连接已验证 Catalog 取，schema/table 从精确已启用物理来源取，不再比较默认 schema。native Doris、单段普通 MySQL、其他引擎／协议、跨 Catalog、未启用来源仍不进入本取全路径。

保留现有配置 source、ACL／字段曝光、发布代、强制行策略、HS2 连接与启用表、Metastore／reader／格式／分区、文件 hash／snapshot LOCATION、租约及 previous view 全部检查；没有固定证明时仍 unsupported／view_changed。为保留既有合法主路径，另保留极小旧形态兼容：仅原默认 schema、仍属于支持的 external Catalog 连接族、符合既有 quoteHiveIdentifier 的合法 Unicode／完整一层反引号来源，且与当前精确完整 enabled identity 一致：允许规范去一层合法反引号；两段 schema.table 只补连接已验证 Catalog，三段必须明示同一 Catalog，再逐段精确比较 catalog/schema/table，不作短表名匹配。兼容仅在解析器 physical_source_invalid 或已证明的 source_not_enabled 表示假阴性时进入，并限定原默认 schema；不能绕过真正非等价的未启用源、catalog_mismatch、其他 engine／wire 拒绝，不增加 Unicode／quoted 或表示兼容的跨 schema／native 取全。

分页状态机、资格缓存、keyset／frozen ordinal 以及工具响应形态不变。只新增路由级工程回归；四来源读视图与六项取全的真实 UAT 由统筹后续验收。

## 验收标准

| ID | 自动化及后续运行出口 |
|---|---|
| SC-01 | 同一单物理来源、重复／NULL／DATE／Decimal 样本，外部 Catalog 默认 schema 相同与不同的原始行多重集一致；包括 `hive.dw→dm.*` 和 `hive.dw→ods.*`。 |
| SC-02 | 显式 native Doris、单段默认 `chatbi`，查询已启用 `dm.*` 保留重复；普通 MySQL、其他 engine、协议错配、跨 Catalog 和未启用表不误接管。 |
| SC-03 | 原来源 API-15 的 35 列保留字投影、过滤和排序实际成功；复用现有 AST／quoting，字符串值不被修改。若路由修复后仍有独立编译失败，保留红证再定位。 |
| SC-04 | 强制行策略不能被遗漏或改写，隐藏字段／来源变化／无效 SQL／过量 LIMIT／租约及发布代改变均不能执行不受控读取；同时合法原路径继续可用。 |
| SC-05 | 原 ORC／Parquet 合法普通预览和聚合不回归；0／1／29 个未请求度量及不改变类型的列描述不改变原始行集合；业务聚合不被转成明细。 |
| SC-06 | 接管后的编译、连接快照或执行失败返回既有未完成结果，无可用原始行时不得用成功分组响应替代；执行结果携带实际 adapter 的既有证据。 |
| SC-07 | 已具备既有固定读资格时，legacy mysql／`hive.dw` 到已启用 `rpt.rpt_feed_ad_video_stock` 的取全与同 schema 正控都能准备；仍精确拒绝跨 Catalog、未启用物理源、canonical schema 冲突、native／普通 MySQL／其他协议；HS2、reader、冻结文件／发布与授权失效的负控不因跨 schema 修复而放行。保留旧默认 schema 下合法 Unicode／quoted 精确来源及同一完整 Catalog 身份的 2↔3 段表示，非法引号、未启用、短表名、跨 Catalog／跨 schema 及非支持连接族不得借兼容分支放行。真实 API-20 仍须同候选镜像与独立全量多重集对账。 |

工程验证覆盖解析单测、受控编译＋读取进程测试及现有 AST／读取器回归；真实镜像升级后的 Day-0 首验 Q08、Q13、FE-09 actual、API-15，再进入原 47＋20。完整 UAT-MIP 按发布范围单列，不用定向 UT 宣称完成。

## 最低充分夹具与复用

lean；复用已保留 Docker named volume 和既有 ORC／Parquet 夹具。新增测试使用有限非空合成行，保留原默认库、跨 schema 与 native Doris，包含完全重复和 NULL。工程单测不启 Docker；后续真实进程验证由总 Plan 串行管理 Compose，显式项目名，结束 down 保卷。仅资源不足不重灌，不默认使用万表档。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本条仅修复现有纯 MCP 查询的来源路由，沿用工具、参数、返回载体和用户动作。
- 不改变：WebUI 页面、导航、表单及现有 MCP 工具参数；替代验收为 SC-01–07 的合法主路径、拒绝边界与失败不假成功，真实纯 MCP UAT 仍必须执行。

## 受影响画像

| 画像 | 体验判定 | 依据 |
|---|---|---|
| 问数方 | ↑ | SC-01–03／07：原合法明细不因默认库形式少行或报保留字错误；纯 MCP 无宿主依赖 |
| 治理方 | ↑ | SC-02／04／05：业务 grain 不被迫改成唯一键，已有权限和指标定义保留 |
| 运维方 | ↑ | SC-06：失败不伪装为原始明细成功，既有连接快照及租约继续验证 |
| 管理层 | ＝ | 不新增界面或指标；发布结果仍按 checklist 读取 |

未设计体验下降；若实际实现需要新增拒绝影响现有合法路径，须补同一入口的可用路径并挂 SC，不得只验拒绝。

## Terminology Compliance

This feature follows [Lucy terminology standard](../../webui/docs/00-product-terminology-standard.md).

New terms: 无新增用户可见产品概念。沿用“来源粒度”“原始明细”“预览”“未完成”，不将来源粒度称为主键；不新增导航。内部路由分类仅用于实现与测试，不作为问数方的新操作前置。

## 修订记录

- 2026-12-12 v1.0：依据已提交失败证据建立最小修复合同；初稿待统筹独立复核，运行 UAT 未执行。
- 2026-12-12 v1.0：本会话 Codex 统筹终审通过，补交互豁免与严格引擎边界，按委托人授权转 S3 实施；运行 UAT 后置不代填通过。
- 2026-12-12 v1.0：实现来源路由与已发布编排，48＋22＋64 共 134 项定向工程回归通过；转 S4.1 等统一镜像验收，原题历史 FAIL 保留。

- 2026-12-12 v1.1：续轮发现 API-20 固定取全仍有默认 schema 相等限制，提案复用相同 external Catalog 来源路由并新增 SC-07；本会话 Codex 统筹终审 GO 后实施，首轮 134 项与历史 UAT 结论不改写。
- 2026-12-12 v1.1：统筹按主路径可用性审定保留旧默认 schema 合法 Unicode／quoted 精确来源；不改变共享 resolver，不放宽 Catalog／启用集合／连接族，新增两正控及对应拒绝反例。

- 2026-12-12 v1.2：直接模拟 HEAD 旧来源 guard 证实原默认 schema 的完整 2↔3 段表示可用，sourceMap 不保证固定段数；统筹审阅 GO 后在 full-specific 保留完整 Catalog 身份等价，不改普通明细 resolver，不绕过真实未启用源。

## 首轮工程记录（历史）

[产品线验证回执](../reviews/evidence/2026-12-12-three-track-remediation/product-validation.json)记录模块指纹、命令、环境限制及检查结果。纯路由／编译／读取 48 项、本机 HTTP 行策略／限额 22 项、发布／权限／追踪等 64 项通过；HTTP 回归需本机监听，sandbox 的 EPERM 初始失败保留为环境限制，不记产品失败。Spec／Plan 形态、同步 I/O、术语检查通过。全工作树 tsc 输出指标模块 4 条诊断，没有本条新增模块诊断；该全仓检查不主张通过。

本阶段未构建、升级 Lucy 镜像，也未执行真实数据库原题 UAT；SC-01–07 的运行结论仍待新套件，不能借工程回归倒填通过。


## 续轮 SC-07 工程记录

本会话 Codex 统筹审阅后授权最小运行修复；实现仅改 `prepareFrozenDorisDetail` 的外部 Catalog 来源路由，保留原固定读资格链。新增 32 项 orchestrator 回归，加相关来源路由／固定证明／ordinal／session／配置检查共 75 项通过，结果以[续轮独立回执](../reviews/evidence/2026-12-12-three-track-remediation/product-sc07-validation.json)为准。真实 API-20 与四来源六取全仍须在统一新候选上运行并独立全量对账，当前不主张通过。


### 最后兼容复核：完整物理身份表示

[SC-07 首版 75 项回执](../reviews/evidence/2026-12-12-three-track-remediation/product-sc07-validation.json)保留为历史。最后兼容轮另留[独立回执](../reviews/evidence/2026-12-12-three-track-remediation/product-sc07-canonical-validation.json)，包含旧 HEAD guard 直接模拟、修改前四个表示正控 FAIL 与修改后 90 项定向回归 PASS、完整 WebUI 类型检查 PASS；此前“source_not_enabled 不回绕”仅禁止真正非等价未启用源，不把同一完整 Catalog／schema／table 的 2↔3 段表示当成权限扩大。实际 UAT 仍后置。
