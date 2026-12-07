# UAT-SUITE-BULK-TABLE-ONBOARD 跑次 2026-12-07-cursor-bto-r2

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0162 大批量选表导入／启用写韧性 UAT r2 复验报告（含 target-10k 冷启与 XL 排雷） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Cursor Agent（独立分支 `fix/v040-b4-0162-target10k`） |
| 委托人 | xingchen |
| 基于材料 | `UAT-SUITE-BULK-TABLE-ONBOARD` / `REQ-0162` Spec & Plan / `bto-r1` 报告 / `REQ-0186` `target-10k` Spec & `b1-t10k` 记录 / 本次隔离栈实测产物 |
| 适用范围 | `fix/v040-b4-0162-target10k` 分支内阶段一（`target-10k` 冷启与 `XL` 排雷）及阶段二（`REQ-0162` 2,000–5,000 表合同 r2 复验）；暂不改 `lucy-v0.40` 主干总账／测试台索引 |
| 输出位置 | `docs/qa/uat/suites/bulk-table-onboard/runs/2026-12-07-cursor-bto-r2/report.md` |
| Suite | `UAT-SUITE-BULK-TABLE-ONBOARD` |
| 环境 | 独立 compose 项目 `lucy-b4-0162-t10k`（**2C/4Gi** 硬限制：`NanoCpus=2000000000`、`Memory=4294967296`），镜像 `project-lucy:b4-0162-t10k`（`sha256:31796f6c39036464a28ca4f620f7edbebf7fe6f90f59e29d5db3cb26f6ca9e6c`，`linux/arm64`，`gitSha=babd96eee9106686c9965d3e1f4162dffecb0ad2`，`gitDirty=false`），WebUI `http://127.0.0.1:55486`，MCP `http://127.0.0.1:57986/mcp`，真实前台 Chromium `1920×1080`；浏览器耗时与 API 耗时分列 |
| 结果 | **PASS**（分支内 `BTO-R0` + `BTO-01`–`BTO-08` 全 9 项 **PASS**；**不代表 ≥8k 规模闸转绿，仅对齐 REQ-0162 现行 2k–5k 合同；待批 2A 完成后合入**） |

## 总判与声明

| 判定 | 说明 |
|---|---|
| **PASS（分支内复验通过）** | 在独立隔离 `target-10k`（2C/4Gi）栈及干净提交 `babd96ee`（`gitDirty=false`）镜像上完成：1）阶段一冷启稳定 `healthy`（24s 就绪、`0× webui-replace`、`0× startup_deadline`、`20/20` 探测无 reset），`npm run uat:scale-baseline:check:target-10k` 跑前／跑后均退出 `0`（MySQL 8,001 + XL 12,000 = 20,001 表，`uat_scale_mysql_xl` 实测可选表 12,000 张）；2）阶段二 `BTO-R0` 与 `BTO-01`–`BTO-08` 真实前台 Chromium `1920×1080` 全量 **PASS**（`BTO-01` 勾选 2,000 表 40/40 批一次通过、`BTO-02` 勾选 5,000 表 100/100 批一次通过、`BTO-03`–`BTO-08` 全绿），容器峰值内存 `2,017.1 MiB`（＜4,096 MiB）、`oom_kill=0`、`RestartCount=0`。**边界声明：本次通过不代表 ≥8k 规模闸转绿，仅对齐 `REQ-0162` 现行 2k–5k 合同；暂不修改 `lucy-v0.40` 主干总账／测试台状态，待批 2A 完成后合入。** |

---

## 阶段一根因定位与修复摘要（`target-10k` 冷启稳定性 & `XL 0`）

