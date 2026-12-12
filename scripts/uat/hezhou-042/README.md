# Hive／hezhou 0.42：下一轮 UAT 准备工具

本目录承接 `5b6d0237` 冻结的 47 原题＋20 横向检查。工具不覆盖旧跑次／原题，不重命名逻辑来源，不将修改默认 schema 视为产品修复。工程验证通过不等于运行 UAT 或发布通过。

本轮已在独立 owned Docker 栈实际物化 **15 来源、35,892 行**纯合成数据：ORC 11 来源／35,850 行、native 3 来源／36 行、text 1 来源／6 行。17 个目标有 **15 项结构依据（13 项当前只读＋2 项历史客户 DDL）**，`finance/ods_hsap_cust_rec_headers` 与 `marketingapi/ad_report` 仍 unknown，不能称 17 项全部就绪。四个固定读取来源已取得本地物理资格，尚未发布到 Lucy／MCP，也未执行六个完整取数任务。

现值、实际摘要及最终清理证据见[本轮报告](../../../docs/reviews/2026-12-12-h42-optimization-round2.md)。统一 Lucy 镜像升级、原 47＋20、新套件与真实 Skill 消费仍未执行；原发布门禁继续 FAIL，无例外审批。下面是受控入口，不应直接重执行历史 apply。

本轮已核两个 owned 项目零容器、五卷保留、内核恢复 262144，原 demo 两容器健康及 API 200，见[清理回执](../../../docs/reviews/evidence/2026-12-12-h42-optimization-round2/cleanup-verification.json)；这不是页面或新候选 UAT 通过。

首轮历史保留：当时只生成 14 来源／35,880 行、3 项结构 unknown，没有启栈，逐源结构 collector 尚未实现，物化入口只有 dry-run。该描述属于首轮回执，不能当作本轮现值；初败、网络修复、代码 rebind 和重读结果另留原字节。

## 1. 生成 17 目标结构合同和夹具计划

```sh
node scripts/uat/hezhou-042/prepare.mjs \
  --remote-receipt docs/reviews/evidence/2026-12-12-h42-optimization-round2/merged-current-v3.json \
  --out inbox/h42-prepared-new
```

`--site-manifest` 可显式指定维护源的 `manifest/site-current.json`；默认读坚果云 `lucy-uat-mj/20-datasets/multi-connection-combination/`。原始目标、参数和事件哨兵仍从仓库冻结文件取得。输出目录必须不存在。生成器另验证冻结17目标身份集合、列／分区名与安全分区值，在任何输出目录创建前拒绝未知身份和路径越界。

`merged-current-v3.json` 是新审阅的合并输入：保留首轮当前 13 项材料，再按 supplement-v3 补充／纠正来源，包括 native Doris 的 RANGE 键 `dt`。重生成逐源 status／columns／partitionKeys／qualifiedPhysicalTable／defaultDB 已与实际对账的 prepared-v3 一致，见[再生成回执](../../../docs/reviews/evidence/2026-12-12-h42-optimization-round2/regeneration-v3.json)。不要直接复用旧空 partitionKeys 的历史 merged 文件；早期 prepared-v2／review／ledger 按原 SHA 保留。

- `physical-manifest.json`：17 个精确连接／来源／物理表、列序／类型、nullable、分区键、格式及来源哈希。
- `fixture-plan.json`：新 `site-v2-nonempty` profile、固定原日期、原默认数据库、非空／NULL／重复／限额要求、四来源六取全任务的资格清单。
- `verified` 只表示本项有已指明范围的物理结构依据：`current-remote-readonly-structure` 或 `historical-source-ddl-not-current-runtime`。不代表已发布、运行就绪、业务口径正确或物理唯一键成立。
- 当前 15 项有结构依据；admin_vip 与 tblu 采用明确标注的历史客户 DDL，其余 13 项来自当前只读结构。证据按来源身份和优先级选择，同级冲突须复核，不能把历史材料重标为当前现场。
- finance 与 marketingapi 两来源保持 unknown；推断列另列，不能拿来通过精确物理校验。准备器不生成这两项猜测结构。

