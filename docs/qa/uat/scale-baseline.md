# 全局 UAT 模拟数据规模基线（Scale Baseline）

| 元数据 | 内容 |
|---|---|
| 定位 | **全局 UAT 水位 SOT**：所有套件造数与「环境是否够格开跑」的统一下限；不替代各套件 `fixtures.md` 的用例级细节，各套件 fixtures 引用本文件不得另写一套数 |
| 生效日期 | 2026-11-23（委托人确认口径：500 Agent／200 正式角色／2000 表／300 Wiki／100 Skill） |
| 状态 | 生效中；**Agent／角色／启用表等主硬门不得降低**；提高须更新本文件并在 INDEX 当次跑次注明。2026-12-09 委托人裁定：前台配置面类套件以 Agent×表数为主验收，追踪行改为旁证 WARN（见「产品主验收与夹具旁证」） |
| 判定属性 | 基线是「开跑前置＋造数目标」，不是 UAT 结果；结果判定仍以各套件 `cases.md` 与 INDEX 为准；套件可声明哪些维度为本套件主硬门、哪些为旁证 |
| 自动化断言 | 仓库 `scripts/uat/check-uat-scale-baseline.mjs`（只读 COUNT，退出码 0＝达标） |
| 既有标定 | 与 [`suites/roles-agent-concurrency-scale/fixtures.md`](suites/roles-agent-concurrency-scale/fixtures.md) 冻结向量、[`suites/large-schema-ingestion/fixtures.md`](suites/large-schema-ingestion/fixtures.md) 规模下限**同口径对齐**，不另立第二套 |
| 环境档位 | 本机 Docker／OrbStack 有 **四档**（lean／scale／target-3m／target-10k），开跑前按**最低充分档**选型；见 §0 |

<a id="0-环境档位选型leanscale"></a>

## 0. 环境档位选型（lean／scale／target-3m／target-10k）

本机默认 compose **同一套** `deploy/compose/docker-compose.demo.yml`，按 seed 深度分成多档。**不是**多套独立产品环境；是同一栈上的不同水位（更高档可叠加于同一 named volume）。开跑前按套件 `fixtures.md`／INDEX「必做环境」选**最低充分档**并写进跑次。

| 档位 | 入口 | 规模（约） | 适用 | 不适用 |
|---|---|---|---|---|
| **lean**（默认） | `npm run demo:upgrade` | 模板：约 3 角色／数个 Agent／1 Wiki／少量 Skill／superstore 业务表；**无**百万审计、**无** 2000 表夹具 | **绝大多数单功能 Spec 的默认档**：功能烟测、问数／连接／API／权限／Help／WebUI 交互等**不依赖规模前置**的套件 | 明确依赖百万审计或高并发规模前置的专项用例 |
| **scale**（全局 UAT 水位） | `npm run demo:upgrade:scale` 或 `npm run uat:scale-baseline:ensure` | §1 下限：500 Agent／200 角色／2000 表／300 Wiki／100 Skill／窗内 20 万·全历史 100 万审计 | 明确涉及百万审计窗口、大 Schema／并发写韧性／自愈／MCP-PERF 等开跑前置须 `uat:scale-baseline`＝0 的专项套件 | 常规功能合同、小批量专属夹具、合同只需 lean 时 |
| **target-3m** | `npm run uat:scale-baseline:ensure:target-3m`／`check:target-3m` | §1.3：启用 ≥3,200／连接 ≥12／Schema ≥40／宽 Role 等（正式门禁 2C／4Gi） | 专项性能／容量收口或版本级回归；**非单功能 Spec 默认选项** | 普通功能 Spec、合同只需 lean／scale 时 |
| **target-10k**（系统级能力目标） | `npm run uat:scale-baseline:ensure:target-10k`／`check:target-10k` | §1.4：发现 ≥10k／启用 ≥8k／宽 Role ≥5k（正式门禁 2C／4Gi） | **仅用于系统级容量／稳定性专项（如 `HWS`、`REQ-0186/0187` 规模闸）与版本级集中压测** | **所有普通功能 Spec（明确禁止作为单功能 Spec 必做出口）** |

### 0.1 选型、分级隔离与禁止抬档（2026-12-30 委托人确立）

> **核心铁律（对标 MIP 分级验收）**：**功能按 Spec 验收（默认 `lean` 或小批量自建），万表规模（`target-10k`）按系统级能力测试与版本集中压测验收。** 万表规模是 Lucy 的系统能力目标，**不是**每个单功能 Spec 的必做压测项。

