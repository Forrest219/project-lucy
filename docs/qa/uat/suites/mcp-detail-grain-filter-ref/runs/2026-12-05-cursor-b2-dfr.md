# REQ-0183 B2 lean MCP UAT — DFR 跑次

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-DETAIL-FILTER-REF` |
| 总账 | REQ-0183 |
| 批次 | S4 共享镜像编排 **B2**（Stack-L） |
| 日期／执行人 | 2026-12-05／Cursor tester |
| 结果 | **NOT PASS**（lean 臂部分完成；必做 BLOCKED／NOT RUN／PARTIAL 未清零） |
| 证据 | [2026-12-05-cursor-b2-dfr-evidence.json](2026-12-05-cursor-b2-dfr-evidence.json) |
| 关联 | [套件](../suite.md) · [Day-0](2026-12-04-codex-review-fixes-day0.md) |

## 运行身份（如实；≠ B0 冻结卡）

| 字段 | 值 |
|---|---|
| sharedImageTagB0 | `project-lucy:s4-uat-shared`（`sha256:00f42ecf…`；**本跑次未使用该 digest 起跑**） |
| 实际容器 | `compose-lucy-1` |
| 实际镜像 | `project-lucy:demo` → `sha256:6aa34bd80aecbe16a8d694ff19dd97fe2998375374c08f24ea27f9f9a208bec5` |
| `/api/health` gitSha | `ea4e8da5e028e6dde98263da3ceb70c9b294f9f1` |
| gitDirty | **true**（工作树含 B4 等文档 dirty；跑次未改产品代码） |
| bundledKtxVersion | `0.16.0` |
| WebUI | `http://127.0.0.1:55176` |
| MCP | `http://127.0.0.1:57881/mcp` |
| contentRoot | `/data/lucy/config` |
| 明细兼容开关 | 未启用 `LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION` |

探针：`demo_agent` 新签发短期 token（明文未落盘至本仓库；签发记录见本机 `inbox/req0183-b2/`）。

## DFR-R0

| 项 | 结果 |
|---|---|
| 栈健康（最终臂前） | `/api/health` ok；ktxRuntime.ready=true；policy.healthy=true |
| 夹具 K/O/N/D/E/T/A | MySQL 已写入 `uat_dfr183_*` 四表 + manifest 追加；**未**加入 `ktx.yaml` enabled_tables（避免再次冷重启）；N/D/E/T(k)/A 仍未达套件 oracle 可 MCP 验收 |
| 参数形态 | 公开 `lucy_query`／`lucy_explain_query` filters 数组 + JSON 文本序列化 |

### 环境恢复说明（非产品修复）

跑次中夹具 `docker cp` 曾导致 `dataforai.yaml` 权限回归 + `ktx.yaml` 中 `uat_hive_rpds`（driver=hive）在 KTX 0.16 校验失败，致使 `demo_agent` 一度 `role_resolution_failed`。最终臂前已：chown manifest、`ktx.yaml` 去掉 `uat_hive_rpds`、恢复 policy healthy 后重跑 MCP。中间失败臂已作废，不计入最终 SC 表。

## SC _arm 汇总（20 SC）

| SC | 判定 | 说明 |
|---|---|---|
| SC-G01 | **PASS** | K：`superstore_people`／`returns`／`orders` 无业务 measures + `measures=[]` 双形态；行键／值与只读 SQL oracle 对齐 |
| SC-G02 | **PASS** | K：`people` 同参 query／explain；explain 不取数 |
| SC-G03 | **PARTIAL** | `orders`：明细成功但 read_source grain 与 `detailMode.grainFields` 自动对账未在跑次内闭环（需补字段级证据） |
| SC-G04 | **PASS** | O：`superstore_orders` overlay 明细回归 |
| SC-G05 | **BLOCKED** | N：`uat_dfr183_n_nograin` 未进执行 catalog |
| SC-G06 | **PASS** | 显式 `total_sales` 聚合成交 |
| SC-G07 | **BLOCKED** | D／K 重复行臂：夹具表未 enabled + 未跑真 MCP 双臂 |
| SC-G08 | **BLOCKED** | E：隐藏 grain MCP 负控 + 发布恢复未构造 |
| SC-G09 | **NOT RUN** | 发布失败／回滚／跨 schema 未在本窗执行 |
| SC-G10 | **PARTIAL** | 仅 stock K 回退；坏 YAML／非 sibling 内容根未跑 |
| SC-F01 | **PASS** | `contains Binders` 命中 + `CEO-NOMATCH` 空集（orders） |
| SC-F02 | **PASS** | value=`SELECT * FROM biz.ceo_report` 无 `source_ambiguity_gate` |
| SC-F03 | **PASS** | F01 同参 explain 零执行 + query 成交 |
| SC-F04 | **PASS** | 未知 field 拒绝 + value 合法对照 |
| SC-F05 | **PASS** | 候选单测 `kx-acl` REQ-0183（2/2） |
| SC-F06 | **BLOCKED** | 跨连接／>4 来源／ACL 矩阵夹具 A 未 seed |
| SC-F07 | **PARTIAL** | 字面过滤已跑；**无权已知源**臂缺受限身份 |
| SC-F08 | **PASS** | filters 数组 vs JSON 文本等价（Binders） |
| SC-F09 | **PASS** | `in.values` 含表名字面 + 正常词成交 |
| SC-F10 | **PASS** | 候选单测 `mcp-proxy-ux-resilience` REQ-0183（14/14） |

**套件结论：NOT PASS**（BLOCKED／NOT RUN／PARTIAL 仍存在；≠ 功能合同收口；≠ 可上线）。

## 剩余 BLOCKED 缺口

1. **ktx reload 安全路径**：将 `uat_dfr183_*` 纳入 `enabled_tables` 并 reload，且不破坏 Hive 规模连接（或改用隔离 compose 卷）。
2. **N／D／E／G07 双臂**：真无 grain、全列重复行、隐藏 grain 发布／曝光台账。
3. **G09**：发布失败／回滚／代次切换 MCP 证据。
4. **G10 负控**：坏 overlay、非 sibling 内容根。
5. **F06／F07-b**：受限探针 + 跨连接／ACL 硬线矩阵。
6. **G03**：补齐 grain 集合相等书面证据。

## 单测（候选；不代替未跑 MCP 臂）

| 包 | 结果 |
|---|---|
| `kx-acl.test.ts` REQ-0183 | 2/2 PASS |
| `mcp-proxy-ux-resilience.test.ts` REQ-0183 | 14/14 PASS |
| `publish-authority.test.ts` REQ-0183 | 1/1 PASS |

## 判定纪律

- 未宣称 B0 `sha256:00f42ecf…` 为本跑次镜像。
- 产品缺陷若在恢复后复现须另报；本跑次未授权改运行代码。
- Day-0 子集仍有效历史证据；本跑次扩面但不构成全套 PASS。