## 2. 实际生成新 profile 的纯合成数据文件

使用既有维护环境中安装 PyArrow 的 Python，不另安装依赖，不写原 WIP：

```sh
"/Users/forrest/Library/Application Support/lucy-scale-init/private/python-site/bin/python" \
  scripts/uat/hezhou-042/generate-fixtures.py \
  --plan inbox/h42-prepared-new/fixture-plan.json \
  --out inbox/h42-assets-new
```

输出 ORC／Parquet／text 或原生数据库的纯合成 INSERT 文件，以及 `assets.json` 和 ownership marker。每文件记录字节 SHA、行数、多重集、NULL 和重复数量。没有客户业务行输入。

ORC／Parquet 生成后本地读回列类型及全部行值。生成文件的 `serializationQualification` 是生成阶段标记，不能代替后续运行资格。本轮 text 按当前 LazySimpleSerDe 的 SOH 字段分隔、LF 行分隔加载，没有补 `serialization.null.format`；原 35 列表与同文件、仅 id 改 STRING 的独立诊断表均实际读回 6 行／完整多重集，证明该本地 reader 将反斜杠 N token 读为 NULL，状态为 `LOCAL_READER_QUALIFIED`。客户 effective 默认 NULL、客户文件同构仍未证明；文件没有空串／字面 NULL，不能主张这些运行分支已覆盖。诊断表不进入启用来源或 Lucy 配置。

三项 native 另经私有准确 DDL、约束／分区专项检查及受控读回，共 36 行；不是从语义列推导 CREATE TABLE。真实 PK 不因原过滤值循环而重复；Doris DUPLICATE KEY 不作为业务 PK 或取全游标。

当前最低充分配方：主 DAU 两分区 6001＋6003，用来跨过单次／全局限额；词云 14，内页库存 8458，视频库存 15254。其余来源按原日期生成小批量非空、重复／NULL。完全重复仅在原存储约束允许时生成；不把序号声明为业务主键。两级分区未给出的次级值显式标记为合成 0／1，不假装恢复现场枚举。

两项 unknown 会被跳过并记录 BLOCKED，脚本可返回 2，但已有来源可独立审阅／物化。不得把 PARTIAL 当全部目标就绪。DQC 代表性仍须另外证明分区／文件数、扫描量、冷暖缓存和并发负载；35,892 行 lean 合成数据不证明历史 Timeout 修复。

## 3. 离线清单与受控实际物化

```sh
node scripts/uat/hezhou-042/materialize-plan.mjs \
  --assets inbox/h42-assets-new \
  --project lucy-h42-site-v2 \
  --compose-file deploy/compose/docker-compose.hezhou-042-site-v2.yml \
  --out inbox/h42-materialization-new.json
```

`materialize-plan.mjs` 仍只输出 `DRY_RUN_ONLY`，其 `--apply`／`--execute` 不写库。实际入口已另行实现，必须先生成新 review plan，审阅其代码／配置／数据摘要后再执行相同指纹的 apply。历史 plan、ledger 不覆写；代码或拓扑修复只能通过受限 rebind 生成新 ledger，记录 prior SHA／原因、核不变条件并重置运行结论。

