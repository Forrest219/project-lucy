# UAT-SUITE-REQ0282-READ-SOURCE-ALIAS — 2026-12-18 SC-09 联合安全回归（KTX ＋ Hive）

| 元数据 | 内容 |
|---|---|
| 文档类型 | Test Report（SC-09 联合收口） |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-18 |
| 撰写人 | KSXC Agent |
| 委托人 | xingchen（2026-12-18 批准 S5 收口执行计划；2026-12-17 批准跑 SC-09） |
| 基于材料 | [Spec v1.2](../../../../../../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md) · [SC-09 说明](../../sc-09-joint.md) · [REQ-0278 套件](../../../row-policy-scoped-metadata/suite.md) |
| 适用范围 | 隔离 Docker `lean`（KTX 0.16.0）＋ HiveServer2 4.0.0＋真实纯 MCP；`row_access: scoped`；隐藏列与并发发布注入 |
| 输出位置 | `docs/qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-18-req0282-sc09-joint/report.md` |

## 0. 环境

| 项 | 值 |
|---|---|
| 候选源码 SHA | `93c5a3c831fd7d4eaa26979b9f14da9bac5459d2`（两栈 `/api/health` 均回报 `gitSha` 同值、`gitDirty=false`、`lucyVersion=0.43.0`、`bundledKtxVersion=0.16.0`） |
| 分支 HEAD | `5e8207f3c0efb33485fb6f0da30299c3acf764de`（`git diff 93c5a3c8..5e8207f3 -- webui` 为空；差异仅 `docs/` 与非运行时脚本） |
| KTX 镜像 | `project-lucy:demo`（`sha256:85f56a61be3054dfc470a8aa06fc0badec4f819d0169a1aee15aabcb18362033`） |
| Hive 镜像 | `project-lucy:hive-demo`（`sha256:6c403a512b13b02d2b0532c9f9294d4e1394ae0b5e4269e6f6ce2150b7b1aa5d`，由现有 `project-lucy:v0430-hive-93c5a3c8` 打标；未重建） |
| KTX 栈 | `lucy-uat-req0282-s5`（`deploy/compose/docker-compose.demo.yml`；WebUI `:55382`／MCP `:57992`／MySQL `:53322`；`lean`） |
| Hive 栈 | `lucy-hive-demo-s5`（`deploy/compose/docker-compose.hive-demo.yml --profile lucy`；WebUI `:55198`／MCP `:57897`／HS2 `:55197`） |
| 身份 | KTX 名称解析：合成 `scoped`（`row_access: scoped`，`region='East'`）＋`all` 控制组；KTX 隐藏列：`scoped_uat_agent`／角色 `scoped_uat_s5`（隔离栈内通过官方 admin API 创建；`row_access: scoped`、`region='East'`、授权 `lucy_read_source`；token 经 `LUCY_UAT_SCOPED_TOKEN` 注入，不入证据）；Hive：`hive_east`（`region='East'`，token 位于隔离密钥目录） |
| 收尾 | 两栈均 `docker compose down`（未加 `-v`）；无残留容器；named volume 保留：`lucy-uat-req0282-s5_lucy-demo-data`、`lucy-hive-demo-s5_lucy-data` |

## 1. 总判定

**PASS（SC-09 联合安全回归收口）** — 四臂均在同一候选源码 SHA `93c5a3c8…`（`gitDirty=false`）上实跑 PASS：KTX 名称解析 10/10、KTX 隐藏列＋并发 12/12、Hive 名称解析 11/11、Hive 隐藏列＋并发 9/9，共 **42/42**。配合 2026-12-17 `2062db43` lean 纯 MCP 跑次（SC-01–SC-08，16/16，[报告](../2026-12-17-req0282-lean/report.md)）与同候选定向单测 37/37＋typecheck，`REQ-0282` 的 SC-01–SC-09 全部通过，功能合同可收口 `S5`。机器可读证据见 [evidence.json](evidence.json)。

## 2. 四臂结果

### 2.1 KTX 名称解析臂（10/10 PASS）

脚本：`webui/scripts/req0282-sc09-ktx.mts`（镜像内一致）；按自身设计在一次性 `project-lucy:demo` 容器内运行（接入 `lucy-uat-req0282-s5_default` 网络，避开已占用的 `127.0.0.1:7878`）。身份：合成 `scoped` 角色（`row_access: scoped`，`region='East'`，`superstore_orders`）＋ `all` 控制组。

