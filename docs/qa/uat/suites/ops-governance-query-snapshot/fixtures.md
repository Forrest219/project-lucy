# REQ-0230 夹具与独立真值

> 本文件定义待建夹具；当前未造数、未启动环境、无 UAT 跑次。档位与复用 SOT：[scale-baseline.md §0](../../scale-baseline.md#0-环境档位选型leanscale)；执行约束：[CONVENTIONS.md](../../CONVENTIONS.md)。

## 最低充分档与生命周期

- **lean**：本合同验证源识别、单代绑定与恢复，不要求万表或百万审计行。使用几十项以内、可手工核算的专属种子；不默认执行 scale／target-3m／target-10k ensure。
- 优先复用已有本机 Docker named volume 中的测试底座；冷启动用独立项目／专属数据副本，不能清空正在复用的共享卷。保留原数据卷，显式记录副本来源与数据版本。
- 环境统一通过 `docker compose -p <项目名> -f deploy/compose/<文件>.yml` 管理；一次性容器用 `run --rm`，不裸起长驻容器。
- 本会话结束 `down` 保留卷；仅明确弃用专属测试数据时才清理对应卷，禁止误删共享卷。

## 专属夹具清单

| 代号 | 内容 | 构造／核对 | 清理 |
|---|---|---|---|
| D | 改前与候选镜像、隔离 compose 项目、独立数据副本 | 保存镜像 ID／Git SHA／KTX 版本、MCP 地址、资源和卷映射；不覆盖保留参照镜像标签 | 结束 down，保留用于复查的数据 |
| I | 正式 ops 角色及 Agent／Token；无治理权限身份；合法业务身份 | 用既有 Owner 管理 API 创建并冻结人口清单；测试身份本身须计入真值，不能造完 oracle 再签 Token | 撤销临时 Token，移除专属 Agent／角色 |
| P | Agent 启停分布、可用／吊销 Token、多角色授权与表清单 | 每个实体使用稳定测试 ID；独立登记人口、可用性和预期行集，值有非零差异 | 恢复或删除专属配置 |
| A | 两个固定且不重叠的可区分审计窗口，含连接、查数、问询和表访问种子 | 固定 UTC 边界和日历时区，保存规范种子与逐条预期归类；不靠受测治理查询生成真值 | 只删除专属审计种子，保留脱敏证据 |
| G | 至少三代不同人口／授权／访问真值，旧代并存 | 通过配置版本或合同允许的刷新制造新代；只读检查旧行仍在，保存代 ID 和窗口 | 测后按既有 GC 或专属数据弃用流程处理 |
| F | 物化、绑定、注入／合取断言、上游失败及并发屏障 | 隔离实例可控注入，真实进程执行；保存故障触发／撤销、绑定释放和请求时序，不修改 KTX 源码 | 撤销故障与屏障，核验恢复 |
| B | 非治理业务源、另一连接中的同名源、legacy ops 源、source／connection 别名冲突 | 既有正常查询／拒绝基线与结果 oracle；跨连接同名源须证明无治理物化副作用 | 恢复专属源与启用配置 |

## 治理源名单与覆盖

运行时以当次候选的 `webui/server/ops-evidence/contract.ts` 中 `OPS_EVIDENCE_GOVERNANCE_SOURCE_NAMES` 为遍历入口，保存展开名单及文件版本。本草稿只给当前代码阅读参考，不把下列名单当永久第二份注册表：

| 注册组 | 当前源码展开成员 | 待执行覆盖 |
|---|---|---|
| W1 | `ops_agents`、`ops_tokens`、`ops_agent_activity`、`ops_question_kpi_agents` | 每源合法裸／显式探针、独立结果 oracle |
| W2 | `ops_grant_paths`、`ops_access_paths`、`ops_edge_signals`、`ops_map_nodes`、`ops_map_meta`、`ops_table_adoption` | 每源合法裸／显式探针、独立行集／计数 oracle |
| legacy（回归对照） | `ops_calls`、`ops_call_tables` | 维持旧读路径，不纳入治理快照全集 |

原事故三源 `ops_agents`、`ops_question_kpi_agents`、`ops_table_adoption` 必须各自有冷启动第一请求，不能用其余源先暖机。全集中其余源也须有明确探针与真值；动态注册表增减时，跑次逐源披露覆盖差异，不能静默缩小分母。

## 负控矩阵

| 负控 | 构造 | 期望 |
|---|---|---|
| 字面值误判 | `filters` 字符串、`measures[].expr`、`segments`、`order_by` 中放入 `ops_agents.agent_count` 等点号字面量 | 不得据此推导来源；合法请求仍按正式字段成交，形状不支持时返回既有 `invalid_arguments` |
| 字符串 `OR`/`AND` 注入与括号负控 | `filters: ["ops_agents.status = 'active' OR 1=1"]`、布尔分组括号、子查询括号或注释 | 严格单谓词解析拒绝，返回 `invalid_arguments`（`category="input"`）与结构化筛选重试示例；不得透传绕过快照合取 |
| 合法单谓词与结构化算子正控 | 显式源未限定 `"status = 'active'"`、字符串 `"ops_agents.agent_id in ('a','b')"`、`"ops_agents.role_id is not null"` 及结构化对象 `{field, op:"contains", value}` | 正控保留支持并正常绑定单代快照成交 |
| 非正式载体 | 构造 `where`／`filter`、`joins`／`join`、`having`、`groupBy`／`group_by`、`sort`／`sorts` | 治理解析忽略；既有形状门禁拒绝时保持原错误码，不得改写成 `ops_governance_*` |
| 连接别名冲突与省略 | `connectionId=business` 与 `connection=lucy-ops` 等组合、空白／类型非法，或完全省略连接仅带 `ops_agents.agent_count` | 冲突按 `invalid_arguments`（`category="input"`）拒绝；省略走既有缺连接校验，不得隐式推断 `lucy-ops` |
| 来源别名冲突 | 四个 source 别名互相冲突，或与字段引用冲突 | `ops_governance_source_conflict`（`category="input"`）；按当前会话 profile 动态派生（`data_query_run`／`data_schema_get` 或 `lucy_query`／`lucy_read_source`）最小重试示例 |
| 单源角色禁兜底猜源 | 仅授予 1 个治理源的身份在 `lucy-ops` 上发无 `sourceName` 且无限定前缀请求 | `ops_governance_source_unresolved`（`category="input"`）；禁止 `inferSingleSourceQueryArgs` 兜底 |
| 跨连接同名源 | 另一连接定义同名治理源，请求 `connectionId=lucy-ops` 且 scoped miss | 严格 `(connectionId, sourceName)` 解析；不得全局唯一回退或物化 |
| 未授权防探测与零物化 | 无 `lucy-ops` 权限身份分别查已知治理源与未知源；有连接权无目标源权身份查治理源 | 前者由 Pre-parse ACL 拦截且两类返回完全相同 ACL 错误（不含源名与 `ops_governance_*`）；后者在物化前拦截，SQLite 无新物化行、无 `readerBindings` 副作用 |
| 并发同 `requestId` 绑定 | 两个并发请求复用相同 JSON-RPC `requestId`（如 `1`）命中同一代 | 使用 `${traceId}:${randomUUID()}` 唯一绑定键，先结束请求不得误删在途请求绑定 |
| 读源与内部 `snapshot_id` | 调用 `data_schema_get`／`lucy_read_source` 检查治理源结构；在 measures／dimensions／filters（含字符串）／segments／order_by 任一位引用 `snapshot_id` | 读源不将 `snapshot_id` 暴露为可筛字段；查询引用返回 `ops_governance_snapshot_filter_forbidden`（`category="input"`）且不回显内部 ID |
| 注入／最终断言失败 | 绑定成功后让注入或出站改写后的顶层合取断言失败 | `OPS_EVIDENCE_GOVERNANCE_UNREADY`（`category="governance"`）；绑定释放；后续合法请求成交 |
| 受控失败 vs 真实空 | 物化失败与合法空夹具各一组 | 失败为错误、空为成功 0；`isError`、原因码与审计分类不同 |

## 独立 oracle 规则

1. **配置人口真值**来自测试执行者冻结的配置清单及成功写入回执；Agent、启停、Token 可用状态逐项核算。不要只把另一次带 `sourceName` 的产品结果叫真值。
2. **窗口与分层真值**来自固定审计种子、冻结时点、时区及既有口径定义；用手工可复核的小样本算出期望值，不调用同一治理物化函数生成期望。
3. **授权路径、表采用等真值**按简单专属关系图和表清单手工登记预期节点／边／表集合。可以引用现有正式口径，不能把被测 `buildAccessMap` 或物化输出直接当唯一 oracle。
4. **自身流量污染**：MCP 查询会新增审计。优先固定结束于执行前的窗口，或用测试专属实体过滤并在 oracle 中明确排除本轮探针。默认当前窗口用例须逐次计算允许变化，不能拿两个不同时间的裸／显式数字硬比。
5. 多代必须有值变化且旧行并存，避免恒定种子只证明「两种写法一样错」；同时保存每代 oracle，排除旧值、总和和倍数。
6. oracle 文件可在跑次 `runs/<跑次>/` 落盘脱敏种子、预期行集和算式；无凭据、Token、连接串或客户数据。临时过程文件落 `inbox/`，需要作为正式证据的内容再随跑次登记。

## 性能夹具

UAT-OGQS-09 使用本套 lean 夹具核对真实 MCP 直连耗时／错误率。保留原局部并发及故障注入条件，不依赖系统 MIP 身份与规模夹具。

改前／改后保持同一基线族指纹。无可比数据或真实局部跑次时记 BLOCKED，不拼接不同窗口、客户端或资源的耗时。

## 禁写与证据最小项

不读出或打印 `.ktx/secrets/` 内容，不写生产库，不在报告保存完整 Token／密码。诊断 SQL 只用于隔离测试库及绑定证据，不替代 MCP 被测入口。

每个跑次至少保留：环境指纹、源全集与覆盖矩阵、oracle、冷启动与旧代并存证明、脱敏 MCP 请求／响应、最终绑定诊断、负控矩阵结果、故障时序、恢复请求、MCP 计时表及本套件对照报告。没有执行的项保留 NOT RUN；缺前置的必做臂记 BLOCKED。

## SC-10–13 证据槽

| 增量 SC | 跑次必须保存 |
|---|---|
| SC-10 | 改前／改后同请求、同身份、同夹具指纹；冷空、非空、三代不同数；省略来源首呼时间与绑定诊断 |
| SC-11 | 每种可修复拒绝的回执、请求指纹、同身份重试成交、未授权来源不泄露证据 |
| SC-12 | 受控失败与真实空结果的 `isError`、原因码、审计分类、最终绑定；清表／强制单代／重启不可作为达到真值的手段 |
| SC-13 | 授权治理身份统计、未授权治理与业务源对照、冷暖／错误率／调用数／人工介入 |