| 入口 | review 参数 | 实际 apply 参数／边界 |
|---|---|---|
| `materialize-local.mjs` | `--assets --plan --project --compose-file --out` | 原 review 参数加 `--apply --review-plan --confirm-project --ledger --doris-port --python`；仅准确 ORC 来源，actual owner／卷／SHA／空或已拥有表检查，有界全行独立多重集；不启动栈 |
| `materialize-native.mjs` | `--mode review --assets --fixture-plan --manifest --supplement --doris-ddl --bindings --project --compose-file --out` | `--mode apply --review --ledger --fingerprint`；只三项准确 native 来源、私有 DDL／密码文件引用，非空／既有目标受所有权及幂等 ledger 保护，不消费未知来源 |
| `materialize-text.mjs` | `--assets --plan --supplement --base-review --out` | 同输入加 `--apply --review-plan --confirm-project --ledger --doris-port`；只已绑定 6 行文件及独立 STRING-id 探针，同 Serde 无新增 NULL 属性，资格仅限本地 reader |
| `fixed-views.mjs` | `--materialization-plan --materialization-ledger --snapshot-name --out` | 同输入加 `--apply --review-plan --confirm-project --ledger --probe-runtime --python --doris-port`；四来源／八分区，snapshot、export、实际 HMS 位置、reader 全部父目录权限、字节和完整多重集及真实产品 helper probe；不发布配置 |

原始准确 DDL、密码与完整私有配置留在 Git 忽略的私有目录；`bindings` 只放本地实际容器／端口及 passwordFile 引用，不内嵌密码。PyArrow 使用已有环境，不自动安装依赖。每次 review／apply 采用新输出路径；native／text／fixed-view ledger 与 ORC ledger 分开，失败保留，不靠改类型／Serde 或覆盖数据消除失败。

原默认库必须保留 `hive-1=hive.dw`、`hive-jd=hive_jd.app`、`doris-main=chatbi`；相应默认库须实际存在，不能改成源 schema 消除跨 schema 条件。新栈为小批专属 lean 数据栈，复用现有镜像，使用独立 project-scoped 五卷；旧基线卷没有可写挂载。本轮四来源实际状态为 `PHYSICAL_VIEWS_QUALIFIED`，候选 canonical config／metadata connection 尚未应用或发布，六任务经 MCP 的 complete／累计／重放／全局上限仍待验。

Compose 必须显式项目和文件，一次性 `run --rm`。本轮发现普通 down 即使退出 0 仍可能留下 `native-mysql` profile 服务，因此结束时启用全部 profiles，再独立按 project label 验证零容器：

```sh
docker compose -p lucy-h42-site-v2 \
  -f deploy/compose/docker-compose.hezhou-042-site-v2.yml \
  --profile '*' down --remove-orphans
docker ps -aq --filter label=com.docker.compose.project=lucy-h42-site-v2
```

第二条必须无输出，不能只看 down 退出码。保留本项目 `hdfs-data`、`metastore`、`fe-meta`、`be-data`、`mysql-data` 五个 named volume，禁止默认 `down -v`；host-tune 若调整内核，恢复当次保存的原值（本轮原值 262144）并再核零容器。专属 probe 也按其显式项目清理。仅资源水位失败不重灌；档位遵守[最低充分档 SOT](../../../docs/qa/uat/scale-baseline.md)。

## 4. 下一轮候选的只读前检

```sh
node scripts/uat/hezhou-042/preflight.mjs \
  --manifest inbox/h42-prepared-new/physical-manifest.json \
  --project lucy-h42-candidate \
  --container lucy-h42-candidate-lucy-1 \
  --image-digest "$H42_CANDIDATE_IMAGE_ID" \
  --data-project lucy-h42-site-v2 \
  --compose-file deploy/compose/docker-compose.hezhou-042-site-v2.yml \
  --structure-bindings inbox/h42-inputs/local-routes.json \
  --api "$H42_API_URL" \
  --mcp "$H42_MCP_URL" \
  --doris-port 19230 \
  --credentials-file "$H42_TEST_CREDENTIALS_FILE" \
  --out inbox/h42-preflight-new.json
```

先设置当次锁定的 image ID、数字回环 API／MCP URL 和私有凭据文件路径。凭据 JSON 使用既有私有测试结构 `adminId/password/tokens.interactive`，仅内存读取，不写回、不打印；可选 `--doris-password-file` 保留任意密码原字节，不 trim。密码文件位置和 `*-password` 命名须符合消费端契约。`normalizeGeneratedFixtureCredential` 只允许本地生成 48-hex 文件去一个尾换行，不能处理任意客户密码。

