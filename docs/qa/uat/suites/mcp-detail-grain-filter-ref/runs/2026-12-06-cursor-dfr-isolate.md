# REQ-0183 isolate lean MCP UAT — DFR 跑次

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-DETAIL-FILTER-REF` |
| 总账 | REQ-0183 |
| 批次 | Track C 隔离 lean（`lucy-dfr-0183`） |
| 日期／执行人 | 2026-12-06／Cursor tester |
| 结果 | **NOT PASS**（20 SC：PASS 15／BLOCKED 2／PARTIAL 3／FAIL 0／NOT RUN 0；必做 BLOCKED／PARTIAL 未清零） |
| 证据 | [2026-12-06-cursor-dfr-isolate-evidence.json](2026-12-06-cursor-dfr-isolate-evidence.json) |
| 关联 | [套件](../suite.md) · [B2](2026-12-05-cursor-b2-dfr.md) · [Day-0](2026-12-04-codex-review-fixes-day0.md) |
| Runner | `inbox/req0183-isolate/run-dfr-isolate.mjs`（token 仅 `inbox/req0183-isolate/.token`，chmod 600，明文未写入本仓库） |

## 运行身份（如实）

| 字段 | 值 |
|---|---|
| 实际容器 | `lucy-dfr-0183-lucy-1`／DB `lucy-dfr-0183-demo-db-1` |
| 实际镜像 | `project-lucy:demo` → `sha256:467d92300beabe4c219964238c2fc8309c83e3814a812a464116ebb8a5c1a48c` |
| `/api/health` gitSha | `ea4e8da5e028e6dde98263da3ceb70c9b294f9f1` |
| gitDirty | **true** |
| bundledKtxVersion | `0.16.0` |
| WebUI | `http://127.0.0.1:55192` |
| MCP | `http://127.0.0.1:57892/mcp` |
| contentRoot | `/data/lucy/config` |
| 明细兼容开关 | 未启用 `LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION` |
| 探针 | `demo_agent` 短期 token（isolate inbox，未打印） |

**未触碰** `compose-lucy`（55176）与 `lucy-wpt-0146`（55191）；未执行 `demo:upgrade`／`--fresh`／`down -v`。

## DFR-R0

| 项 | 结果 |
|---|---|
| 栈健康 | `/api/health` ok；ktxRuntime.ready；policy.healthy；execution.activation=current（验后） |
| 夹具 | MySQL `uat_dfr183_*` 五表；manifest／`ktx.yaml` enabled_tables／`access.yaml` demo_readonly 已扩；**isolate 卷内**允许改配置 |
| 发布／索引 | `POST /api/semantic-assets/reindex` 成功后建立 publish-workbench baseline；空列 N 与 `semantic-layer/**/_exposure` 均会使 KTX reindex 失败，已避开 |
| 字段暴露 | 曾误写 `expected-ledgers.json` 导致 `expectedSetRequired=true` 全员 `field_exposure_unavailable`；跑次内以 trusted-empty 修复并重启后恢复 |

### 相对 B2 的环境差异

B2 在共享 `compose-lucy` 上因 Hive／冷重启风险**未** enable 夹具表。本跑次在隔离卷内 enable＋reindex，因而 G07 等真 MCP 臂可达。

## SC _arm 汇总（20 SC）

