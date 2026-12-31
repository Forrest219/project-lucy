# 全局 UAT 模拟数据规模基线（Scale Baseline）

| 元数据 | 内容 |
|---|---|
| 定位 | 全仓运行资源与测试夹具选型依据。各档下限仅约束明确选用该档的用例。套件 `fixtures.md` 引用本文件并说明业务样本。 |
| 生效日期 | 2026-11-23（委托人确认口径：500 Agent／200 正式角色／2000 表／300 Wiki／100 Skill） |
| 状态 | 生效中；**Agent／角色／启用表等主硬门不得降低**；提高须更新本文件并在 INDEX 当次跑次注明。2026-12-09 委托人裁定：前台配置面类套件以 Agent×表数为主验收，追踪行改为旁证 WARN（见「产品主验收与夹具旁证」） |
| 判定属性 | 基线是「开跑前置＋造数目标」，不是 UAT 结果；结果判定仍以各套件 `cases.md` 与 INDEX 为准；套件可声明哪些维度为本套件主硬门、哪些为旁证 |
| 自动化断言 | 仓库 `scripts/uat/check-uat-scale-baseline.mjs`（只读 COUNT，退出码 0＝达标） |
| 既有标定 | 与 [`suites/roles-agent-concurrency-scale/fixtures.md`](suites/roles-agent-concurrency-scale/fixtures.md) 冻结向量、[`suites/large-schema-ingestion/fixtures.md`](suites/large-schema-ingestion/fixtures.md) 规模下限**同口径对齐**，不另立第二套 |
| 环境档位 | 本机 Docker／OrbStack 有 **四档**（lean／scale／target-3m／target-10k），开跑前按**最低充分档**选型；见 §0 |

<a id="0-环境档位选型leanscale"></a>

## 0. 环境档位选型（lean／scale／target-3m／target-10k）

<a id="new-contracts"></a>
### 新 Spec 如何选型（2026-12-31 委托人确认）

**普通功能默认 `2C/4Gi`、`lean`，按需自建少量数据或复用已有卷。** 最低运行配置取自腾讯云 Linux 单实例的 Lucy 容器配额。日常验证使用本机 Compose，不要求接入腾讯云。新 Spec、配对 Plan 与 UAT `fixtures.md` 共用同一选型。在途合同、历史跑次和发布门禁保持原判据。旧合同只引用 §1.3 或 §1.4 且未另定资源时，沿用原 `2C/4Gi` 门禁。新合同不继承历史 `2C/2Gi` 独立补测或整套规模要求。

| 要验证的任务 | 运行资源 | 数据与判定 |
|---|---|---|
| 普通功能、正确性和恢复 | 最低配置 `2C/4Gi` | `lean` 或最小专用样本。验证合法任务、拒绝与恢复，保留适用的真实前台、纯 MCP 和 MIP 要求。无需额外规模检查或豁免。 |
| 依赖数据量的边界或故障 | 默认仍为 `2C/4Gi` | 只补触发维度。复现所需规模和并发必须保留，记录与现场的差异。只测某个维度时不得宣称整个规模档通过。 |
| 性能、容量或特定压力测试 | 按目标选档。验证最低配置性能仍用 `2C/4Gi`，专项高配建议 `4C/8Gi` 起，极限容量可按需用 `8C/16Gi` 或以上 | 按负载选择夹具，写清触发原因、并发或数据量、时长和通过条件。高配结果单列，不能替代最低配置下的功能验收。 |

**起草示例**。普通功能可直接写「最低配置 `2C/4Gi`，`lean`，自建两种权限身份，验证允许、拒绝和撤权」。审计翻页只需跨页样本时无需百万行。若另测大目录并发保存，单列该用例，写明为何需要完整 `target-3m`、所选资源、复用卷和延迟及正确性判据。不得因“规模敏感”、引用旧 Spec 或已有大卷自动提高整套要求。

以下四档描述同一套 `deploy/compose/docker-compose.demo.yml` 的数据规模。资源限额独立配置，`demo:upgrade` 本身不能证明限额生效。