| 用例 | 结果 | 实测摘要 |
|---|---|---|
| `SC09-KTX-semantic` | **PASS** | 语义名 200 非错误（80.07 ms） |
| `SC09-KTX-physical` | **PASS** | 物理名 `dataforai.superstore_orders`（37.38 ms） |
| `SC09-KTX-conn-source` | **PASS** | `demo-mysql.superstore_orders`（33.93 ms） |
| `SC09-KTX-namekind-source` | **PASS** | `nameKind:"source"`（31.45 ms） |
| `SC09-KTX-namekind-table` | **PASS** | `nameKind:"table"`（26.64 ms） |
| `SC09-KTX-identical` | **PASS** | 五种写法响应体 `uniqueBodies=1`（递归白名单投影一致） |
| `SC09-KTX-unknown` | **PASS** | 未发布名 → `source_not_found`（`feedback.category=input`） |
| `SC09-KTX-schema-miss` | **PASS** | 显式 `schema:"ops"` → 统一 `source_not_found` |
| `SC09-KTX-bad-namekind` | **PASS** | 非法 `nameKind` → `invalid_arguments`，零上游 |
| `SC09-KTX-query-scoped` | **PASS** | `lucy_query` 聚合仅返回 `East`（`totalSales=550670.8159`，与 MySQL 黄金值一致） |

零泄露断言：响应体不含 `rows`／`data`／`sample_values`／`sampleValues`／`enum_values`／`distinct_values`。`gitSha=93c5a3c8…`，`ktxVersion=@kaelio/ktx 0.16.0`，`phase=unset`。

### 2.2 KTX 隐藏列＋并发臂（12/12 PASS）

脚本：`scripts/uat/req0282-sc09-ktx-hidden.mjs`（本次同步恢复同会话 `lucy_begin_question`，见 §4.1；证据跑次使用与之内容一致的未跟踪副本）。身份：`scoped_uat_agent`／角色 `scoped_uat_s5`（`row_access: scoped`，`region='East'`，仅 `dataforai.superstore_orders`）；`tokenSource=env:LUCY_UAT_SCOPED_TOKEN`。隐藏列：`customer_name`（并发第二列 `ship_mode`）；负控引用列 `region`。

| 用例 | 结果 | 实测摘要 |
|---|---|---|
| `SC09-KTX-HIDDEN-auth` | **PASS** | `tokenSource=env:LUCY_UAT_SCOPED_TOKEN`；hidden=`customer_name`；negative=`region` |
| `SC09-KTX-HIDDEN-begin` | **PASS** | 同会话 `lucy_begin_question` 成功，`reason=null` |
| `SC09-KTX-HIDDEN-b1-referenced-reject` | **PASS** | 官方 validate/publish 管线 422 `VALIDATION_GATE_FAILED`／`CONTRACT_VIOLATION`（`join_1` 引用未暴露列 `superstore_orders.region`） |
| `SC09-KTX-HIDDEN-publish` | **PASS** | `val_20261218_062640_094_144e4403`／`rel_20261218_062640_100_da2af6c1`：`published`＋`activationStatus=confirmed` |
| `SC09-KTX-HIDDEN-semantic` | **PASS** | 85.16 ms，`columnCount=30`，`customer_name` 已剔除 |
| `SC09-KTX-HIDDEN-physical` | **PASS** | 35.11 ms，30 列，隐藏列已剔除 |
| `SC09-KTX-HIDDEN-conn-source` | **PASS** | 36.83 ms，30 列，隐藏列已剔除 |
| `SC09-KTX-HIDDEN-namekind-source` | **PASS** | 33.97 ms，30 列，隐藏列已剔除 |
| `SC09-KTX-HIDDEN-namekind-table` | **PASS** | 29.77 ms，30 列，隐藏列已剔除 |
| `SC09-KTX-HIDDEN-identical` | **PASS** | `uniqueBodies=1`，`passedVariants=5` |
| `SC09-KTX-HIDDEN-concurrent-publish` | **PASS** | `total=23`，`coherent=10`，`failClosed=13`，`mixed=0`，`publishErr=null` |
| `SC09-KTX-HIDDEN-cleanup` | **PASS** | `rel_20261218_062644_418_c8993241` 恢复；`restoredColumnVisible=true` |

零泄露断言：五种写法响应体均不含 `rows`／`preview_rows`／`sample_rows`／`sample_values`／`enum_values`／`distinct_values`，且 `columns` 不含 `customer_name`。

### 2.3 Hive 名称解析臂（11/11 PASS）

脚本：`scripts/uat/req0282-sc09-hive.mjs`。身份：`hive_east`（`row_access: scoped`，`region='East'`）；MCP `127.0.0.1:57897/mcp`。

