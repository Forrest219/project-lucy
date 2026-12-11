# REQ-0246 S2 终稿确权记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0246 多引擎对象名校验与 StarRocks 方言兼容加固 S2 终稿确权记录 |
| 文档类型 | Review（终稿确权记录，非收口记录、非开发授权） |
| 版本 | v1.0（对应 Spec／Plan v1.0 终稿） |
| 撰写日期 | 2026-12-12 |
| 撰写人 | KSXC CLI（整理）；Codex CLI 1.10.1（三轮对抗性评审执行） |
| 委托人 | xingchen |
| 评审对象 | [REQ-0246 Spec v0.1→v1.0](../specs/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-spec.md) · [Plan v0.1→v1.0](../plans/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-plan.md) |
| 评审记录 | [R1](2026-12-11-req0246-adversarial-review-r1.md) · [R2](2026-12-11-req0246-adversarial-review-r2.md) · [R3](2026-12-11-req0246-adversarial-review-r3.md) |
| 证据等级 | 静态只读代码核对＋三轮 Codex CLI 只读对抗性评审；未跑 Docker、未跑真实 MCP、未执行 UAT。静态结论不冒充运行时证据。 |
| 输出位置 | `docs/reviews/2026-12-12-req0246-s2-final-confirmation.md` |

## 1. 结论

| 需求 | 首轮结论 | 处置 | 当前阶段 |
|---|---|---|---|
| `REQ-0246` | **BLOCK**（R1：3 P0／9 P1／8 P2；R2：2 P0／5 P1／10 P2） | R1／R2 全部回写 v0.2／v0.3；R3 终局 **PASS WITH FINDINGS**（0 P0／1 P1／12 P2）并回写 v0.4；v1.0 冻结合同 | **S2｜v1.0 终稿（2026-12-12）**；开发授权（S3）未发 |