1. **2C/4Gi 冷启 `webui-replace` / `startup_deadline` / health 抖动成因与修复**：
   - **成因**：10k 规模夹具冷启时，`onReady` 立即并发拉起 `inferredMaintainer` 与 `diagnosticSnapshot` 首轮扫描，与 `prewarmDisplaySnapshots()` 争抢 2C CPU 及 SQLite/磁盘 I/O；同时 `semantic-layer.ts` 的 `listSourcesWithManifests` 对每张表调用 `manifestTableIsEnabled([...enabledNames], ...)`（8,000+ 表形成 $O(n^2)$ 扫描且无事件循环让出），`catalog-reload.ts` 与 `enabled-tables.ts` 同步重复 `parseYaml` 5.2 MiB `uat_scale_mysql.yaml`，触发事件循环 stall 检测与 `webui-replace` / `startup_deadline`。
   - **修复**（`3eae6266`、`5ad425eb`、`babd96ee`）：在 `webui/server/runtime/readiness.ts` 新增 `whenWebuiReady()`，在 `webui/server/index.ts` 将后台 `inferredMaintainer` 与 `diagnosticSnapshot` 首次执行延后至预热完成之后；`listSourcesWithManifests` 改用预建 `Set` 的 $O(1)$ 启用表查表并按 1,000 行让出事件循环；`catalog-reload.ts` / `enabled-tables.ts` / `import-scope.ts` 统一走 `catalog-yaml-cache` 与 `Intl.Collator`；并把 ≥128 KiB 大 YAML 解析卸载到独立 `worker_threads`（`yaml-parse-worker.mjs` / `yaml-parse-async.ts`）。
2. **`uat_scale_mysql_xl` `XL 0` / `live-tables=0` / `names-only 400 READ_FAILED` 成因与修复**：
   - **成因**：1）`docker-entrypoint.sh`（及 `seed-target-3m.mjs` / `seed-target-10k.mjs`）原先在 `ktx.yaml` 保留明文密码而非 `file:.ktx/secrets/<id>-password`，导致直连元数据通道（`openMetadataChannel`）拒绝回退/不可用；2）`live-tables.ts` 直连通道沿用 `TABLE_LIST_MAX_ROWS=5000` 截断上限（`XL` 12,000 表被判 truncated 归零），且未回传 `channel.truncated`；3）`schema-structure.ts` 在无直连通道走 `ktx sql` fallback 时，12,000 表 `names-only` 查询触及 `SCHEMA_STRUCTURE_MAX_ROWS` 返回 `400 READ_FAILED`。
   - **修复**（`3eae6266`、`5ad425eb`）：`docker-entrypoint.sh`（`ensure_demo_file_passwords`）与 `seed-target-3m.mjs` / `seed-target-10k.mjs` / `seed-large-schema-fixtures.sh` 将夹具 MySQL 密码外置为 `.ktx/secrets/<id>-password` 并写入 `file:` 引用；`live-tables.ts` 与 `schema-structure.ts` 对直连通道放开至 `CATALOG_TABLE_NAME_LIMIT`（30,000）并以 `channel.truncated` 精确判定截断；`live-table-discovery.ts` 与 `schema-structure.ts` 对 `names-only` 在 `ktx sql` 通道使用更稳健分批与分页上限。
3. **阶段一验证结果**：
   - 冷启 **24s** 进入 `healthy`，20 秒连续探测 `20/20 ok / 0 fail`，`webui-replace` / `startup_deadline` 日志计数 **0**，`RestartCount=0`。
   - 跑前 `water-level.json`：`uat_scale_mysql_xl` `live-tables=12000`（`status=ok`，`readChannel=metadata`，`139 ms`）；`names-only` `schema-structure` 返回 `200`（`tableCount=12000`，`3297 ms`）。
   - `npm run uat:scale-baseline:check:target-10k` 跑前与跑后均 **PASS**（exit `0`；`20,001` 发现表，`4294967296` 内存 / `2000000000` CPU 硬上限未放宽）。

---

## 阶段二根因定位与修复摘要（`REQ-0162` BTO-01 超时风暴 & 写窗事件循环停顿）

