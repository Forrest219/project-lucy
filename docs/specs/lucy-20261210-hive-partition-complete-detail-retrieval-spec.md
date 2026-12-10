# Hive 分区明细全量取数

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec |
| 版本 | v1.0 |
| 阶段 | S5 |
| 状态 | S5｜开发授权已获得。普通 Hive 固定读视图的 HPT-01–08 已收口（2026-12-10）。目标版本为 v0.41.0。 |
| 收口范围 | Doris 2.0.14 普通 Hive 外部 Parquet 固定视图、纯 MCP 取全与原查询兼容。 [收口记录](../reviews/2026-12-10-req0237-s5-closure-record.md) |
| 目标版本 | v0.41.0 |
| 需求 | [REQ-0237](../backlog/entries/REQ-0237-hive-partition-complete-detail-retrieval.md)，P1 |
| 配对 Plan | [实施计划](../plans/lucy-20261210-hive-partition-complete-detail-retrieval-plan.md) |
| 验收 | [UAT-SUITE-HIVE-PARTITION-UPGRADE](../qa/uat/suites/hive-partition-upgrade/suite.md) |
| 授权边界 | 2026-12-10 委托人授权开发、执行 UAT 并推进至 S5。 |

## 用户任务与变更定性

用户或业务脚本发起一次「取全这些分区的明细」，从纯 MCP 收齐所有匹配且获授权的行，并知道收到多少、有没有取完。累计结果无固定行数上限。普通预览继续保有每次响应的行数和体积控制。

| 能力 | 已有合同与当前缺口 | 定性 |
|---|---|---|
| 指定分区、按页查、提示可能还有更多 | REQ-0221／0222 已交付；单列主键有 `batchHint`，调用者可手动循环，复合键缺提示 | 复用，本条不改 |
| 宽页超出响应体积时，同一位置自动减小批次后继续 | REQ-0221 SC-07 验证用户手动调小后可重试 | 取全路径内自动缩批 |
| 显式取全、稳定续取、组合键、重试去重、统一结束判定 | 已有提示由调用者拼接查询 | 本条新增 |

## 终稿裁决（2026-12-10）

| 项 | 裁决 |
|---|---|
| 发版 | 委托人已裁定纳入 v0.41.0。按 HPT-01–08 正式验收和 S5 收口交付。 |
| 入口 | 新增工具 `lucy_fetch_detail`。`lucy_query` 的名称、参数、返回和权限合同不变。`tools/list` 的允许差异只有这一项新增工具。 |
| 读视图 | 行为合同现在冻结。哪些表格式能证明稳定读视图，只由附录填写。附录允许的结果包括「零种形态」：此时工具对全部来源返回 `unsupported`，单页预览仍走 `lucy_query`。附录不得改协议、状态机或谓词。 |
| 凭据 | 服务端不透明 token。客户端不能从 token 读出键值、过滤或投影。 |
| 存储 | 独立于审计库的 SQLite（WAL）。只保留当前未确认批次的重放副本。 |
| 排序 | 排序键必须非空。比较谓词见「排序谓词」。 |

## 方案选择

| 方案 | 用户体验 | 裁决 |
|---|---|---|
| 继续用单页查询和文档提示 | 已有客户端即可集成，用户承担续取、缩页和核对完成 | 保留为 `lucy_query` 预览 |
| 独立取全工具，Lucy 管理续取语义 | 旧查询字节级兼容；调用方显式换工具 | **采用** |
| 在 `lucy_query` 上增加取全参数 | 旧客户端可能因 schema 变化或误传开关进入新语义 | 不采用 |
| 队列式文件交付 | 另需交付定位、下载权限和保留期限 | 不在本条 |

## 闭口层级