| 档位 | 入口 | 规模（约） | 适用 | 不适用 |
|---|---|---|---|---|
| **lean**（默认） | `npm run demo:upgrade` | 模板：约 3 角色／数个 Agent／1 Wiki／少量 Skill／superstore 业务表；**无**百万审计、**无** 2000 表夹具 | 功能烟测、多数问数／连接／Help／按钮等**不依赖规模前置**的套件 | 凡要求全局规模基线或更高 profile 的用例 |
| **scale**（完整规模基线） | `npm run demo:upgrade:scale` 或 `npm run uat:scale-baseline:ensure` | §1 下限：500 Agent／200 角色／2000 表／300 Wiki／100 Skill／窗内 20 万·全历史 100 万审计 | 规模／并发／大 Schema／读韧性／自愈／MCP-PERF 等开跑前置须 `uat:scale-baseline`＝0 的套件 | 想保持可读小 ACL、快速 `--fresh` 烟测；合同只需 lean 时 |
| **target-3m** | `npm run uat:scale-baseline:ensure:target-3m`／`check:target-3m` | §1.3 生产规模模拟夹具 | 明确需要跨源、宽角色及权限等组合负载的专项压力用例，高配建议 `4C/8Gi` 起 | 普通功能、只需单一维度的边界用例 |
| **target-10k** | `npm run uat:scale-baseline:ensure:target-10k`／`check:target-10k` | §1.4：发现 ≥10k／启用 ≥8k／宽 Role ≥5k | 独立万表容量专项、明确要求本档的合同 | 普通功能、合同只要 scale／3m、小批量专属夹具 |

### 0.1 选型与禁止抬档

1. 按用例明定的前置选档。无规模前置默认 **lean**，完整规模基线用 **scale**，§1.3 用 **target-3m**，§1.4 用 **target-10k**。仅提及档名不触发升档。约定的前置未达标时该用例记 `BLOCKED`。
2. **禁止抬档**：合同只要 lean／scale／`target-3m` 时，不得默认 `ensure:target-10k` 或隔离空卷从零灌万表。
3. 共卷演进：先 lean 日常开发；需要时一次 ensure 到所需档；之后无 `--fresh` 的平滑升级**保留**水位（marker＝`/data/lucy/.lucy-scale-seed`，可含 `profile=target-3m`／`target-10k`）。
4. `--fresh` 回到 lean 模板；要再上各档须显式 ensure／`--scale`。
5. **MCP-PERF**（§1.1）是 scale 之上的专项 profile，不单独成默认档；未装断言前相关用例 `BLOCKED`。
6. 隔离栈可自选档位，但主张「某 profile 已过」时仍须对本卷跑通对应 `check`。

### 0.2 小批量自建 vs 大规模压测底座复用

| 类型 | 做法 |
|---|---|
| **小批量／专属业务夹具**（几十～百表、特定 Role／RLS／业务形态） | 按套件需要**自行创建**，测后清理；**不得**为此跑 `ensure:target-3m`／`ensure:target-10k` |
| **大规模压测底座**（`target-3m`／`target-10k`） | **默认复用**本机已初始化的 Docker／OrbStack **named volume**；隔离空卷从零 seed **仅当**套件明示隔离取证 |

复用的是卷内数据与 marker，不是厂商锁定：OrbStack 与 Docker Desktop 均可；不要求必须安装 OrbStack。

<a id="resource-check"></a>
### 0.3 复用检查：先 check，区分「数据水位」与「资源限额」

`npm run uat:scale-baseline:check:target-10k`（及 `target-3m`／更高 profile）**同时**断言：

- **数据水位**：发现／启用／宽 Role 等（见 §1.3／§1.4）；
- **资源限额**：默认检查 `0 < Memory ≤ 4Gi` 和 `0 < NanoCpus ≤ 2C`。这是旧脚本的上限检查，`2C/2Gi` 也可能返回 0。主张最低配置实测时按下述方法核实精确配额。

默认容器名：`compose-lucy-1`／`compose-demo-db-1`；非默认栈须显式传 `UAT_LUCY_CONTAINER`／`UAT_DEMO_DB_CONTAINER`。断言读的是**当前活跃** `DOCKER_CONTEXT` 下的容器。

**跑 check 前：**

1. 确认 `docker context` 指向目标引擎（OrbStack／Docker Desktop），且容器名与项目一致；非默认栈设置上述环境变量。
2. 读 check 输出，**按失败面分流**（不得把资源 FAIL 当成「数据不够」去重灌）：