| 用例 | 结果 | 实测摘要 |
|---|---|---|
| `SC09-HIVE-initialize` | **PASS** | 200 |
| `SC09-HIVE-semantic` | **PASS** | 32.34 ms，`sourceName=lucy_hive_demo_orders_part` |
| `SC09-HIVE-physical` | **PASS** | 31.4 ms |
| `SC09-HIVE-conn-source` | **PASS** | 26.66 ms |
| `SC09-HIVE-namekind-source` | **PASS** | 24.12 ms |
| `SC09-HIVE-namekind-table` | **PASS** | 22.37 ms |
| `SC09-HIVE-identical` | **PASS** | `uniqueBodies=1` |
| `SC09-HIVE-unknown` | **PASS** | `source_not_found`（`feedback.category=input`） |
| `SC09-HIVE-schema-miss` | **PASS** | `source_not_found` |
| `SC09-HIVE-bad-namekind` | **PASS** | `invalid_arguments` |
| `SC09-HIVE-unauthorized-tool` | **PASS** | `source_not_found`（无数据权限 agent 强拒） |

### 2.4 Hive 隐藏列＋并发臂（9/9 PASS）

脚本：`scripts/uat/req0282-sc09-hive-hidden.mjs`（容器内官方快照合并＋重启与并发发布注入，收尾恢复）。身份：`hive_east`。隐藏列：`customer_id`。

| 用例 | 结果 | 实测摘要 |
|---|---|---|
| `SC09-HIDDEN-fixture` | **PASS** | `generationId=gen-req0282-uat`，hidden=`customer_id` |
| `SC09-HIDDEN-semantic` | **PASS** | 45.14 ms，`columns=[order_id,amount,dt,region]`（`customer_id` 已剔除），`partitionKeys=2` |
| `SC09-HIDDEN-physical` | **PASS** | 35.87 ms，同一列集，`partitionKeys=2` |
| `SC09-HIDDEN-conn-source` | **PASS** | 24.88 ms，同一列集，`partitionKeys=2` |
| `SC09-HIDDEN-namekind-source` | **PASS** | 22.28 ms，同一列集，`partitionKeys=2` |
| `SC09-HIDDEN-namekind-table` | **PASS** | 21.75 ms，同一列集，`partitionKeys=2` |
| `SC09-HIDDEN-identical` | **PASS** | `uniqueBodies=1` |
| `SC09-HIDDEN-concurrent-publish` | **PASS** | `total=20`，`coherent=20`，`failClosed=0`，`mixed=0`（发布窗口内无跨代混读） |
| `SC09-HIDDEN-cleanup` | **PASS** | 快照/容器恢复 |

零泄露断言：响应体不含 `rows`／`sample_values`／`enum_values`，隐藏列 `customer_id` 不在 `columns`。

## 3. SC-09-a…g 对账

| 用例（sc-09-joint.md） | KTX 证据 | Hive 证据 | 结果 |
|---|---|---|---|
| SC-09-a 语义名 | `SC09-KTX-semantic`／`SC09-KTX-HIDDEN-semantic` | `SC09-HIVE-semantic`／`SC09-HIDDEN-semantic` | **PASS** |
| SC-09-b 物理名 | `SC09-KTX-physical`／`SC09-KTX-HIDDEN-physical` | `SC09-HIVE-physical`／`SC09-HIDDEN-physical` | **PASS** |
| SC-09-c `conn.source` | `SC09-KTX-conn-source`／`SC09-KTX-HIDDEN-conn-source` | `SC09-HIVE-conn-source`／`SC09-HIDDEN-conn-source` | **PASS** |
| SC-09-d `nameKind:"source"` | `SC09-KTX-namekind-source`／`SC09-KTX-HIDDEN-namekind-source` | `SC09-HIVE-namekind-source`／`SC09-HIDDEN-namekind-source` | **PASS** |
| SC-09-e `nameKind:"table"` | `SC09-KTX-namekind-table`／`SC09-KTX-HIDDEN-namekind-table` | `SC09-HIVE-namekind-table`／`SC09-HIDDEN-namekind-table` | **PASS** |
| SC-09-f 未授权连接／工具负控 | `SC09-KTX-unknown`／`schema-miss`／`bad-namekind`；`SC09-KTX-HIDDEN-b1-referenced-reject`（隐藏引用列被官方管线拒） | `SC09-HIVE-unknown`／`schema-miss`／`bad-namekind`／`unauthorized-tool` | **PASS** |
| SC-09-g 鉴权与投影之间并发发布注入 | `SC09-KTX-HIDDEN-concurrent-publish`（23 请求：`coherent=10`／`failClosed=13`／`mixed=0`） | `SC09-HIDDEN-concurrent-publish`（20/20 相干，`mixed=0`） | **PASS** |