| SC | 判定 | 说明 |
|---|---|---|
| SC-G01 | **PASS** | K：people／returns／orders 无 measures + `measures=[]`；行键与只读 SQL oracle 对齐；`grain_row_projection` |
| SC-G02 | **PASS** | K：people 同参 query／explain；explain `executed=false` |
| SC-G03 | **PASS** | orders：`read_source` yaml grain 集合＝explain／detail `grainFields`＝`superstore_orders.row_id` |
| SC-G04 | **PASS** | O：orders overlay `governed_overlay` 明细回归 |
| SC-G05 | **BLOCKED** | N：KTX 0.16 拒绝 `columns:[]`（reindex 失败）；有列无 pk 仅得 `row_identity_unproven`，**不是** `no_grain` |
| SC-G06 | **PASS** | 显式 `total_sales` 聚合成交 |
| SC-G07 | **PASS** | D：`uat_dfr183_d_dup` → `row_identity_unproven`；K：`uat_dfr183_k_dup` SAME 业务值 2 行成交 |
| SC-G08 | **BLOCKED** | E：`semantic-layer/_exposure` 会令 KTX 当 overlay 失败；仅改 overlay grain=`secret_grain` 时请求**成交且泄露** `secret_grain`（无安全台账路径） |
| SC-G09 | **PARTIAL** | 移走 live overlay 后仍可从已发布 blob 成交（deny 未触发）；恢复后成交。完整发布失败／回滚／跨 schema 未闭环 |
| SC-G10 | **PARTIAL** | stock K `manifest_pk` 回退已验；坏 YAML／非 sibling 内容根未跑 |
| SC-F01 | **PASS** | T：`uat_dfr183_text` contains CEO 命中 + 空集 |
| SC-F02 | **PASS** | SQL 字面 value 成交，无 `source_ambiguity_gate` |
| SC-F03 | **PASS** | 同参 explain 零执行 |
| SC-F04 | **PASS** | 未知 field 拒绝 + value 合法对照 |
| SC-F05 | **PASS** | 候选单测 `kx-acl` REQ-0183（2/2） |
| SC-F06 | **PARTIAL** | 跨连接／越权源拒绝已见（`table_forbidden:ops_calls`）；＞4／行策略／暴露／绑定全矩阵未齐 |
| SC-F07 | **PASS** | 可见／无权表名字面作过滤值成交，无歧义门闩，不增目标源 |
| SC-F08 | **PASS** | filters 数组 vs JSON 文本等价 |
| SC-F09 | **PASS** | `in.values` 含表名字面 + 正常词成交 |
| SC-F10 | **PASS** | 候选单测 `mcp-proxy-ux-resilience` REQ-0183（14/14） |

**套件结论：NOT PASS**（BLOCKED／PARTIAL 仍存在；≠ 功能合同收口；≠ 可上线）。

## 相对 B2 计数

| 判定 | B2（2026-12-05） | 本 isolate（2026-12-06） |
|---|---|---|
| PASS | 11 | **15** |
| PARTIAL | 3 | **3** |
| BLOCKED | 4 | **2** |
| NOT RUN | 1 | **0** |
| FAIL | 0 | **0** |

主要解锁：G07（D+K 真 MCP）、F07、G03、夹具表进 catalog。仍卡：G05 真 `no_grain`、G08 隐藏 grain 安全台账、G09／G10／F06 负控全矩阵。

## 剩余 BLOCKED／PARTIAL 缺口

1. **G05 N**：产品／KTX 合同下无法发布空列来源；需另定「真无 grain」可索引夹具形态或合同修订。
2. **G08 E**：不能把 `_exposure` 放进 KTX 扫描的 semantic-layer；需经发布台账／field-exposure 正式路径注入 exclusion，且不得泄露 `secret_grain`。
3. **G09**：发布失败／回滚／跨 schema／代次切换完整矩阵。
4. **G10**：坏 YAML／非 sibling 内容根负控。
5. **F06**：＞4 来源／行策略／暴露／绑定硬线全矩阵（跨连接拒绝已有部分证据）。

## 单测（候选；不代替未闭合 MCP 负控）

| 包 | 结果 |
|---|---|
| `kx-acl.test.ts` REQ-0183 | 2/2 PASS |
| `mcp-proxy-ux-resilience.test.ts` REQ-0183 | 14/14 PASS |
| `publish-authority.test.ts` REQ-0183 | 随 vitest 过滤执行 |

## 判定纪律

- 未宣称共享 B0 `s4-uat-shared` digest 为本跑次镜像。
- 本跑次未改产品运行代码；仅 isolate 卷内夹具／配置／索引。
- 套件仍 **NOT PASS**；不得升 S5／功能合同收口／可上线。