1. **`bto-r1` `BTO-01` 读结构超时风暴成因与修复**：
   - **成因**：`schema-structure.ts` 的 `ktxBatchRun` 路线虽在 `schema-structure-batch.ts` 有批量 SQL，但缺少直连时的 fallback 批量路径仍逐表串行执行 `ktx sql`（50 表×单次启动开销导致每批 ~10.5–11s 触发 10s 单表/批超时循环），且客户端在 `prepareSchemaStructure.ts` 缺少中断传播（`AbortSignal`）与对 `batchRun` 的统一批读复用。
   - **修复**（`3eae6266`）：为 `schema-structure.ts` 的 `ktx` 路径统一接入 `readMysqlTablesBatch` 批量 `INFORMATION_SCHEMA.COLUMNS` 读取并保持直连优先（140+ 批实测 p50 约 `820–853 ms`、0 超时）；`prepareSchemaStructure.ts` 与 `SchemaStructurePrep.tsx` 补齐 `AbortSignal` 取消传递与状态清理；新增单测覆盖批读与取消路径。
2. **大规模写窗（2k/5k 增量上传与 15k 启用保存）事件循环停顿成因与修复**：
   - **成因**：1）`admin/import-scope.ts` 在 10k+ 表 `diff` 与 `readManifestTables` 中逐文件同步 `parseYaml` 5.2 MiB `uat_scale_mysql.yaml` 并多次触发 `localeCompare`（`5ad425eb` 修复为 `readCatalogYaml` + `readManifestTableRefs` + `Intl.Collator` + `setImmediate` 让出）；2）`catalog-assets.ts` 与 `source-name-registry.ts` 在 `validate` / `upload` 分批发布 1.3–5.2 MiB Manifest 时同步 `yaml.parse` 单次耗时高达 ~9–19s 冻结主事件循环，导致 `BTO-02` 末段触发 `webui-replace: confirmed_stall` 与 VM 内存叠加压力。
   - **修复**（`babd96ee`）：新增 `yaml-parse-worker.mjs` 与 `yaml-parse-async.ts`（单复用 `Worker` + 15s 空闲回收内存，≥128 KiB YAML 异步离线程解析）；`catalog-assets.ts`、`source-name-registry.ts`、`catalog-yaml-cache.ts` 全路径接入异步离线程解析且在 `validateCatalogAsset` 复用 `seedManifestParseCache` 消除重复解析。实测分批上传峰值耗时由 ~5,235–5,747 ms 降至 **777 ms**（BTO-03）且全程 **0** 次 `confirmed_stall` / `webui-replace`。

---

## 可选表实测水位

| 来源 | 实测 | 判定 |
|---|---|---|
| `uat_scale_mysql` 物理表／启用表 | 8,001 表 / 8,000 已启用（总启用 8,015 → 跑后 15,615） | 满足 `target-10k` 基线 |
| `uat_scale_mysql_xl` `live-tables` | **12,000**（`status=ok`，`readChannel=metadata`，`139 ms`） | ≥2,000 & ≥5,000 → **同时满足 BTO-01 & BTO-02** |
| `uat_scale_mysql_xl` `names-only` `schema-structure` | **200 OK**（`namesOnly=true`，`tableCount=12000`，`3,297 ms`） | 正常返回全量 12,000 表名 |
| `BTO-01` 抽屉可选表（`BTO-08` 取消续跑后） | **11,400**（已导入 600 张） | ≥2,000，实勾 **2,000** |
| `BTO-02` 抽屉可选表（`BTO-01` 完成后） | **9,400**（已导入 2,600 张） | ≥5,000，实勾 **5,000** |

证据：`water-level.json`、`baseline-pre-check.txt`、`baseline-post-check.txt`。

---

## 用例结果（`UAT-SUITE-BULK-TABLE-ONBOARD` r2）