1. **单功能 Spec 默认选型**：未写规模前置 → 默认 **`lean`**（或小批量专属夹具）；仅当功能合同直接涉及百万审计、多 Agent 并发或大目录写韧性时才选 `scale`；**禁止普通功能 Spec 将 `target-10k`（或无故将 `target-3m`）列为必做功能出口**，S2 独立终审亦不得要求普通功能 Spec 追加 `target-10k` 压测臂（除非该 Spec 本身是「万表规模/性能优化专项」且获委托人明示要求）。
2. **套件前置约束**：已合法声明规模前置的专项套件按声明执行（未达标记 `BLOCKED`，不得缩夹具凑绿）；**禁止抬档**：合同只要 `lean`／`scale`／`target-3m` 时，不得默认 `ensure:target-10k` 或隔离空卷从零灌万表。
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

### 0.3 复用检查：先 check，区分「数据水位」与「资源限额」

`npm run uat:scale-baseline:check:target-10k`（及 `target-3m`／更高 profile）**同时**断言：

- **数据水位**：发现／启用／宽 Role 等（见 §1.3／§1.4）；
- **资源限额**：目标 Lucy 容器 `HostConfig.Memory`／`NanoCpus` 已限制且 ≤4Gi／≤2C（未限制＝0 亦 FAIL）。

默认容器名：`compose-lucy-1`／`compose-demo-db-1`；非默认栈须显式传 `UAT_LUCY_CONTAINER`／`UAT_DEMO_DB_CONTAINER`。断言读的是**当前活跃** `DOCKER_CONTEXT` 下的容器。

**跑 check 前：**

1. 确认 `docker context` 指向目标引擎（OrbStack／Docker Desktop），且容器名与项目一致；非默认栈设置上述环境变量。
2. 读 check 输出，**按失败面分流**（不得把资源 FAIL 当成「数据不够」去重灌）：

| 失败面 | 含义 | 正确动作 | 严禁 |
|---|---|---|---|
| **仅资源行 FAIL**（未挂 2C／4Gi overlay，或 Memory／NanoCpus＝0） | 数据可能已达标，只是限额未挂 | 挂 `docker-compose.customer-stability.yml`（或等价）**重建容器并保留原 named volume**，再复跑 check | `ensure`／`--force`／`--fresh`／删卷重灌 |
| **数据水位缺口**（发现／启用／宽 Role 等未达） | 卷内规模不足 | 对本卷一次 `ensure:…`（无 `--force` 时已达标会跳过） | 无故 `--force`；合同未要求时抬到更高档 |
| **exit 0** | 数据＋资源均达标 | **复用卷**；继续 UAT／开发 | 无故 `--force`／`--fresh` |

日常万表：优先 `check:target-10k`；全绿则复用。只有数据水位缺口或明示重灌时才 ensure／`--force`。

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

> **企业级最低资源门禁统一口径（2026-12-26 定调）**：全仓企业级最低运行配置与正式 UAT 门禁档统一为 **`2C / 4Gi`**（Compose：`docker-compose.customer-stability.yml`），**推荐／容量摸高档**为 **`4C / 8Gi`**。历史 `2C / 2Gi` 仅作存量参考，不再作为新功能 Spec 预算或日常 UAT 起步门槛。本档位（`customer-stability`）经 `node scripts/uat/check-uat-scale-baseline.mjs --profile customer-stability` 校验，不降低 §1 与 §1.1 既有下限。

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

> 登记于 2026-11-30（委托人批准 UAT 分层方案，将未来 3 个月生产水位前置为规模敏感型 Spec 的收口防线）。本档位叠加于 §1／§1.1／§1.2 之上，**不降低**任何既有下限；机器断言／ensure 归 [`REQ-0138` MVP Spec](../../specs/lucy-20261130-target-3m-scale-perf-test-infra-spec.md)（**S5｜功能合同已收口**｜v1.0；[收口](../../reviews/2026-11-30-req0138-s5-closure-record.md)）。入口：`npm run uat:scale-baseline:ensure:target-3m`／`npm run uat:scale-baseline:check:target-3m`。正式门禁须 **2C／4Gi**（`docker-compose.customer-stability.yml`；2026-12-03 起）且**勿**设 `UAT_T3M_RELAX_RESOURCE`。Helm 客户默认仍为 `2C／2Gi`，与本 UAT 门禁解耦。