- 层级：功能合同
- 本条承诺：对附录中写成「支持」的 Hive 分区范围，纯 MCP 客户端能用 `lucy_fetch_detail` 连续取得完整明细，累计总量无固定行数上限。附录为空或该形态未支持时，工具拒绝取全并指向原预览。
- 本条出口：SC-01–SC-08。附录没有至少一种「支持」形态时，依赖真实取全的用例保持 BLOCKED；零形态结论只验收「拒绝取全且预览仍可用」。
- 不在本条出口：异步文件交付、导航或页面、直接 Hive 专用连接认证、对附录未支持的活动分区承诺完整结果。
- 上线关系：本条收口不表示可上线。终稿不表示已获开发授权。

## 支持形态附录

Spike 为只读：不改产品代码，不写客户表。对象是客户实际使用的 Doris 外部 Catalog Hive 表，以及本仓库 `detail_dt` 夹具。记录表格式（普通 Hive Parquet／ORC，或 Iceberg／Hudi／Paimon）和实际核验手段。分区名、最大主键、行数相同、FDE 手工标记，都不是稳定读视图。

回填只改本表。开发授权前本表必须有结论；结论可以是零行「支持」。

| 形态 | 读前／读后核验手段 | 结论（支持／不支持） | 证据 |
|---|---|---|---|
| 普通 Hive 外部 Parquet（Docker `detail_dt`，Doris 2.0.14） | DDL 确认 Parquet；同一分区的版本绑定请求返回 5090；没有可核验的冻结机制 | 不支持（本连接与夹具） | [只读取证](../reviews/2026-12-10-req0237-hive-support-shape-spike.md) |
| 普通 Hive 外部 Parquet，HDFS 命名快照的只读导出（OrbStack，Doris 2.0.14） | 专用 Catalog 以无写权限的身份读取隔离导出。核对 HMS 分区位置、文件清单及与命名快照相同的 SHA-256；活动分区增行后两批内容不变。 | 支持（仅已验证的本机夹具；其他来源须证明同样的读视图绑定） | [OrbStack 固定读视图取证](../reviews/2026-12-10-req0237-hive-support-shape-spike.md#orbstack-固定读视图夹具) |
| 普通 Hive 外部 Parquet 直接指向 HDFS `.snapshot` 路径（同一 OrbStack） | HMS 分区位置正确，HDFS 能读取文件；Doris 2.0.14 计划为零个扫描分片。 | 不支持（直接快照路径） | [OrbStack 固定读视图取证](../reviews/2026-12-10-req0237-hive-support-shape-spike.md#orbstack-固定读视图夹具) |
| 当前目标普通 Hive 分区（委托人确认） | 稳定读视图机制尚未获证。目标范围仅普通 Hive。 | 待验证（现场来源） | [同次只读取证](../reviews/2026-12-10-req0237-hive-support-shape-spike.md) |
| Iceberg v2 夹具（`iceberg_detail.detail_dt`，Doris 2.0.14 版本边界锁定） | Spark 写入 3 快照 30,000 行，HMS 元数据核验通过；`iceberg+hms` catalog 连 HMS 失败（`NucleusUserException "JDO"`），`iceberg+hadoop` 回退仍初始化 HMS 客户端（`Failed to connect to Hive Metastore`），读取不可用 | 不支持（2026-12-10 Run 1，反复复现；委托人裁定 Doris 2.0.14 为版本边界，不做升级路线） | [只读取证 §Iceberg 夹具取证](../reviews/2026-12-10-req0237-hive-support-shape-spike.md) · 夹具证据：坚果云 `WIP@坚果云/lucy-scale-init/targets/orbstack-doris-iceberg-version/notes/2026-12-10-evidence.md` |

版本边界补充（2026-12-10 委托人裁定）：Doris 锁定 2.0.14；超过该版本的兼容性修复（例如 2.1+ 的 iceberg 客户端增强）不列入本轮验证。当前有一个在 OrbStack 取证通过的支持形态，现场目标普通 Hive 分区仍待验证。

连接端不能证明目标分区的读视图时，`status=incomplete`，`incompleteReason=unsupported`，并给出继续用 `lucy_query` 做单页预览的动作。已符合现有明细约束的请求继续走原预览。

## 入口合同

`lucy_fetch_detail` 与 `lucy_query` 使用同一连接、来源、字段、行权限和已发布颗粒度。首批明细入口以 REQ-0236 的同形查询为前置：该入口不可用时，本工具也不新开一条规划器。

### 入参

| 字段 | 何时必填 | 类型 | 含义 |
|---|---|---|---|
| `action` | 始终 | `start`／`continue`／`cancel` | 开始、续取、取消 |
| `clientRequestId` | 始终 | 非空字符串，调用方生成 | 幂等键。相同身份下标识同一次取全 |
| `connectionId` | `start` | 字符串 | 与 `lucy_query` 相同 |
| `dimensions` | `start` | `{field}[]` | 投影。不得含未授权字段 |
| `filters` | `start` | 与 `lucy_query` 相同 | 须包含显式分区条件 |
| `resumeToken` | `continue`、`cancel` | 字符串 | 上一回执给出的不透明凭据 |
| `measures` | 禁止 | — | 出现即拒绝。取全是明细，不是聚合 |

`continue`／`cancel` 再带 `dimensions`、`filters` 或 `connectionId` 时，必须与会话绑定完全一致，否则拒绝且不推进。

### 回执

成功和可恢复失败都走工具结果的 `structuredContent`（同时有一段文字说明）。字段：

| 字段 | 类型 | 含义 |
|---|---|---|
| `batchId` | 字符串 | 本批稳定标识。重放同一批时不变 |
| `batchRowCount` | 整数 | 本批行数。失败页为 0，且不增加累计 |
| `cumulativeRowCount` | 整数 | 已提交批的累计行数 |
| `complete` | 布尔 | 仅 `status=complete` 时为 true |
| `status` | `in_progress`／`complete`／`incomplete` | 见状态机 |
| `resumeToken` | 字符串或 null | 下一步凭据。终态为 null |
| `incompleteReason` | 空，或 `unsupported`／`view_changed`／`authorization_changed`／`expired`／`cancelled`／`row_too_wide`／`budget` | 仅 `incomplete` 时有值 |
| `rows` | 行数组 | 本批数据。终态且没有可交付页时为空数组 |

旧客户端不调用本工具时，`tools/list` 以外的 `lucy_query` 行为保持原样。兼容证据沿用 REQ-0221 RCD-F09：先记录未启用本工具的清单，再记录增加 `lucy_fetch_detail` 之后的清单，差异只能是这个工具。

## 状态机

会话状态：`in_progress`、`complete`、`incomplete`。后两者是终态，终态不接受 `continue`。

| 当前 | 事件 | 下一状态 | 结果 |
|---|---|---|---|
| 无会话 | `start`，条件不满足或附录不支持 | `incomplete` | `unsupported`，预览动作 |
| 无会话 | `start`，条件满足 | `in_progress` | 首批或空结果完成 |
| `in_progress` | 相同 `clientRequestId` 且绑定一致的再次 `start` | `in_progress` | 重放当前已提交批，不另开会话 |
| `in_progress` | 相同 `clientRequestId` 但查询绑定不一致 | `in_progress` | 拒绝，状态不变 |
| `in_progress` | `continue`，凭据对应当前批且响应此前丢失 | `in_progress` | 重放同一 `batchId` 与同一行 |
| `in_progress` | `continue`，调用方已提交当前批 | `in_progress` 或 `complete` | 读下一批；读尽且最后一批可交付则 `complete` |
| `in_progress` | `continue` 使用已推进之前的凭据 | `in_progress` | 返回已推进状态，不回退累计 |
| `in_progress` | 读视图或授权范围变化 | `incomplete` | `view_changed` 或 `authorization_changed`。不重放旧页，不把新旧行拼成完整结果 |
| `in_progress` | 凭据过期、`cancel`、单行仍超体积、预算耗尽 | `incomplete` | 对应 `incompleteReason`。已交付页保留在调用方 |
| 终态 | `continue` | 终态 | 拒绝，不新开批次 |

并发的相同 `clientRequestId` 汇合到同一会话、同一当前批。第二个调用等待或直接拿到已提交批，不双写累计。

进度以已提交批次为单位原子推进。提交下一批表示调用方已经保存上一批；服务端此后只保留当前批的重放副本。失败页不增加 `cumulativeRowCount`。

满批必须继续。短批只有在确认返回完整且上游没有截断时才能 `complete`。无法确认时保持 `in_progress` 再核验一次；仍不能确认则 `incomplete`，不得把短批标成完成。空结果在读尽确认后为 `complete`，`cumulativeRowCount=0`。

## 存储、凭据与预算

- 存储：Lucy 数据目录下单独的 SQLite 文件，WAL，不写入审计库。进程重启后从最后一笔已提交批恢复。
- 凭据：128 位随机不透明 token，服务端保存它与身份、授权范围、查询绑定、读视图、批次位置、过期时间的对应关系。日志不打印行值、隐藏字段和未授权来源。
- 每个身份同时最多 2 个 `in_progress` 会话。超过则拒绝新的 `start`，已有会话继续。
- 每个会话只缓存当前批重放体，上限 8 MiB。缩批后仍超过单行体积时 `incompleteReason=row_too_wide`。
- 空闲 15 分钟过期，成功的 `continue` 顺延。过期清会话和重放体。每次 `start`／`continue` 顺带清理该身份的过期会话，进程启动时再清一次。
- 上述三个数字是合同上限。Spike 或实测可以调低，调高须改本 Spec。开始回执的文字里写明有效期。

## 排序谓词

排序键来自已发布、可核实的唯一行标识，单列或组合键均可。每一列必须非空。Doris 2.0.14 将普通 Hive 外表的列统一报告为可空时，仅对已核验的固定读视图，允许以全量无 NULL、无整键重复的校验结果证明资格。校验须绑定该视图版本、分区范围和实际比较表达式。缺少证明、读到 NULL 或整键重复时返回 `unsupported`，视图换版后重新取证。分区内唯一的键，跨分区时把分区键放在排序键前面。业务展示字段不能临时充作唯一键。

字符串比较使用该列上可强制的二进制排序（Doris 侧与 `utf8mb4_bin` 同级的比较）。做不到的类型整表不支持取全。Decimal 按精确小数比较，不转浮点。日期和时间用列的原生类型比较，不先格式化成字符串。读到排序键 NULL 时停止为 `incomplete`，原因按数据违反非空资格处理（`unsupported`），不跳过该行，也不用 NULL 排序继续。

设上一批末键为 `v1…vn`，下一批谓词与 `ORDER BY k1, …, kn` 使用同一比较：

```text
(k1 > v1)
OR (k1 = v1 AND k2 > v2)
OR …
OR (k1 = v1 AND … AND k{n-1} = v{n-1} AND kn > vn)
```

同分区请求保持原分区过滤，再 AND 上述谓词。整键重复视为资格失败，停止取全，避免死循环。行的业务值可以重复，只要唯一键不同就都要交付。

## 用户可见合同

| 动作／结果 | 产品回执 |
|---|---|
| 开始取全 | `action=start`。锁定来源、投影、分区、过滤、授权和读视图。返回首批，或 `unsupported` 与预览动作。 |
| 继续取数 | `action=continue` 加 `resumeToken`。回执含 `batchId`、`batchRowCount`、`cumulativeRowCount`、`status`、下一 `resumeToken`。 |
| 批次太宽、暂时失败、进程重启 | 从最后一笔已提交位置继续。宽页缩小后仍用同一开始位置。单行超限为 `row_too_wide`。 |
| 读视图失效、授权范围变化 | `incomplete`，已交付进度保留在调用方。不得重放旧页，不得拼成完整结果。 |
| 已取完 | `status=complete` 且 `complete=true`。只有读尽且最后一批可交付时成立。 |
| 取消 | `action=cancel`。`incompleteReason=cancelled`。已交付页保留。 |

续取前复核读视图和现行权限。行／列策略走既有查询入口。分页排序不得额外露出隐藏字段。

## 核心流程（伪代码）

```text
lucy_query → 原预览，本工具不参与
lucy_fetch_detail start
  附录不支持或缺少排序键资格 / 无法二进制比较 → incomplete unsupported
  相同 clientRequestId 且绑定一致 → 重放当前批
  绑定不一致 → 拒绝
continue
  校验 token、身份、有效期、绑定、读视图、权限
  视图或权限变化 → incomplete，不重放旧页
  当前批已提交但响应丢失 → 重放同一 batchId
  否则：原过滤 AND 词典序严格后继 → 有界读取
    超体积 → 原位置缩批；单行仍超限 → row_too_wide
    暂时失败 → 位置与累计不变
  原子提交当前批、累计值、下一 token；丢弃更早的重放副本
  读尽且最后一批可交付 → complete
cancel → incomplete cancelled
```

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 手动改查询和重试，无法稳定判断完整 | 通过 `lucy_fetch_detail` 连续取完；不支持时预览仍可用 | ↑ | SC-01–06 | 附录未支持时走原 `lucy_query` |
| P2 治理方 | 维护原有语义和授权 | 使用已发布颗粒度与原授权；取全资格可解释 | ＝ | SC-04／06 | — |
| P3 运维方 | 难区分暂停、失败与完成 | 用追踪号核对 `batchId`、累计和 `status` | ↑ | SC-03／07 | — |
| P4 管理层 | 部分结果易被当作完整 | 只有 `complete=true` 表示读尽 | ↑ | SC-01／02 | — |

补偿路径挂在 SC-06：不支持的来源必须仍能用原预览。

## 验收

| ID | 必做验收 |
|---|---|
| SC-01 | 附录支持的形态上，纯 MCP 取完 20,000 行单分区，再取合计大于 10,000 行的两分区。同范围 Doris 独立有序结果逐行核对键、所选字段和行数。终态 `complete=true`。 |
| SC-02 | 恰好满页、短页、空结果，均以读尽为完成依据。上游明确或疑似截断的短页不得 `complete=true`。普通预览仍保留既有行数上限。 |
| SC-03 | 宽结果跨过 8 MiB 重放上限时自动缩批并取完；单行不可分时 `row_too_wide`。注入响应丢失、相同 `clientRequestId` 并发及进程重启：已提交页重放一致，累计只加一次。 |
| SC-04 | 组合键覆盖同前导键、分区间局部键重复、业务值重复。缺少固定视图非空证明的可空排序键、实际 NULL 或整键重复、无法做二进制比较的类型均返回 `unsupported`。谓词形状与本文展开式一致。仅满足预览条件的来源可继续 `lucy_query`。 |
| SC-05 | 附录中的固定读视图可完成。读视图中途变更、授权缩小、凭据过期、跨身份、篡改查询绑定均给出对应 `incompleteReason`。任何重复请求不泄露先前授权数据，不重放旧页。 |
| SC-06 | 同源预览、带度量查询、分区守卫和旧客户端继续走 `lucy_query`。`tools/list` 差异清单只有 `lucy_fetch_detail`。零支持形态时本条仍须证明预览可用、取全返回 `unsupported`。 |
| SC-07 | 触及会话数、重放体积或 15 分钟有效期时中断并按合同终态结束。未过期的已提交进度可以续取。记录首批时延、缩页次数、失败和完成状态。 |
| SC-08 | 取全记录首批时间、页时和完成时间；同窗比较未取全请求的首响与错误率。问询热路径压测若主张另挂 UAT-MIP（不经 REQ-0236；0236 已 `mip exempt`）。 |

夹具档 `lean`。复用已有 Docker 卷中 20,000 行分区；组合键、宽行和视图变化用隔离小表。依赖真实取全的用例在附录出现「支持」之前记 BLOCKED。[选型](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)

## 交互合同豁免

- 原因：取全与续取通过纯 MCP 入口，不改变用户可见 WebUI 表面。
- 不改变：WebUI 页面与导航。

## Terminology Compliance

This feature follows [Lucy Product Terminology Standard](../../webui/docs/00-product-terminology-standard.md).

New terms:

| 主术语 | 含义 |
|---|---|
| 取全明细 | 对指定范围连续获得全部授权明细。工具名为 `lucy_fetch_detail` |
| 继续取数 | `action=continue`，从已提交位置取下一批，或重放上次未确认的批次 |
| 已取完 | `status=complete` 且 `complete=true`。Lucy 确认该范围读尽，最后一批可交付 |

## Changelog

| 版本 | 变更 |
|---|---|
| v1.0 取证 | 2026-12-10 委托人授权开发和固定视图排序键资格修订；HPT-01–08 验收后进入功能 S5。完整 UAT-MIP 保留在 0.41 发布门禁。 |
| v1.0 | 2026-12-10 委托人授权修订并定稿。锁定独立工具、回执字段、三态状态机、不透明凭据、SQLite WAL、预算上限和组合键展开谓词。稳定读视图改为支持形态附录，Spike 在开发之前，负结果不改协议。移出 v0.41.0。阶段 S1→S2。开发授权未发。 |
| v0.2 草案 | 2026-12-10 初稿。入口、状态存储和读视图可行性均未锁定。 |

## 0.41 黄金题集增量合同（实施中）

2026-12-10 委托人授权以明细 API 黄金题集优化并实施。既有 HPT-01–08 只证明当时声明的固定视图范围；本增量须在集成候选另行验收。

1. `lucy_fetch_detail` 的业务字段准确对应请求投影，按请求顺序保持列名及值。内部排序键、技术计数与授权字段检查不得改变业务结果结构。空结果也须提供可机器读取的列结构，续页保持一致；NULL、空串、精确小数、时间和相同业务值的多条原始记录均保留。
2. 在可核验固定视图与唯一行标识条件下，API-04／05／07／13／19／20 覆盖单分区 1,706 行、双分区 3,411 行、NULL 205 行、词云 14 行及跨万行的 8,458／15,254 行。应逐分区、逐行和按重复次数对账，只有读尽才能 `complete=true`。同一题的来源、过滤和字段保持原业务口径。合成夹具须明确与客户统计的关系。
3. 未具备固定视图或排序键资格时返回可解释的 `unsupported`，原预览仍按 REQ-0124 可用。既有权限、快照变更、重放、限流和失败恢复验收保持有效。对原始 `lucy_query` 的 2,000 行预览需求，须披露实际围栏与可用续取入口，不能把 1,000 行当成全部。
4. 完整取数回执为 `authorization_changed` 时，审计必须标记权限拒绝并保留稳定原因，不能仅因 MCP 传输成功而标记业务成功；其他未完成原因和用户取消应分别如实分类。不得记录续取凭据或原始行。
5. 用户实际来源的固定视图、粒度和权限需根据已授权的本地材料构造等效夹具；无法证明之处单列未验证。不开启客户现场访问。

验收至少覆盖 API-01–20 的每题适用入口，并保留旧 HPT-01–08。先通过 `lucy_query` 验预览，再对取完题通过 `lucy_fetch_detail` 验证每批及终态。需记录锁定 Git／镜像、夹具数据和权限摘要、耗时、逐题回执、Doris 对照与拒绝审计。不得用带度量聚合结果冒充原始明细。合成数据和历史黄金分别记录，不将历史计数视作本地真实行数。

2026-12-10 集成增量复测 **FAIL，未收口**：[逐题证据](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-golden-api-increment/report.md)。API-15 普通预览保留字缺陷仍在；旧合同及权限审计回归待补。

2026-12-11 [OrbStack 黄金题集复测](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-11-golden-api-keyword-retest/report.md)：API-15 本地预览已修复并对账；旧合同及字段权限矩阵仍待在最终候选补齐，增量未收口。