| 用例 | 对应 SC | 判定 | 实测证据摘要 |
|---|---|---|---|
| `BTO-R0` | — | **PASS** | `/api/health` 200（`ktxRuntime.ready=true`）、`/api/readyz` 200；Chromium 登录并打开 `/connections` 连接卡 `uat_t3m_scale` 可见；`bto-r0-connections.png` |
| `BTO-03` | SC-03 | **PASS** | 通过 `AddSchemaDrawer` 添加 `uat_scale_mysql_xl` 并勾选 **350** 表：3 批 upload，前 2 批 `deferCatalogReload=true` 且 `reloadStatus="deferred"`，末批 `deferCatalogReload=false` 且 `reloadStatus="success"`（`739 ms`）；`/api/sources` 见 XL 350 表；`bto03-network.json`、`bto-03-done.png` |
| `BTO-08` | SC-08 | **PASS** | 读取消（勾选 600）：中断读取，文案 `已取消读取。`；写取消（再勾 600，累计目标 950）：第 4 批写入后取消（`writeCancelUploads=4`，均 `deferCatalogReload=true`），文案 `已取消写入。已写入 600/950 张表到 Manifest，可再次打开继续。`；Manifest 实存 **600** 表；重开抽屉剩余可选 **11,400** 表；`bto08-network.json`、`bto-08-after-*.png` |
| `BTO-01` | SC-01 | **PASS** | 前台勾选 **2,000** 表：读结构 **40/40** 批 `200 OK`（`0` failed / `0` deferred / `0` rejections），readProgress 连续推进至 2,000；18 批 Manifest upload（17×deferred + 1×success）；完成后 XL `/api/sources` 增至 **2,600** 表；`bto01-network.json`、`bto-01-selected.png`、`bto-01-done.png` |
| `BTO-02` | SC-02 | **PASS** | 剩余 9,400 可选表中前台勾选 **5,000** 表（未缩表）：读结构 **100/100** 批 `200 OK`（`0` failed / `0` deferred / `0` rejections）；51 批 Manifest upload（50×deferred + 1×success）；完成后 XL `/api/sources` 增至 **7,600** 表；`bto02-network.json`、`bto-02-selected.png`、`bto-02-done.png` |
| `BTO-04` | SC-04 | **PASS** | `/connections/enabled-tables?connection=uat_t3m_scale&schema=uat_scale_mysql_xl` 全选 **7,600/7,600** 表并保存：**单次**非 `dryRun` `PUT /enabled-tables`（`200 OK`，`written: true`），连接 `enabledTables` 由 `8,000` 增至 `15,600`；`bto04-puts.json`、`bto-04-before-save.png`、`bto-04-after-save.png` |
| `BTO-05` | SC-05 | **PASS** | 首笔 `PUT` 在途时并发发送第二笔非 `dryRun` `PUT`：返回 **429** `CONFIG_WRITE_BUSY`（`9 ms`），`secondNotPersisted=true`（`postEnabledCount=15600`）；`bto05-second-put.json` |
| `BTO-06` | SC-06 | **PASS** | 写窗内轮询 `/api/sources`、`/api/admin/roles?limit=10`、`/api/project` 共 **30** 次：全部 `200 OK`，**0×**`DISPLAY_SNAPSHOT_BUSY`；`bto06-display.json` |
| `BTO-07` | SC-07 | **PASS** | 同窗签发 `demo_agent` MCP token 并调用 `initialize` + `tools/call lucy_catalog`：**200 OK**；`bto07-mcp.json` |

---

## 分列计时（浏览器耗时 vs API 耗时）

### 门禁格式摘要

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 78175 ms | 32086 ms |