**本记录不自行构成开发授权。** 按 [DEVELOPMENT.md「功能闭口与发布取证」](../governance/DEVELOPMENT.md#功能闭口与发布取证)，终稿确权与开发授权（S3）相互独立。本记录确认 Spec／Plan 已达到终稿质量；改运行代码仍须委托人单独发放 S3 授权。

## 2. 评审方法

1. 对照真实代码核对 Spec 的文件、类型、字段、错误码、锁窗口与调用链，而不是只看文档自述。
2. 逐条检查：主路径可用性、fail-closed、单一事实源、多租户隔离、字段暴露 ACL、并发/幂等/回滚、导航 IA、Docker 夹具档位、UAT 可执行性。
3. 只做只读核对；未修改运行代码，未启动容器，未执行 UAT。
4. 三轮均以 `ksxc exec`（Codex CLI 1.10.1 fork，只读沙箱，`approval_policy="never"`）执行，模型 `glm-5.3-flash`。

## 3. 三轮对抗性评审汇总

| 轮次 | 裁决 | 发现 | 主要处置 |
|---|---|---|---|
| R1 | **BLOCK** | 3 P0／9 P1／8 P2 | 补齐 D1 与 `QUERY_BIND_DIALECT_HINT` 组合输出；`knownSchemas` 禁止自污染；方括号/单段/四段边界；缺省 `table:` 阻断；重试收敛；下推守卫顺序；trim 后注入；本地化归因；审计落点；显式回归清单 |
| R2 | **BLOCK** | 2 P0／5 P1／10 P2 | 第五发布入口 `writeSchemaManifestAppend`；`nonAsciiColumns` 与字段暴露求交；`known_schemas` KTX 键名实查；D1 不可 ack 越权；收敛作用域/键/无 turnId 回退；结构化码可达性；`recovery.action` 合并与 `_meta` 镜像 |
| R3（终局） | **PASS WITH FINDINGS** | 0 P0／1 P1／12 P2 | D2 与 D1 的 `knownSchemas` 交叉核对＋SC-02 双反例；五入口窗口改述；mssql 归一与 L1 签名；指纹定义与按键串行化；warning 项形状；StarRocks 回滚开关；SC-10 代码镜像；标识符字符集；错误信封路径；单次发布聚合预算；guidance 文案取齐 |

R3 对 R2 的 2 个 P0 与 5 个 P1 逐条做了源码级可行性复核，确认全部真实闭合（非措辞粉饰）。

## 4. R3 最小集合闭合

| R3 项 | 级别 | 处置 | 落点 |
|---|---|---|---|
| R3-1 D2 与 D1 交叉核对 | P1 | 已回写：三段名／首段∈`knownSchemas` 的两段名不命中 `sqlserver_missing_schema`；SC-02 增加两个反例；消歧“无论文本语言” | Spec D2、SC-02 |
| R3-2 五入口窗口表述 | P2 | 已改述为“各入口发布互斥临界区，先于 open/journal” | Spec D1 |
| R3-3 mssql 归一与 L1 签名 | P2 | 已写死“除 mssql 归一外与 `connectionEngine` 一致；L1 入参改传 conn/engine” | Spec D1、Plan Task 1 |
| R3-4 错误指纹定义 | P2 | 已写死指纹＝方言 subtype 标签，同 subtype 同 turn 合并计数 | Spec D4、SC-04 |
| R3-5 收敛计数器串行化 | P2 | 已写死按 `QuestionBudget` D-24 口径串行化 | Spec D4、SC-04 |
| R3-6 warning 项形状 | P2 | 已声明 append 既有 `{code,file,hint}` 与新增 `{code,message}` 混合形状 | Spec D1 |
| R3-7 StarRocks 回滚开关 | P2 | 已新增 `LUCY_STARROCKS_DIALECT_GATE` 与审计 `starrocks_gate_disabled` | Spec D1、SC-08 |
| R3-8 SC-10 代码镜像行 | P2 | 已把 `mcp-proxy.ts` `staticCoreRuleLines` 纳入双载体 diff 清单 | Spec SC-10 |
| R3-9 标识符字符集 | P2 | 已对齐 `ENABLED_TABLE_NAME_RE` ASCII 语义 | Spec D1、SC-01 |
| R3-10 错误信封路径 | P2 | 已改为 envelope `error.data`／`result.structuredContent` | Spec D2 |
| R3-11 单次发布聚合预算 | P2 | 已在 SC-08 增加多连接冷缓存聚合预算断言 | Spec SC-08 |
| R3-12 guidance 文案取齐 | P2 | 已限定为非 ASCII/空白/特殊符号列名 | Spec D3 |

## 5. 终稿范围与 S3 生效条件

### 5.1 终稿范围

- 本确权覆盖 Spec v1.0 全文与配对 Plan v1.0。
- 两个刚性功能：① SQL Server 五入口两段名缺 `schema` 发布拦截与运行时归因；② StarRocks 暴露列方言提示、中文列名反引号静态校验与运行时自愈（含重试收敛）。
- 验收：SC-01–SC-10；最小充分夹具档位 `lean`。

### 5.2 S3 生效条件（未完成不得开发授权）

1. **样本补采回填**：StarRocks `Unexpected input '('` 3–5 条原始入参与 KTX 编译 SQL；SQL Server 中文 lcid 208 报错原文；KTX MCP 错误信封样本（验证结构化错误号可达性）。结论必须在 S3 开发授权前回填 D2/D4 词表。
2. **KTX 键名实查**：`@kaelio/ktx@0.16.x` 对连接级 `known_schemas` 未知键的容错；不可容忍时回退 `config/known-schemas.yaml`，并写明迁移口径。
3. 若采样推翻现有词表，按变更流程修订 Spec D2/D4 后再进入开发。

### 5.3 明确不在本条出口

- 不改 KTX 源码、不重写 KTX 生成的任意 SQL AST。
- 不自动改写存量 SQL Server 语义 YAML；存量治理另立专项。
- 不支持方括号转义、单段、四段及以上、链接服务器、临时表对象名。
- 不改 WebUI 导航 IA；不新增审计列或 `ReasonCode`。

## 6. 残余风险

| 风险 | 说明 | 缓解 |
|---|---|---|
| 样本未回填 | D2/D4 词表目前为合同假设，未经真实样本验证 | 列为 S3 硬前置；未回填不得开发 |
| KTX 键名未知 | `known_schemas` 可能被 KTX 严格解析拒绝 | 开工前实查；回退 Lucy 侧配置文件 |
| 发布锁内探针延迟 | 首次发布每连接最多 10s 探针，锁内串行 | 60s 缓存＋预算；回滚开关；单次发布聚合预算断言 |
| 归因精度 | 208 文本匹配受本地化/形态影响 | 结构化码优先＋knownSchemas 交叉核对；不可归因样本显式声明 |
| 多租户/并发 | 收敛计数器为进程内 LRU，单实例假设 | 按 D-24 口径串行化；跨身份隔离；单实例边界披露 |
| 运行时证据缺失 | 未执行 Docker／UAT | 终稿确权不等于功能收口；UAT 通过前不得写 S5 |

## 7. 下一步门禁

1. 委托人签署本记录，确认 Spec／Plan v1.0 进入 **S2｜终稿已确权**。
2. 完成 §5.2 两项实查并回填。
3. 委托人单独发放 S3 开发授权；未获授权前禁止改运行代码。
4. 建立 `docs/qa/uat/INDEX.md` 对应 UAT 套件并登记 SC-01–SC-10 追踪。
5. 开发落地后执行隔离 Docker `lean` 栈 UAT；PASS 后方可讨论 S5 功能合同收口；收口不表示可上线。

## 8. 声明

- 本记录是**终稿确权记录**，不是开发授权，也不是功能合同收口。
- 静态评审与三轮对抗性评审不替代运行时证据；UAT 未执行前不得主张功能合同收口。
- 功能合同收口 ≠ UAT 整套无缺口 ≠ 可上线。
- 本记录不改变既有已收口合同（REQ-0196、REQ-030-012 等）的边界；冲突处以各自合同为准。

## 9. 签署

| 角色 | 姓名 | 签署日期 | 备注 |
|---|---|---|---|
| 委托人（确权） |  |  | 签署即确认 Spec／Plan v1.0 进入 S2；不构成 S3 开发授权 |
| 起草／整理 | KSXC CLI | 2026-12-12 | Codex CLI 1.10.1 三轮只读对抗性评审 |