| 维度 | `target-3m` 下限 | 计数口径与核验方式 |
|---|---:|---|
| 数据连接数 / Schema 数 | **≥ 12 连接 / ≥ 40 Schema** | `ktx.yaml` `connections` 键数与 `semantic-layer/<conn>/_schema/*.yaml` 文件数 |
| 启用表数（跨源合计） | **≥ 3,200** | `enabled_tables` 全集（含 MySQL / Hive / 宽表）；至少 1 个测试 Role 显式关联 **2,500–3,000 张表** |
| 行权限（RLS）受保护表 | **≥ 200** | 覆盖 ≥ 60 个 Role 的多条件 DNF 与模板组合，用于验证策略编译与查询形态拦截 |
| 正式角色 / 配置 Agent / 凭据 | **≥ 200 Role / ≥ 500 Agent / ≥ 1,500 Token** | 沿用 §1 口径；权限呈长尾分布（5% 宽权限 1,500–3,000 表 / 25% 中等 / 70% 窄权限） |
| Wiki / Skill | **≥ 500 Wiki / ≥ 120 Skill** | 沿用 §1 与 §1.1 实读核验口径 |
| 审计存量 | **≥ 1,000,000 审计行** | 统计／治理读夹具；`target-3m` check 硬 FAIL（相对 §1 WARN） |
| 追踪存量（旁证） | **≥ 550,000 追踪行**（`trace_events`+`evidence_events`） | 保留边界探针；意图越过 `TRACE_MAX_ROWS=500,000`。运行期保留会裁回上限，**check 记 WARN、不单独 exit 1**（委托人 2026-12-09：前台配置面主验收不以追踪行／仓表事实量为成败主因，见「产品主验收与夹具旁证」） |
| 资源双档解耦 | **门禁档（必做）**：`CPU ≤ 2 核 / RAM ≤ 4Gi`；**推荐／测量档（容量摸高）**：`4 核 / 8Gi / 50Gi PVC` | 回归与功能合同收口**强制在 `2C/4Gi` 门禁档通过**；`4C/8Gi` 为推荐配置与摸清单 Pod 天花板、`REQ-0139` 触发决策；**不**据此改 Helm 客户默认 |
| 伴随哨兵门禁 | **`stability-sentinel.mjs --mode=gate` 退出码 0** | 沿用 §1.2 全部红线（0 非预期 502/503、readyz 100% 200、无连续 3 轮 `p99Ms > 250ms` 或单次 `maxMs > 1000ms`） |

### 1.4 系统级万表能力档（`target-10k`，归属 `REQ-0186`）

> 本档位叠加于 §1／§1.1／§1.2／§1.3 之上，对应 [REQ-0186 Spec](../../specs/lucy-20261204-target-10k-scale-baseline-spec.md)（**S5｜UAT PASS 已收口**，见 [2026-12-06 收口记录](../../reviews/2026-12-06-req0186-s5-closure-record.md)）。入口：`npm run uat:scale-baseline:ensure:target-10k`／`check:target-10k`／`seed:target-10k`，正式门禁 **`2C / 4Gi`**。**仅用于系统级容量/稳定性专项及版本集中压测，禁止作为普通单功能 Spec 必做出口**（见 §0.1）。

| 维度 | `target-10k` 下限 | 计数口径与核验方式 |
|---|---:|---|
| 跨源发现／目录可见表 | **≥ 10,000** | 跨源物理表合计；优先 `uat_scale_mysql_xl`（默认 12,000）；缺 XL 则扩主库；**不强制** Hive（Spec OQ-1） |
| 正式启用表（跨源合计） | **≥ 8,000** | `enabled_tables` 全集 |
| 宽角色显式关联表 | **≥ 5,000**（≥1 个测试 Role） | `tableSelectors.names` 去重；不计 `prefix`；Role id＝`uat_role_wide_5k` |
| 连接／Schema／Role／Agent／Token／Wiki／Skill／审计／追踪 | **至少满足 §1.3 `target-3m`** | 不强制再抬（Spec OQ-2） |
| 资源门禁档 | **CPU ≤ 2／RAM ≤ 4Gi** | 与 §1.3 同；推荐摸高 4C／8Gi 另账 |
| Marker | `profile=target-10k`（可与 3m 并存；check 只认本字段） | 失败不得写成功 marker |

- **现状**：`--profile target-10k`／ensure／seed／npm 及隔离栈 UAT（[`UAT-SUITE-TARGET-10K-SCALE-BASELINE`](suites/target-10k-scale-baseline/suite.md)）已于 2026-12-06 **PASS 收口**。日常开发与普通功能 Spec 遵循 §0.1 不默认启用本档。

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
| **主硬门** | 正式角色、配置 Agent、凭据、启用表、宽 Role 授权表、连接／Schema、`2C/4Gi` | 未达 → check `FAIL`／exit 1；套件 R0／配置面子结论不得 PASS |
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
- 退出码：0＝已检查项全部达标；1＝有缺口；2＝环境不可用（Docker 未起或目标容器缺失）。

## 5. 维护规则

1. **不得降低**任一下限；发现达标成本过高时，走委托人变更确认后改本文件。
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