### 全用例分列明细

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| `BTO-R0` 登录 + `/connections` 连接卡就绪 | 前台 | 总 `13,279 ms`（登录 `395 ms`，连接卡 `9,600 ms`） | `/api/health` `4 ms`；`/api/readyz` `1 ms` |
| `BTO-03` 350 表 names + 选择 + 分批写完 | 前台 | names `11,173 ms`；选表 `8,803 ms`；提交 `20,712 ms` | 读结构 7 批总 `4,931 ms`（p50 `806 ms` / max `885 ms`）；upload max `777 ms`（末批 `739 ms`）；`/api/sources` `40 ms` |
| `BTO-08` 读取消（600 表）+ 写取消（600→600/950）+ 重开 | 前台 | 读取消 `11,135 ms`；写取消 `20,899 ms`；重开 names `7,097 ms` | `schema-manifest` 校验 `26 ms` |
| `BTO-01` **2,000 表**前台读列与 Manifest 导入 | 前台 | 选表 `28,205 ms`；读列+分批写 `78,175 ms` | 40 批读列总 `32,086 ms`（min `5 ms` / p50 `820 ms` / p95 `870 ms` / max `971 ms`）；末批 reload `1,138 ms`；`/api/sources` `302 ms` |
| `BTO-02` **5,000 表**前台读列与 Manifest 导入 | 前台 | names `5,809 ms`；选表 `54,954 ms`；读列+分批写 `218,632 ms` | 100 批读列总 `87,987 ms`（min `5 ms` / p50 `853 ms` / p95 `911 ms` / max `2,420 ms`）；末批 reload `1,718 ms`；`/api/sources` `87 ms` |
| `BTO-04` 启用表全选 **7,600** 表一次保存 | 前台 | 页面就绪 `256 ms`；保存收敛 `10,943 ms` | 单次非 dryRun `PUT /enabled-tables` `3,922 ms` |
| `BTO-05` 并发第二笔非 dryRun `PUT` 拦截 | API | — | `429 CONFIG_WRITE_BUSY` `9 ms` |
| `BTO-06` 写窗 30 次展示读轮询 | API | — | 30 次均 `200`（max `3,584 ms`，0× `DISPLAY_SNAPSHOT_BUSY`） |
| `BTO-07` 同窗 MCP `lucy_catalog` | MCP | — | token 签发 `745 ms`；`initialize` `114 ms`；`lucy_catalog` `26 ms` |

---

## 容器稳定性与资源观测（2C/4Gi）

- 容器限制：`NanoCpus=2000000000`（2 核）、`Memory=4294967296`（4 GiB），未设置 `UAT_T3M_RELAX_RESOURCE`。
- 全程 116 次 cgroup 采样（每 5s）：`maxCurMiB=1,875.1 MiB`，`maxPeakMiB=2,017.1 MiB`，`minVmAvailMiB=2,882.5 MiB`，`oomKills=0`，`RestartCount=0`。
- 容器日志全程 `webui-replace` / `startup_deadline` 次数：**0**。
- 跑后 `/api/health`：`status="ok"`、`ktxRuntime.ready=true`、`selfHeal.phase="normal"`、`displayBusy.busy=0`、`eventLoop.p99Ms=132.514`、`eventLoop.maxMs=343.671`、`execution.status="ok"`、`verification.state="verified"`（`执行层已加载 13 个连接`）。

---

## 产物清单

- 运行脚本与元数据：`driver-r2.mjs`、`env-meta.txt`、`image-digest.txt`、`health-pre.json`、`health-post.json`、`water-level.json`、`baseline-pre-check.txt`、`baseline-post-check.txt`
- 观测与网络 JSON：`observations.jsonl`、`summary.json`、`bto01-network.json`、`bto02-network.json`、`bto03-network.json`、`bto04-puts.json`、`bto05-second-put.json`、`bto06-display.json`、`bto07-mcp.json`、`bto08-network.json`
- 前台 1920×1080 截图：`bto-r0-connections.png`、`bto-03-done.png`、`bto-08-after-read-cancel.png`、`bto-08-after-write-cancel.png`、`bto-01-selected.png`、`bto-01-done.png`、`bto-02-selected.png`、`bto-02-done.png`、`bto-04-before-save.png`、`bto-04-after-save.png`