采集器只允许127.0.0.1或[::1]数字回环地址，localhost／DNS别名及未经证明的TLS反代拓扑明确BLOCKED，禁止重定向。API/MCP URL必须逐地址族映射到所inspect候选容器的真实published内部应用端口，在验证前不发HTTP或读取私有凭据；Docker inspect只输出允许的镜像／挂载／Compose标签。Doris 端口必须确实属于所选数据项目的 FE。独立执行 SELECT 1／SHOW CATALOGS，HDFS 只读元数据；正式 API 读发布权威和执行摘要；MCP handshake 和 17 目标的一行合法查询各自留证，无业务行或令牌落盘。不会 reindex／reload／加授权，也不启停容器。

逐源结构 collector 已实现，可独立只读采集，也已通过 `--structure-bindings` 接入前检：

```sh
node scripts/uat/hezhou-042/local-structure.mjs \
  --manifest inbox/h42-prepared-new/physical-manifest.json \
  --bindings inbox/h42-inputs/local-routes.json \
  --project lucy-h42-site-v2 --out inbox/h42-local-structure-new.json
```

routes 绑定真实本地容器 full ID、发布端口、adapter、原默认库、user／passwordFile 引用。collector 核前后容器／镜像／启动代／挂载，并通过 SHOW CREATE／DESCRIBE 对列序、原始类型、NULL 及分区键取证，不查业务行。输入 `contractKnown` 与实际 `localRuntimeVerified` 分列；保存 JSON／手填 verified／历史版本对象不能伪造当代运行证明。MySQL 整数显示宽度只在当代绑定连接实际证明 8.4 时做受限等价，不抹掉 unsigned、精度等差异。本批 `doris-main/internal` 的 generic RANGE 支持只识别简单键，**不证明 411 分区声明／边界、键约束或快照**，这些归 native 专项证据。

缺凭据、两项未知结构、发布证明不可用、执行代摘要陈旧、来源漏项／重复、资源不足仍 BLOCKED；不能为得到绿色减少 17 目标分母。完整候选前检尚未在新镜像执行。health 200、metadata 可读、reload success、explain 可规划都不代替实际可用；负控身份与正常用户分判，health instruction-source 与真实 initialize 指导分列。

`--observations` 可审阅既有脱敏观察；它不能恢复进程内当前结构证明，过期／错误绑定仍阻断，不能用历史 receipt 冒充当前环境。

## 5. 运行驱动的统一判断

`protocol.mjs` 提供 payload carrier 读取、明确取全终态、严格累计／重放、中文拒绝、物理类型驱动精确数值／DATE 规范化及多重集比较。预览只对无序多重集子集判定，取全另验完整多重集和 complete。

- unsupported是明确未完成，不能报“漏token”，也不允许之后拼页假complete；complete后只接受已知一致replay，不能再写入unsupported终态。
- DATE 仅归一匹配午夜 UTC 的线格式；TIMESTAMP、非午夜和日偏移不截断。
- Decimal／numeric要求无损字符串或BigInt，已被JSON.parse舍入的Number即使表面为safe integer也标BLOCKED；非有限数和不安全整数拒绝比较。整数／浮点另按已知物理类型处理。
- `isError`＋所有事实载体均无行且未假complete才证明拒绝；structuredContent为空不能掩盖text JSON或_meta中泄漏的事实行，不依赖英文关键词。
- 没有 structuredContent 时可读取合法 text JSON；未请求的额外 carrier 不作为失败。

确定性验证（不访问 Docker、网络、现场或私有密码）：

```sh
node --test scripts/uat/hezhou-042/*.test.mjs
```

本目录测试须登记根测试注册表；由批次整合者维护该共享文件。工程线说明见 [three-track-environment.md](../../../docs/qa/uat/suites/hive-partition-upgrade/three-track-environment.md)。