| 失败面 | 含义 | 正确动作 | 严禁 |
|---|---|---|---|
| **仅资源行 FAIL** | 缺少限额或选了更高配置 | 核对合同。最低档用 `docker-compose.customer-stability.yml` 或等价限额，专项高配见下文。调整时保留原卷。 | 因资源失败重灌、删卷或无依据改档 |
| **数据水位缺口**（发现／启用／宽 Role 等未达） | 卷内规模不足 | 对本卷一次 `ensure:…`（无 `--force` 时已达标会跳过） | 无故 `--force`；合同未要求时抬到更高档 |
| **exit 0** | 脚本未发现阻断项 | 核对实际限额和必要维度，复用卷 | 把 WARN、未检查项或环境就绪记为用例通过 |

**分开取证**。普通 `lean` 无需运行规模脚本。需要证明实际资源档时，在同一 Docker context 对同一目标容器记录 `docker inspect --format '{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}' "$UAT_LUCY_CONTAINER"`。最低配置应为 `2000000000 4294967296`。若环境未限额、实际资源不足或与合同不符，该档结论记 `BLOCKED`。

新合同明确选择高配专项时，先核实资源，再用现有脚本只核对数据。以下为 `4C/8Gi` 配 `target-3m` 的示例，须先设置并导出目标容器名。只对本条命令放宽旧资源上限，禁止全局导出 `UAT_T3M_RELAX_RESOURCE`。

```bash
test -n "$UAT_LUCY_CONTAINER" && test -n "$UAT_DEMO_DB_CONTAINER" &&
  test "$(docker inspect --format '{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}' "$UAT_LUCY_CONTAINER")" = '4000000000 8589934592' &&
  UAT_T3M_RELAX_RESOURCE=1 npm run uat:scale-baseline:check:target-3m
```

保留检查输出，逐项核对必要数据，缺项不得开跑。`target-10k` 同理，改用对应命令并单独核对约定配额。最低配置和原合同禁止放宽的门禁不得用此方式替代。只有数据缺口才补数。

默认端口（各档相同）：WebUI `http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT:-55176}`；MCP Proxy `http://127.0.0.1:${LUCY_DEMO_PROXY_HOST_PORT:-57881}`。

## 1. 基线总表（下限，不得降低）

| 维度 | 下限 | 计数口径 | 标定依据 |
|---|---:|---|---|
| 配置 Agent 人口 | **500** | `access.yaml` `users:` 全集（含未启用，同 lucy-ops「配置 Agent 人口」口径） | RACS 冻结向量 B=100，500＝5× 设计档 |
| Agent 凭据 | **≥500 个 Agent 各持 ≥3**（合计 ≥1500） | `access.yaml` 持 3+ token 的 Agent 数与总 token 数；固定 3，不随 Agent 倍率重复乘算。基线断言取「足凭据 Agent 数＋总量」，不对共享栈上其它套件的一次性夹具 Agent 做逐 Agent min | RACS 向量 `tokensPerAgent=3` |
| 30 天活跃 Agent | **100** | 窗口（默认 30 天）内去重活跃 Agent，含默认用量∧自追问排除口径 | RACS 向量 B 设计下限 |
| 正式角色 | **200** | `access.yaml` `roles:` 非模板角色；**参考模板另算，不替代正式角色** | B=20 的 10×；委托人 2026-11-23 确认为基线；1000 仅作显式压测扩展档，不进基线 |
| 表（跨夹具库合计） | **2000** | 见 §2 分布；含宽表 | large-schema 下限 1200（MySQL）＋600（Hive）取齐 |
| 其中宽表 | MySQL ≥1 张 **≥1000 列**；Hive 宽表档 1500／1999／2000／3000／5000 列 | `information_schema.columns` 实际列数 | large-schema 既有下限 |
| Wiki 页 | **300** | 仓库 Wiki 全部页（全局＋实例域，每页有 frontmatter `allowed_roles`） | 委托人口径；现网 2 页远低于线 |
| Skill | **100** | skills 根下递归 `.md`/`.markdown` 中 frontmatter 含 `name` 的可解析 Skill 文件（与 `webui/server/skills/loader.ts` 同口径；目录形态不限） | 委托人口径；现网有效 Skill 远低于线 |
| 审计调用行（30 天） | **200,000** | 审计热库调用流水窗内行数，含 80/20 集中分布与边界用例行 | RACS 向量 B 既有演练下限 |
| 审计调用行（全历史） | **1,000,000** | 含窗口外历史（31–365 天） | RACS 向量 B |
| 业务种子数据 | superstore_orders **≥1000**、returns **≥60**、people **≥4** | `gen-demo-data.mjs` seed=42 生成基线（`_baseline.json` 为准） | 既有 demo 种子，主可答数据集 |