补充覆盖（同候选单测基线，非 Docker 臂）：`recommendedWindowHint` 与同代 `ktx.yaml` 绑定由 `webui/server/__tests__/req-0278-row-policy-scoped-metadata.test.ts`（18/18）覆盖；KTX `{sourceName, yaml}` 载体递归白名单投影由 `req-0282-sc09-ktx-hidden-publish.test.ts`（2/2）与 `req0282-read-source-resolution.test.ts`（17/17）覆盖，同候选合计 37/37 PASS＋`npm run typecheck` exit 0（见 `.superpowers/sdd/req0282-s5-closure/task1-unit-validation.md`）。

## 4. 发现与边界

1. **KTX 隐藏列 UAT 脚本恢复同会话 `lucy_begin_question`**：已提交脚本在 `640a7502` 重写时丢失了 `c5f4135c` 加入的同会话 begin 调用，干净栈上直接运行会被口径绑定门禁拦为 governance feedback。本次在未跟踪副本恢复该调用后实跑通过，并在同一 `test(req-0282)` 收口提交中把该调用恢复到受跟踪脚本（纯测试脚本修复，未改产品运行时代码）。
2. **SC-09 必须使用 `row_access: scoped` 身份**：使用默认 `demo_agent`（`demo_readonly`，非 scoped）时，隐藏台账下 `lucy_read_source` 在非 scoped 分支 `applyDiscoveryTrim` 对 KTX `{sourceName, yaml}` 载体 fail-closed 为 `field_exposure_unavailable`（零泄露，但不可用）。该路径不属于 SC-09 验收身份（Spec §3.4.3／sc-09-joint.md 明确 `row_access: scoped`），记为观察项；若后续要求非 scoped 身份也支持，需另开产品修复授权并重建镜像。
3. **历史归因取代**：2026-12-17 [隐藏列跑次](../2026-12-17-req0282-sc09-hidden/report.md) 把 KTX 隐藏列臂 BLOCKED 归因为「SAG 口径绑定 `caliber_binding_unresolved`、demo 夹具无法建立 trimmed 绑定」。本轮实测证明直接失败原因是「测试脚本缺同会话 begin」＋「使用了非 scoped 身份」，并非 SAG 绑定不可建立；历史跑次文本按纪律保留原文，本报告与收口后的 `suite.md`／`sc-09-joint.md` 现值判定以本跑次为准。
4. **镜像按栈不同但同候选源码**：KTX 用 `project-lucy:demo`（`85f56a61be30…`），Hive 用 `project-lucy:hive-demo`（`6c403a512b13…`，由既有 `v0430-hive-93c5a3c8` 打标）；两栈 `/api/health` 均回报 `gitSha=93c5a3c8…`、`gitDirty=false`、`lucyVersion=0.43.0`、`bundledKtxVersion=0.16.0`，且 `git diff 93c5a3c8..5e8207f3 -- webui` 为空。本轮未重建镜像（本机外网不可达，uv 拉取失败）。
5. **宿主 Node 版本**：宿主为 v24.13.1（`.nvmrc` 要求 22，本机无 nvm 22 可用）；定向单测与 `tsc --noEmit` 在 v24.13.1 下通过，如实记录。
6. **Hive 网络观察**：`docker-compose.hive-demo.yml` 固定网络名 `lucy-hive-demo`，单栈运行时出现「网络非本项目创建」的 compose 警告，不影响本轮结果。

## 5. 收尾记录

- KTX 栈：`docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-uat-req0282-s5 down` 退出码 0（未加 `-v`）；`docker compose -p lucy-uat-req0282-s5 ps -a` 无残留；一次性容器 `lucy-req0282-sc09-ktx` 已删除；named volume `lucy-uat-req0282-s5_lucy-demo-data` 保留。
- Hive 栈：`docker compose -f deploy/compose/docker-compose.hive-demo.yml --profile lucy -p lucy-hive-demo-s5 down` 退出码 0（未加 `-v`）；无残留容器；named volume `lucy-hive-demo-s5_lucy-data` 保留。
- 证据 JSON 已确认不含 Bearer／token 明文；临时 scoped token 仅存 worktree 忽略目录 `inbox/req0282-s5/scoped-token`（0600），未入库。工作树在本报告落盘前 `git status --porcelain` 为空（不计 `inbox/`）。

## 6. 未覆盖与说明

- SC-01–SC-08 不随本跑次复跑，沿用 2026-12-17 lean 纯 MCP 16/16（`gitSha=2062db43`，[报告](../2026-12-17-req0282-lean/report.md)）；本跑次补齐 SC-09 四臂。
- `recommendedWindowHint` 同代绑定未由 Docker 隐藏列脚本逐字段断言，由同候选单测（`req-0278-row-policy-scoped-metadata.test.ts` 18/18）覆盖。
- 本跑次只做隔离 `lean`＋HiveServer2 4.0.0 的纯 MCP 面验证，不做客户环境／发布取证，不动 `v0.43.0` 标签（已切 `f55b9b68`）。
