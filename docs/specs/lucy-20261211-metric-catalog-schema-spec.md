# Lucy v0.42 指标清单核心数据模型与存储契约 Spec（Spec 01）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec（v0.42 指标清单套件 1/4） |
| 稳定 ID | REQ-0240（[需求正文](../backlog/entries/REQ-0240-metric-catalog-schema-and-storage.md)） |
| 版本 | v1.2 |
| 日期 | 2026-12-11 |
| 阶段 | S5 |
| 状态 | S5｜UAT PASS 已收口（2026-12-13；[Build 2 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-13-s5-build2/report.md) · [S5 收口记录](../reviews/2026-12-13-req0240-0241-0242-s5-closure-record.md)；候选 `b62fc065`，R0＋01–24 全 PASS，500/2000 巡检 p95≤150ms，备份恢复与降版保留通过；MIP 按委托人豁免；目标列车 v0.42.0。≠ 可上线；≠ 发布取证） |
| 目标版本 | v0.42.0（P0 核心能力·Wave 1） |
| 配对 Plan | [`lucy-20261211-metric-catalog-schema-plan.md`](../plans/lucy-20261211-metric-catalog-schema-plan.md) |
| 实施主体 | Lucy：内容根 `metrics/` 可选目录 + `webui/shared/metric-schema.ts` 共享契约 + `webui/server/metric-store.ts` 原子存储层。不改 KTX 源码，不写入 `semantic-layer/` |
| 授权边界 | 2026-12-11 委托人发放 Wave 1（01+02）开发授权（S3），并明确要求在独立分支 `feat/v0.50-metric-catalog` 实施与验证、禁止合入 `lucy-v0.41` |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)「Spec 落位规则」「第一性原理：主路径可用性优先」 |
| 与既有 Spec 的关系 | **串联解耦，不吞并、不替代。** 与 `lucy-20261107-question-type-caliber-binding-spec.md`（问法→固定口径路由门禁）正交；继承 `lucy-20261108-concept-registry-ontology-lite-spec.md`（S5.wont）中“不做形式化 KG/OWL、不造第二公式源”的经验，转为面向业务字典与渐进绑表的指标清单资产 |
| 本次优化计划版本 | v0.45.0（仅后继职责分授增量） |
| 本次优化批次 | P0 关联基线；增量以 REQ-0253 为准 |


## v0.45 职责分授后继合同（2026-12-12）

本条 `v0.42.0` 基础范围、原授权及 MC-G 差异编号保留；当前 S4.2 实测返工状态以头部与 Docker 跑次为准。本次仅添加 v0.45.0 计划标签；未来按职责授权的指标读取、普通维护、绑定及认证／废弃／删除，统一由 [REQ-0253 Spec](../specs/lucy-20261212-delegated-metric-maintenance-spec.md) 与 [Plan](../plans/lucy-20261212-delegated-metric-maintenance-plan.md) 承接。0241 基线的 Admin-only 写接口表不是未来职责分授规则，亦未被本次直接改变运行权限。0242 原 MCP 发现仍遵守 Agent 同源 ACL，不用 WebUI 账号职责替代。

后继实现须先补齐本条原存储一致性、字段往返及巡检等相关 MC-G 差异；不得把当前多文件逐次替换当作已实现事务，或用新职责需求替代旧差异收口。后继读投影、跨域移动、预演／幂等／中断恢复的增量验收以 0253 的 SC 为准；基线原 SC 与已有证据不重编号。本段仅登记 v0.45 后继合同，不实施该增量或其 UAT；不替代本条 v0.42 当前跑次。

## 0.42 范围与证据边界（2026-12-12）