### 1.1 MCP 问询性能 profile（MCP-PERF）

> 登记于 2026-11-23（委托人授权补充）。本 profile 是 [P1-78](../../plans/lucy-20261107-lucy-0-30-feature-inventory-pool.md) 持续压力与长追问的**专项下限**，不放宽、不替代 §1 全局下限；全局下限仍对所有套件生效。

| 维度 | 本 profile 下限 | 计数口径与核验方式 |
|---|---:|---|
| 压测 Agent 身份 | **50** 个可发起真实 Public MCP 问询的独立身份 | 自有 Token、具名 Agent ID、运行时可核对角色绑定；至少 2 个绑定正式 `lucy_admin`，其余按受限角色分组。**不得**由单个直连脚本轮换同一 Token 冒充 50 个身份 |
| 审计调用行（全历史） | **≥1,000,507** | 视图／独立 SQL 实测；seed 造数后复核 |
| 审计调用行（30 天窗内） | **≥200,498** | 同上；含边界行余量以吸收切边漂移 |
| 30 天活跃 Agent | **≥499** | `ops_calls` 视图 distinct `agent_id`（默认用量∧自追问排除口径） |
| 最热单 Agent（窗内） | **≥40,100**（窗内约 20%） | 按 `agent_id` 聚合窗内行数 |
| 集中与边界形态 | 80/20 集中、窗边界前后各一条、同毫秒不同 id、无历史 Agent、仅 90 天前活跃 Agent **全部落齐** | 逐项以视图或独立 SQL 核对存在且归属正确 |
| Wiki | **≥300** 页，且 KTX 索引覆盖 | 另须 `wiki_search` 真实命中合成标记；仅数文件或索引行不算 |
| Skill | **≥100** 个（loader 同口径） | 另须 `lucy_skill_read` 真实读到指定 Skill |
| 正式角色 | **≥200**，含 `lucy_admin` 全局角色与受限角色 | 运行时生效绑定、全局 Source 集合与跨连接正确查询须核对 |
| 表 | 沿用 §2 跨夹具 **≥2000**（含宽表） | 口径仍由 P1-34 拥有 |
| 持续压力到达模型（设计值） | 思考时间＝**截断正态 μ=60 秒、σ=20 秒、截断 [20 秒, 120 秒]**；有效窗口 **12×150 秒**；题档占比 **simple 60%／complex 40%**；思考时间随机种子固定整数 **20261124**（跑次证据记录，同候选族跨跑次不变） | P1-78 判定器从本节读取并写入证据（Spec D23⑥）；期望每窗口每档到达量须 ≥20、每个长链身份在**完整 1800 秒有效窗口内**的计划到达 ≥21（不是每个 150 秒窗口；按上列参数：50 身份×150÷60≈125 次／窗口，complex≈50、simple≈75；单个长链身份 1800÷60≈30 次／全窗口）。**设计值，非实测**：由委托人在 baseline-seed 后具名冻结，冻结前 P1-78 只产生 `SEED_ONLY`；不得随失败样本调整 |
| 长链实例（P1-78 `LONG_FOLLOW`） | 50 身份档 **≥5 个链实例**（`ceil(0.1×50)`），覆盖 `lucy_admin`、受限角色 A、受限角色 B 各至少 1 个 | 模板由 P1-79 提供；链实例＝模板×身份×`runId`（Spec D20）；身份分布仍沿用「压测 Agent 身份」行 |