- 委托人于 2026-12-12 将 REQ-0240、REQ-0241、REQ-0242 纳入 `v0.42.0`。保留原文件身份与 2026-12-11 独立分支授权历史；REQ-0243 仍为 `v0.50.0` 的 S1 草案，不随本批开发。
- 本次将 `origin/feat/v0.50-metric-catalog`（核对提交 `4405f686`）既有文档导回 `lucy-v0.42`，只对齐范围与合同。实现提交 `817ff773`（Wave 1）、`8b0917d4`（Wave 2）在前序文档导回时仍独立；本轮已将基础代码合入 `lucy-v0.42`，保留后续合同差异与未验收事实。
- 文档导回时的 S3／`NOT RUN` 是历史快照，已由本轮 Docker 实测取代，不得当作现值；分支既有单测与静态门禁仍不替代 UAT。当前 S4.2 与未完成矩阵见[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。
- 测试关联：[套件](../qa/uat/suites/metric-catalog/suite.md) · [用例](../qa/uat/suites/metric-catalog/cases.md) · [夹具](../qa/uat/suites/metric-catalog/fixtures.md)。SC 编号按对应 Spec 分别解释，不跨 Spec 合并为同一编号。
- 共享差异编号与完整性结论见 [2026-12-12 套件完整性审查](../reviews/2026-12-12-metric-spec-suite-completeness-review.md)；`MC-Gxx` 在三份 Spec／Plan 与测试台间共用，不另派同义编号。

## 0.42 代码合流历史（2026-12-12）

基础代码合入 `lucy-v0.42` 时的 S3、原生 Excel 待补及 Mac 锁屏阻塞只描述早期合流历史，已被后续实现与本轮 Docker 前台跑次取代，不得当作现值；原授权、源分支与工程检查见[合流记录](../reviews/2026-12-12-metric-v042-merge-record.md)。当前阶段与实测差异见头部及[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。

## 本轮 Docker UAT 进展（2026-12-12）

规范 golden YAML、nullable 治理输入与 `metric_type/datatype/format` 往返已在真实候选中实测失败（MC-G01／MC-G02）；UAT-MCAT-06 的第二次 rename 故障造成跨域移动半写（与 Spec 02 MC-G03 共用证据）。阶段进入 S4.2；修复后返回 S4.1 复验。证据与测试判定见[本轮跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)；未收口。

## 夹具与验证约定

- 最低充分档：`lean`；选型事实源为 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。普通功能与权限验收使用少量指标/语义层夹具。REQ-0242 巡检性能另设 `scale` 局部性能臂：按合同小批量自建 500 指标＋2000 表元数据，不能用 lean 功能样本推定性能通过；不要求 target-3m／target-10k。
- 复用策略：优先复用本机 Docker compose 已有 named volume；专属小批量夹具在测试目录隔离创建，测后移除。本任务不执行 ensure、seed 或重灌已有数据。
- Compose 显式项目名，使用 `docker compose -f deploy/compose/<file>.yml -p <project>`；一次性用例用 `run --rm`，执行会话结束 `down` 并保留 named volume。

## 闭口层级

- 层级：功能合同
- 本条承诺：定义 Lucy 内容根下独立、可选的 `metrics/<domain>.yaml` 规范、双状态机（治理状态 × 绑表状态）、前后端共享校验契约（`webui/shared/metric-schema.ts`）以及与 `semantic-layer/`、`caliber-bindings/` 的单向软引用边界。
- 本条出口：SC-01–SC-10 自动化单测与夹具验证（含缺失 `metrics/` 目录的零回归验证、`content-layout.ts` 兼容、YAML 原子校验与无 alias 序列化）；`lint:spec-docs` 通过。
- 不在本条出口：WebUI 页面与 API 实现（见 Spec 02）、断链巡检与 MCP 旁路工具（见 Spec 03）、`evals/` 回归桥接与 OSI 导出工具（见 Spec 04）、上线与客户出包。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

New terms:

- Metric Catalog：协议／目录名 `metrics/`，中文主称「指标清单」。面向业务与治理方的结构化指标字典，用于取代散落的 Excel 指标字典并作为渐进式语义绑定入口。
- Metric Item：中文主称「指标条目」。指标清单中的单条指标资产，拥有全局稳定标识 `id`（`<domain>.<name>`）。
- Progressive Table Binding：协议字段 `binding`，中文主称「渐进式表绑定」。指标条目指向 `semantic-layer/` 逻辑源表、已有 `measure` 或 SQL 表达式的单向软引用，支持 `unbound` / `partial` / `bound` 三态演进。
- Metric Governance Status：协议字段 `governance.status`，中文主称「指标治理状态」。取值 `draft`（草稿）/ `certified`（已认证）/ `deprecated`（已废弃）。

Forbidden:

- 把「指标清单」写成「指标平台」「统一计算引擎」「知识图谱」「本体论平台」——本能力不承担离线指标计算或重型本体推理。
- 把 `binding` 简称为「指标绑定」或与「问题类型口径绑定（`caliber_binding`）」混用——后者归 `caliber-bindings/`，管问法路由与查数硬门禁。
- 把 `draft` 状态的指标描述为「已生效口径」或「Agent 已采用」。

落位：实现前在 `webui/docs/00-product-terminology-standard.md` 语义与内容治理分区补录上述词条；所有英文标识（`id`、`name`、`measure_ref`、`default_segments` 等）在 DOM 节点中保持 `translate="no"`。

## 1. 背景与设计原则

企业客户长期使用 Excel 维护业务指标字典，存在三大痛点：与底层物理表脱节、无法被 Data Agent 可靠消费、多人协作无版本留痕。结合 Databricks [Unity Catalog Metric Views](https://docs.databricks.com/aws/en/uc-semantics/metric-views/yaml-reference)、Snowflake Semantic Views 与 [Apache Ossie (OSI)](https://ossie.apache.org/) 的行业收敛模式，Lucy v0.42 采用以下解耦原则：

1. **存储隔离，单向软引用**：指标清单独立落盘于 `<contentRoot>/metrics/<domain>.yaml`，**绝不写入或改写** `semantic-layer/<conn>/<table>.yaml`，不干扰 `ktx sl validate` 与既有语义发布流。
2. **宽进严出，渐进绑表**：允许业务方先录纯文字口径（`unbound` + `draft`）立即替代 Excel；数据工程师后续按需补齐表引用（`bound`）并认证（`certified`）。
3. **单一计算真相源**：已存在于 `semantic-layer/` 的 `measures` 与 `segments` 通过 `measure_ref` / `default_segments` 复用，不重复维护表间 `joins` 与列定义。
4. **模型与平台无关**：核心字段对齐 Databricks Agent Metadata（`display_name`、`synonyms`、`format`）与 Apache Ossie（`datatype`、`expression.sql`、`ai_context`），确保企业口径资产可版本控制、可迁移。

## 2. 目录布局与 `content-layout.ts` 兼容契约

- **权威路径**：`<contentRoot>/metrics/<domain>.yaml`（默认 `<projectRoot>/config/metrics/<domain>.yaml`，遵循 `paths.ts` 的 `LUCY_CONTENT_ROOT` → `ktx.yaml` → `./config` 解析优先级）。
- **可选目录原则**：`metrics/` 不进入 KTX 内容镜像强依赖列表（`CONTENT_DIR_NAMES` 维持 `["semantic-layer", "wiki", "evals", "skills"]` 不变）。当 `metrics/` 目录不存在时，所有读取入口必须返回空清单（`[]`），不得报错或触发降级告警。
- **路径围栏与文件名约束**：
  - `<domain>` 必须匹配 `^[a-z][a-z0-9_-]{0,47}$`，禁止路径穿越（`..`）、绝对路径与 symlink。
  - 文件内的顶层 `domain` 字段必须与文件名 `<domain>.yaml` 严格一致；不一致时加载失败关闭（fail-closed）并报结构化错误。
- **YAML 序列化约束**：遵循 `lucy-20261123-yaml-alias-free-artifacts-spec.md`，禁止输出 YAML anchor/alias，采用确定性字段顺序写入，保证 Git diff 干净可读。

### 2.1 内容生命周期与 Docker 验证边界

- 指标资产属于内容数据，备份范围必须覆盖 `resolveContentPaths` 最终解析出的 `<contentRoot>/metrics/`，不能只打包仓库默认 `config/metrics/`。配置了外置 `LUCY_CONTENT_ROOT` 时，外置指标目录须单独登记并进入同一内容备份清单；通用镜像不承载实例指标资产。
- 恢复后保留完整规范 YAML、稳定 ID、治理状态与绑表状态，按 SC-01 及 SC-07 重读验证。可选目录缺失仍为空清单；格式异常不能被恢复过程静默删字段或改成已认证。
- 回退到不识别指标目录的旧版本时保留原目录与文件，不执行清理或销毁；旧运行时不消费指标不等于资产可丢弃。回升后重新按规范加载。
- 本批只在本机 Docker compose 下验证上述内容生命周期，不据此扩展客户部署形态或宣称交付取证完成。尚无本批备份恢复/回退实测记录。

## 3. YAML v1.0 数据模型（Normative）

```yaml
# config/metrics/sales.yaml
schema_version: "1.0"
domain: sales
display_name: 销售与利润指标

metrics:
  - id: sales.profit_margin          # 全局唯一：`${domain}.${name}`
    name: profit_margin              # /^[a-z][a-z0-9_]{0,63}$/
    display_name: 利润率
    synonyms:
      - 毛利率
      - 销售利润率
    description: 利润总额占销售总额的比例，用于衡量订单与品类的真实盈利水平。
    business_formula: 利润总额 / 销售总额（亏损行不可剔除）
    metric_type: ratio               # additive | ratio | distinct_count | derived | non_additive
    datatype: Decimal                # Decimal | Integer | Float
    format:
      type: percentage               # number | currency | percentage
      decimal_places: 2
      unit: "%"
    ai_context:
      instructions: 凡用户询问“利润率/盈利能力”优先参考本指标。
      caveats:
        - 必须用 SUM(profit) / SUM(sales) 重算，禁止 AVG(profit / sales)。
        - 亏损行（profit < 0）不可过滤。
    governance:
      status: certified              # draft | certified | deprecated
      owner: 财务分析组
      updated_at: "2026-12-11"
      deprecated_reason: null
      replaced_by: null
    binding:
      status: bound                  # unbound | partial | bound
      connection: demo-mysql
      source: superstore_orders      # 逻辑 sourceName，非物理表全路径
      measure_ref: profit_margin     # 优先引用 semantic-layer 已有 measure
      expression:                    # 可选：未建表级 measure 时内联 OSI 风格 SQL
        dialect: ansi_sql            # ansi_sql | mysql | postgres | clickhouse | hive | doris
        sql: SUM(profit) / NULLIF(SUM(sales), 0)
      default_segments:
        - active_rows
      default_time_dimension: order_date
      allowed_dimensions:
        - order_year
        - region
        - category
    verified_queries:
      - question: 去年各区域的利润率分别是多少？
        eval_case_id: superstore/profit_margin_by_region
```

规范 YAML 是完整合同，不是仅供展示的字段清单：`schema_version` 为字符串 `"1.0"`；条目的 `domain` 由所属域文件注入运行时对象，不要求业务方在每条 YAML 重复填写；`metric_type`、`datatype`、`format`、`governance.updated_at` 必须保留。示例中的可空治理字段须可读取并按确定性规则写回，不能被校验器静默丢弃。完整示例作为 SC-01 的 golden fixture 验证加载→保存→重读，而不是只测简化对象。

### 3.1 渐进校验规则（宽进严出）

| 状态组合 | 必填字段 | 校验级别 |
|---|---|---|
| `draft` + `unbound`（Excel 迁移态） | `name`、`display_name`、`domain`、`description`、`governance.owner` | 仅校验语法、标识文法与同域 `name` 唯一性 |
| `partial`（已挂源表草稿） | 上述 + `binding.connection`、`binding.source` | 校验源表字段非空；不强制公式 |
| `bound`（已绑语义） | 上述 + `binding.measure_ref` 或 `binding.expression.sql` 至少一项 | 表达式非空；断链巡检交由 Spec 03 非阻断提示 |
| `certified`（可进 MCP） | 同 `draft` 必填项 + 禁止 `description` 为空；若 `binding.status == bound` 则须满足 `bound` 校验 | 认证前做完整性校验，不阻断既有表发布 |
| `deprecated`（已废弃） | 建议填写 `deprecated_reason` 或 `replaced_by`（有效 `metric.id`） | 不再被 MCP 默认召回 |

### 3.2 共享 Schema 契约（`webui/shared/metric-schema.ts`）与错误码

前后端共享同一份 Zod Schema 与类型导出，禁止前端手写第二套校验规则：

- **字段长度与格式上限**：`domain` 匹配 `^[a-z][a-z0-9_-]{0,47}$`；`name` 匹配 `^[a-z][a-z0-9_]{0,63}$`；`display_name` 1–80 字符；`synonyms` 最多 20 条且每条 1–64 字符（去重去首尾空白）；`description` 1–2000 字符；`business_formula` 0–1000 字符；`ai_context.caveats` 最多 20 条；`verified_queries` 最多 30 条。
- **确定性序列化顺序**：顶层固定 `schema_version` → `domain` → `display_name` → `metrics`；`metrics` 数组按 `name` 字典序升序落盘，单条字段顺序与 §3 规范示例严格一致，禁止输出 `undefined` 与 YAML alias/anchor。
- **结构化错误码**（加载与写盘统一抛出 `MetricStoreError`）：

| 错误码 | 触发场景 | 处理方式 |
|---|---|---|
| `METRIC_PATH_TRAVERSAL` | `domain` 或文件路径越出 `<contentRoot>/metrics/` | fail-closed 拒绝，绝不读写磁盘 |
| `METRIC_SYMLINK_REJECTED` | `metrics/` 目录或其下 YAML 文件为符号链接 | fail-closed 拒绝 |
| `METRIC_YAML_ALIAS_FORBIDDEN` | 源文件含 YAML anchor/alias（`&`/`*`） | 加载报错，拒绝解析 |
| `METRIC_DOMAIN_MISMATCH` | 文件内 `domain` 与文件名 `<domain>.yaml` 不一致 | 加载报错，指出文件名与字段差异 |
| `METRIC_ID_MISMATCH` | 条目 `id !== `${domain}.${name}`` | 校验拒绝（写入前由服务端自动对齐） |
| `METRIC_ID_DUPLICATE` | 同文件或跨文件出现重复 `metric.id` | 加载/新建报错（API 映射 HTTP `409`） |
| `METRIC_SCHEMA_INVALID` | Zod 校验或状态组合校验不通过 | 返回字段级 `issues[]`（API 映射 HTTP `400`） |

### 3.3 与 `config/caliber-bindings/` 的边界

| 维度 | `config/metrics/`（指标清单） | `config/caliber-bindings/`（问题类型口径绑定） |
|---|---|---|
| 核心职责 | 名词/度量资产字典（叫什么、别名、口径、绑哪张表） | 问法/场景路由与 `lucy_query` 硬门禁 |
| 消费方式 | WebUI 字典管理 + Spec 03 旁路只读参考 | `lucy_begin_question` 激活 + Proxy 硬拦截 |
| 关联方式 | 独立演进，提供稳定 `metric.id` | 未来可按需弱引用 `metric.id`，互不强绑 |

## 4. 核心流程（伪代码）

```text
function resolveMetricsDir(contentPaths):
  return path.join(contentPaths.configDir, "metrics")

function loadMetricCatalog(contentPaths):
  dir = resolveMetricsDir(contentPaths)
  if not exists(dir):
    return { domains: [], metrics: [] }     # 零破坏老客户目录

  assertNotSymlink(dir)
  files = listYamlFilesSorted(dir)
  seenIds = new Set()
  catalog = []

  for file in files:
    domainFromFile = stripExt(basename(file))
    assertMatches(domainFromFile, DOMAIN_REGEX)
    assertNotSymlink(file)
    parsed = safeParseYamlNoAliases(readFile(file))
    assert parsed.domain == domainFromFile
    normalized = inheritDomainIntoRuntimeItems(parsed)   # YAML 不重复 domain；先继承再校验
    validateWithSharedSchema(normalized)                 # 全字段往返，禁止静默 strip
    for item in normalized.metrics:
      expectedId = `${parsed.domain}.${item.name}`
      assert item.id == expectedId
      assert not seenIds.has(item.id)
      seenIds.add(item.id)
      catalog.push(item)
  return { domains: collectDomainSummaries(files), metrics: catalog }

function atomicSaveDomainFile(contentPaths, domainDoc):
  validateWithSharedSchema(domainDoc)
  target = resolveInsideMetricsDir(contentPaths, `${domainDoc.domain}.yaml`)
  yamlText = stringifyYamlNoAliasesDeterministic(domainDoc)
  writeTempFileAndRename(target, yamlText)
```

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面。本条只定义共享数据契约与安全存储。
- 不改变：页面路由、导航、按钮、表单、提示与报告查看路径；指标页面由 Spec 02 承担交互合同。

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 纯 MCP 查数走 `lucy_catalog` → `lucy_read_source` → `lucy_query` | 本 Spec 不触碰 MCP 运行时与查询路径，行为完全不变 | ＝ | SC-09（零改动 `webui/server/proxy/`） | — |
| P2 治理方 | 业务指标散落在外部 Excel，无法在内容根按标准格式留存与复用表语义 | 拥有独立、Git 友好、支持渐进绑表的标准 YAML 资产契约，且不干扰 `semantic-layer/` | ↑ | SC-01–SC-06 | — |
| P3 运维方 | 内容根仅含 4 个必选目录与 `caliber-bindings/`；升级时需防目录缺失报错 | `metrics/` 为可选目录，老客户无此目录时启动与 `content-layout.ts` 零报错 | ＝ | SC-07、SC-08 | — |
| P4 管理层 | 缺乏结构化指标口径覆盖度的数据载体 | 具备 `draft/certified/deprecated` 与 `unbound/bound` 双维状态字段作为统计基础 | ↑ | SC-03、SC-05 | — |

## 6. 验收与完成定义（SC-01–SC-10）

基于 Docker lean 环境及 Vitest 单测执行（本 Spec 无 WebUI 页面，免浏览器验证）：

| ID | 断言 | 证据形态 |
|---|---|---|
| SC-01 | §3 完整规范 YAML（含字符串版本、父域继承、治理可空字段、`metric_type/datatype/format` 与更新时间）作为 golden fixture 加载→保存→重读，字段不丢失；同时覆盖 `unbound` 草稿与 `bound` 认证条目 | 单测 |
| SC-02 | `domain` 与文件名不匹配、`id !== ${domain}.${name}`、跨文件/同文件 `id` 重复 → 加载失败关闭 | 单测 |
| SC-03 | `draft + unbound` 仅填 5 项最小字段通过校验；`bound` 缺少 `measure_ref` 且无 `expression.sql` 被拒绝 | 单测 |
| SC-04 | 路径穿越（`../`）、非法 `domain` 字符、`metrics/` 为 symlink → 拒绝读写，不越界写盘 | 单测 |
| SC-05 | YAML 序列化无 anchor/alias，重复保存同对象输出字节级确定性一致 | 单测 |
| SC-06 | 原子写失败（临时文件或 rename 模拟失败）时原 YAML 字节级不变 | 单测 |
| SC-07 | 内容根不存在 `metrics/` 目录时，加载返回空集合且无错误；`content-layout.ts` 既有 4 目录行为零变化；默认/外置内容根备份恢复后完整 YAML 与双状态不丢失，降版保留目录后回升可重读 | 单测 |
| SC-08 | 写入/修改 `metrics/*.yaml` 不触碰 `semantic-layer/` 与 `caliber-bindings/` 任何文件 | 单测 |
| SC-09 | 本 Spec 差分不修改 `webui/server/proxy/` 与 `webui/config/data-qa-instructions.md` | 差分检查 |
| SC-10 | `lint:spec-docs` 通过 | 门禁 |

## 合同差异与本轮实测（2026-12-12）

| GAP | 规范合同 | 当前实现与实测 | 闭合要求 |
|---|---|---|---|
| MC-G01 | §3 `schema_version: "1.0"` 与整份规范示例可读写 | 真实 golden YAML 加载返回 `METRIC_SCHEMA_INVALID`：仅接受数值版本 `1`、条目未继承父域、nullable 治理字段被拒；合法 nullable API 输入实际返回 400（MCAT-02／04） | 以 SC-01 整份 YAML golden fixture 验证；明确实现兼容，禁止静默把已定合同改成当前实现 |
| MC-G02 | 指标类型、数据类型、格式及治理更新时间可往返 | API 创建返回 201，但读回剔除 `metric_type/datatype/format`，已实测失败；`governance.updated_at` 的保留仍须专项复验 | SC-01 全字段往返；配合 Spec 03 的 `lucy_metric_read` 格式透传验收 |

上述 MC-G01／MC-G02 已在本轮实测失败；另有 MCAT-06 第二次 rename 故障后的跨域半写，与 Spec 02 MC-G03 共用恢复验收。详见[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)，修复后复验，不以分支既有单测通过替代。

## 7. 待裁定项（Open Questions）

| 编号 | 问题 | 候选方案 | 裁定结论 |
|---|---|---|---|
| O1 | `config/metrics/` 下空域文件（最后一条指标被删除后）是否自动删除空 `<domain>.yaml`？ | A. 保留空 `metrics: []` 文件（保留 `display_name` 域中文名）；B. 自动删除空文件 | **已裁定＝A**（2026-12-11 随 Wave 1 终稿确权采纳默认 A） |
| O2 | `binding.expression.sql` 阶段一是否做只读 SQL 语法预检？ | A. 仅做非空与长度/禁多语句分号校验，避免绑死方言解析器；B. 接入完整 SQL AST 解析 | **已裁定＝A**（2026-12-11 随 Wave 1 终稿确权采纳默认 A） |

## 8. 变更记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.1 | 2026-12-12 | 纳入 v0.42.0；导回独立分支合同并保持 S3，登记测试台待执行与代码未合流；补齐夹具复用和文档一致性要求 |
| v1.2 | 2026-12-13 | UAT Build 2 PASS 后按测试台收口推进 S5（收口记录已落盘）；头部与全部镜像同批登记，2026-12-12 FAIL 保留不改写 |
| v1.0 | 2026-12-11 | 委托人批准 Wave 1（01+02）零运行时风险管理面方案，明确独立分支验证不合入 `lucy-v0.41`，O1–O2 按默认 A 闭合，推进至 S2 |
| v0.2-draft | 2026-12-11 | 补齐 REQ-0240 与配对 Plan 关联、字段长度上限、确定性序列化顺序、7 项结构化错误码与 O1–O2 待裁定项 |
| v0.1-draft | 2026-12-11 | 初版草案落盘：确立 `config/metrics/<domain>.yaml` 独立可选存储、双状态机、Databricks/OSI 对齐字段及与 `caliber-bindings/` 边界 |