- **造数与断言**：沿用 §4 三件套（`uat:scale-baseline:seed:access｜wiki-skills｜audit`）与 `npm run uat:scale-baseline`；本 profile 的精确向量与 50 身份断言需扩展 `scripts/uat/check-uat-scale-baseline.mjs`，属测试基建改动，需独立开发授权后落地。到达模型与长链实例两行不是库内计数，由 P1-78 判定器读取并在开跑前做样本可达性校验，不进入该断言脚本。
- **未达标时**：P1-78 的 `SOAK`／`LONG_FOLLOW` 记 BLOCKED，不得缩规模、换身份或用直连脚本替代开跑。
- **备份与还原**：①② 改配置／Wiki 前自动备份，改动前卷内留副本；demo 基座的无关角色、Agent、凭据与业务数据不得被覆盖。

### 1.2 客户超标稳定性基线档（`customer-stability`）与常规伴随哨兵门禁

> 登记于 2026-11-26（委托人确认：未来 UAT 基准线须高于已知客户现网水位，并将外部拨测升级为常规伴随门禁）。本档位是对标客户现网（8 连接／25 Schema／2691 张已发现表／Helm 默认 `2C / 2Gi`）按 **1.2×–1.3×** 抬升后的稳定性前置与门禁，通过 `node scripts/uat/check-uat-scale-baseline.mjs --profile customer-stability` 校验，不降低 §1 与 §1.1 任何既有下限。
>
> 2026-12-03 起，`customer-stability` 资源门禁改用 `2C/4Gi`。该专项按原判据执行，历史低配证据保留当次结论。
>
> 2026-12-26 确定企业最低配置为 `2C/4Gi`。新合同按 [§0](#new-contracts) 选型，仅明确选择本专项时执行下表。

| 维度 | 本 profile 下限 / 红线 | 已知客户现网参考 | 计数口径与核验方式 |
|---|---|---|---|
| 数据连接数 | **≥ 10** | 8 个连接 | `ktx.yaml` `connections` 键数（含 `driver`/`username`/`schemas`/`enabled_tables` 完整契约） |
| Schema 数 | **≥ 30** | 25 个 Schema | `semantic-layer/<conn>/_schema/*.yaml` 文件计数（与 `webui/server/semantic-layer.ts` 真实加载口径一致） |
| 跨源已发现表数 | **≥ 3500** | 2691 张表 | MySQL + Hive（及扩展夹具库）合计表数；仅靠 MySQL 不足时须启用 Hive 或 XL 档，不再以 `SKIPPED` 放行 |
| 容器资源上限（UAT 门禁） | **CPU ≤ 2 核、内存 ≤ 4Gi** | Helm 客户默认仍为 `2C / 2Gi`（交付默认未改）；UAT 推荐摸高见 §1.3 `4C / 8Gi` | Docker `HostConfig.Memory` / `NanoCpus` 只读校验；正式门禁用 `customer-stability` overlay（`cpus: 2` / `mem_limit: 4g`）；防止本机无限制内存掩盖 V8 Full GC 与 OOMKill |
| 常规伴随哨兵门禁 | **`stability-sentinel.mjs --mode=gate` 退出码 0** | 外部 `monitor.log` 拨测 | 压测／Soak 期间以 **15s** 频率全程采样 `/api/livez`、`/api/readyz`、`/api/health`（含顶层 `data.uptimeS`、`selfHeal`、`eventLoop.{p99Ms,maxMs}`、`displayBusy.{busy,graceServes}`、`mcpCapacity`）及周期性 `/api/auth/login`（`1883-soak` 自动注入隔离栈管理员 0600 凭据；`mip-uat` 透传 `LUCY_SENTINEL_ADMIN_ID`/`PASSWORD_FILE`）；任一非预期 502/503、`readyz != 200`、登录失败、`uptimeS` 回退、`selfHeal.phase !== normal`、连续 3 轮 `eventLoop.p99Ms > 250ms` 或单次 `maxMs > 1000ms` 判 FAIL（单纯 `health.status=degraded` 且 `readyz=200` 仅作观测统计，不误杀预期 KTX reload 窗口） |

- **双模式复用**：`scripts/uat/stability-sentinel.mjs` 同时支持 `--mode=observe`（线上 30s 观测，输出 JSONL 与单行告警）与 `--mode=gate`（UAT 15s 伴随门禁，输出 `summary.json` 并按红线返回退出码 0/1），消除线上拨测与 UAT 门禁的观测割裂。
- **压测叠加动作**：在 `customer-stability` 稳定性 Soak 期间，需叠加「多连接并发刷新 + 问数并发」，以复现并拦截连接刷新与事件循环阻塞叠加触发 P1-81 看门狗摘流/重启的退化。

### 1.3 未来 3 个月目标生产规模档（`target-3m`，归属 `REQ-0138`）

> `target-3m` 是 2026-11-30 定义的组合数据夹具，沿用 [REQ-0138](../../specs/lucy-20261130-target-3m-scale-perf-test-infra-spec.md) 的测试基建。名称保留当时的预测周期，不作为所有新功能的生产规模承诺。选用本档时保留 §1 至 §1.2 适用的数据下限和下表判据。资源独立按 [§0](#new-contracts) 选择，检查见 [§0.3](#resource-check)。

| 维度 | `target-3m` 下限 | 计数口径与核验方式 |
|---|---:|---|
| 数据连接数 / Schema 数 | **≥ 12 连接 / ≥ 40 Schema** | `ktx.yaml` `connections` 键数与 `semantic-layer/<conn>/_schema/*.yaml` 文件数 |
| 启用表数（跨源合计） | **≥ 3,200** | `enabled_tables` 全集（含 MySQL / Hive / 宽表）；至少 1 个测试 Role 显式关联 **2,500–3,000 张表** |
| 行权限（RLS）受保护表 | **≥ 200** | 覆盖 ≥ 60 个 Role 的多条件 DNF 与模板组合，用于验证策略编译与查询形态拦截 |
| 正式角色 / 配置 Agent / 凭据 | **≥ 200 Role / ≥ 500 Agent / ≥ 1,500 Token** | 沿用 §1 口径；权限呈长尾分布（5% 宽权限 1,500–3,000 表 / 25% 中等 / 70% 窄权限） |
| Wiki / Skill | **≥ 500 Wiki / ≥ 120 Skill** | 沿用 §1 与 §1.1 实读核验口径 |
| 审计存量 | **≥ 1,000,000 审计行** | 统计／治理读夹具；`target-3m` check 硬 FAIL（相对 §1 WARN） |
| 追踪存量（旁证） | **≥ 550,000 追踪行**（`trace_events`+`evidence_events`） | 保留边界探针；意图越过 `TRACE_MAX_ROWS=500,000`。运行期保留会裁回上限，**check 记 WARN、不单独 exit 1**（委托人 2026-12-09：前台配置面主验收不以追踪行／仓表事实量为成败主因，见「产品主验收与夹具旁证」） |
| 资源 | 按用例声明最低配置或专项配置 | 分别核对数据与实际资源，独立报告结果。仅选用本夹具不增加其他资源档的必测义务。 |
| 伴随哨兵门禁 | **`stability-sentinel.mjs --mode=gate` 退出码 0** | 沿用 §1.2 全部红线（0 非预期 502/503、readyz 100% 200、无连续 3 轮 `p99Ms > 250ms` 或单次 `maxMs > 1000ms`） |

### 1.4 0.40 B 档规模闸（`target-10k`，归属 `REQ-0186`）

> 登记于 2026-12-04（委托人授权创 Spec／Plan／UAT）。本档位叠加于 §1／§1.1／§1.2／§1.3 之上，**不降低**任何既有下限；对应 [REQ-0186 Spec](../../specs/lucy-20261204-target-10k-scale-baseline-spec.md)。入口：`npm run uat:scale-baseline:ensure:target-10k`／`npm run uat:scale-baseline:check:target-10k`／`npm run uat:scale-baseline:seed:target-10k`。新合同按 [§0](#new-contracts) 单列容量专项和资源，既有 B 档按原合同执行。不得用 lean／§1／仅 `target-3m` 冒充本档。

| 维度 | `target-10k` 下限 | 计数口径与核验方式 |
|---|---:|---|
| 跨源发现／目录可见表 | **≥ 10,000** | 跨源物理表合计；优先 `uat_scale_mysql_xl`（默认 12,000）；缺 XL 则扩主库；**不强制** Hive（Spec OQ-1） |
| 正式启用表（跨源合计） | **≥ 8,000** | `enabled_tables` 全集 |
| 宽角色显式关联表 | **≥ 5,000**（≥1 个测试 Role） | `tableSelectors.names` 去重；不计 `prefix`；Role id＝`uat_role_wide_5k` |
| 连接／Schema／Role／Agent／Token／Wiki／Skill／审计／追踪 | **至少满足 §1.3 `target-3m`** | 不强制再抬（Spec OQ-2） |
| 资源 | 按容量专项声明 | 见 [§0.3](#resource-check)。不得由万表数据量推定资源档。 |
| Marker | `profile=target-10k`（可与 3m 并存；check 只认本字段） | 失败不得写成功 marker |

- 该档基建的验收记录见 [`UAT-SUITE-TARGET-10K-SCALE-BASELINE`](suites/target-10k-scale-baseline/suite.md)。基建通过不能替代各项容量测试。

## 2. 表分布口径（合计 ≥2000）

| 夹具库 | 下限 | 结构 |
|---|---:|---|
| MySQL `uat_scale_mysql`（demo-db） | 1200 | `t_00001…t_01200` × 10 列 ＋ 宽表 `w_1000`（1000 列）；可选 XL 档 `uat_scale_mysql_xl` 12000 张 × 3 列 |
| Hive `uat_scale_hive`（HMS＋HS2，经 Doris 外部目录） | 600 | `t_0001…t_0600` × 30 列 ＋ 宽表 `w_1500／w_1999／w_2000／w_3000／w_5000` |

- 表数按元数据对象计（大 Schema 接入验的是元数据规模，**业务表事实行数不设下限**）；不得用「表多但无元数据／无启用」冒充达标。审计调用行仍为统计／治理读夹具水位；业务种子行量仅保证问数题有可辨结果，**不是**「前台配置面扛规模」的成败主因。
- 造数入口：[`scripts/uat/seed-large-schema-fixtures.sh`](../../../scripts/uat/seed-large-schema-fixtures.sh)（幂等）。

### 产品主验收与夹具旁证（委托人 2026-12-09）

面向 **WebUI 配置面／权限治理规模**（如 [UAT-SUITE-RUNTIME-WORK-DEDUPLICATION](suites/runtime-work-deduplication/suite.md)）时：

| 类别 | 维度 | check／套件用法 |
|---|---|---|
| **主硬门** | 正式角色、配置 Agent、凭据、启用表、宽 Role 授权表、连接／Schema、合同约定的资源配额 | 数据硬门未达或资源核验不符；套件 R0／配置面子结论不得 PASS |
| **夹具硬门（读路径）** | 审计行（`target-3m`） | 未达 → check `FAIL`；依赖审计窗口的用例 `BLOCKED`，但不改写「配置面主目标」叙事 |
| **旁证** | 追踪行、业务种子行数、仓内事实量 | 追踪行未达 → check **WARN**、不单独 exit 1；业务种子按 §1 既有项；套件不得仅因旁证未达把「配置面扛 Agent×表数」记 `FAIL` |

仓内事实数据量归数仓职责，不作为 Lucy 前台配置面 UAT 的主验收轴。`target-10k` 抬的是发现／启用／宽 Role **表数**，不要求同步抬业务行量。

## 3. 与既有标定向量的关系（防止第二套口径）

- Agent／角色／凭据／行量／到达率：`UAT-SUITE-ROLES-AGENT-CONCURRENCY-SCALE` 冻结向量 B 为唯一标定源；本基线取 **B 或 5× 档**，RACS 套件内部仍可跑 2×／5× 组合压测，不受本基线约束。
- 角色基线 200：高于 RACS 5× 档（100），低于压测扩展档（1000）；RACS 页性能预算（RPB-W3 API ≤200ms／RPB-W2 页 ≤500ms）须在 200 角色夹具下复测通过后，本基线才算「可开跑」。
- 表／宽表：`UAT-SUITE-LARGE-SCHEMA` 下限不得降低的既有口径不变，本文件只做跨库合计。

## 4. 自动化断言与造数

断言（开跑前置）：

```bash
npm run uat:scale-baseline            # 只读 COUNT，逐项 EXPECTED/ACTUAL
node scripts/uat/check-uat-scale-baseline.mjs --strict   # SKIPPED（如 Hive 未起）也判非零退出
npm run uat:scale-baseline:check:target-3m   # §1.3／REQ-0138（须已灌 target-3m）
npm run uat:scale-baseline:check:target-10k  # §1.4／REQ-0186（须已灌 target-10k）
```

**推荐入口（幂等，避免每次手工初始化）**：

```bash
npm run demo:upgrade:scale            # 平滑升级镜像后 ensure §1 水位；已达标则跳过
npm run uat:scale-baseline:ensure     # 仅 ensure §1（栈须已 healthy）；--force 强制重灌
npm run uat:scale-baseline:ensure:target-3m   # REQ-0138：ensure §1.3（断言＋造数＋marker profile=target-3m）
npm run uat:scale-baseline:ensure:target-10k  # REQ-0186：ensure §1.4（断言＋造数＋marker profile=target-10k）
```

- 默认 **lean demo 模板不变**；规模档是显式 opt-in（`--scale`／`demo:upgrade:scale`），不是默认 seed。
- ensure 顺序：MySQL 大 Schema → access → Wiki／Skill → 审计行 → 只读复核 → 写 marker `/data/lucy/.lucy-scale-seed`。
- 后续 `npm run demo:upgrade`（无 `--fresh`）保留卷内水位；`--fresh` 清掉 lucy 数据卷后需再带 `--scale` 或再跑 ensure。
- Hive 默认不灌（基线允许 SKIPPED）；设 `UAT_SCALE_INCLUDE_HIVE=1` 才灌。

造数三件套（幂等；固定 seed=20261123；凭据均为一次性实验口令，仅限本机；一般由 ensure 编排，不必手敲）：

```bash
node scripts/uat/seed-scale-access.mjs        # ① access.yaml：200 角色／500 Agent×3 凭据（停→备份→写→启）
node scripts/uat/seed-scale-wiki-skills.mjs   # ② Wiki 300 页＋Skill 100 个（停→写→启，KTX 重启索引）
# ③ 审计行：窗内 20 万＋余量／全历史 100 万（不停机，VACUUM INTO 备份＋WAL 灌库）
# 默认拒绝写入；需显式目标（示例为隔离 UAT 栈容器）
node scripts/uat/seed-scale-audit-rows.mjs --container "$UAT_LUCY_CONTAINER" --i-know-this-writes-container
```

- ①② 改配置/Wiki 需重启生效（`ensurePolicyRuntime` 与 KTX 索引均在启动时重建）；③ 走 `access_log` 主表，视图即时可见，无需重启。
- 审计行量两项与 30 天活跃 Agent 在断言脚本中分别按 WARN／FAIL 判定：行量未达标归 RACS 套件造数后复核；活跃 Agent 为本基线对象计数，缺即 FAIL。
- 共享 demo 栈上其它套件的一次性夹具（如 UAT-CTX 的 `ucda-*`）不参与逐 Agent 凭据 min 判定，基线只看「足凭据 Agent 数 ≥500＋总量 ≥1500」。
- 退出码 0 表示无阻断项，仍可能包含 WARN 或 SKIPPED。1 表示检查失败，2 表示参数或环境不可用。资源核验另见 [§0.3](#resource-check)。

## 5. 维护规则

1. 已选档的硬性下限不得自行降低。修改档内下限须经委托人确认。新用例按 §0 选最低充分档无需豁免。
2. 造数脚本必须幂等、固定 seed，产物可重生成；夹具口令仅限本机实验（同 [`large-schema-ingestion/fixtures.md`](suites/large-schema-ingestion/fixtures.md) 约定）。
3. 新增规模维度（如连接数、到达率）或专项 profile（如 §1.1 MCP-PERF）先登记进本表再进套件 fixtures；套件只引用，不复制第二套数字。
4. 密钥与凭据只写文件路径，禁止把 token／密码写入本树、inbox、截图说明或回复。

## 6. 受影响画像

| 画像 | 影响 | 说明 |
|---|---|---|
| 问数方 | ＝ | 纯测试夹具，不触问数主路径 |
| 治理方 | ↑ | 角色／Agent 规模上到 200／500 后，页性能与 ACL 编译成为必验项，覆盖显著增强 |
| 运维方 | ↑ | 运维问数（lucy-ops）连接获得非空数据，Q4/Q5/Q6 类用例不再以空库冒充通过 |
| 管理层 | ＝ | 无直接影响 |
