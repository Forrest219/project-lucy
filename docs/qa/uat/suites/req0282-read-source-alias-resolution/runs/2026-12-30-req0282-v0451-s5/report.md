# REQ-0282（v1.3 / LUCY-044）· v0.45.1 S5 功能合同全真收口验收

2026-12-30（Asia/Shanghai）· **PASS** · S5 功能合同收口 · [套件](../../suite.md) · [用例](../../cases.md#upgrade-0451) · [夹具](../../fixtures.md#upgrade-0451) · [历史 0.43.0 联合跑次](../2026-12-18-req0282-sc09-joint/report.md) · [证据](evidence.json)

## 1. 运行范围、基线首败与候选身份

- **候选身份**：独立工作树分支 `feat/req0282-lucy044-s5`（基于最新 `origin/main` `f6e21572b`），提交 `ebb23049a9859321a75973077ad64b6fb16ec70b`（`gitDirty=false`，`lucyVersion=0.45.1`，`bundledKtxVersion=0.16.0`），本地隔离构建镜像 `project-lucy:req0282-s5`（`linux/arm64`，config `sha256:02bbe8dadc3ef6cc5893051d5883fb1bc99f36d92c`）。
- **改前基线对照**：`project-lucy:req0363-s5`（`gitSha=6141cdb0b96b0362d7b65f1f2e2f5f922569a066`，`gitDirty=false`，`lucyVersion=0.45.1`，`bundledKtxVersion=0.16.0`）。
- **首败固定（SC-11 权限越界回归）**：在改前基线 `6141cdb0b` 上，仅授予规范工具 `data_schema_get` 的合成业务角色 `uat_0282_reader_canon` 调用 `tools/list` 仍暴露 `view: "freshness_only"`，且调用 `data_schema_get(view="freshness_only")` 未被拒绝（`isError=false`），证实 `expandCanonicalGrantToLegacy` / `toolGrantMatches` 把规范 `data_schema_get` 授权错误扩展到了 `lucy_freshness`（及未独立授权的 `entity_details`）。提交 `ebb23049a` 修复后，同场景严格收口为仅读源路径。
- **夹具与拓扑**：最低充分档 `lean`（`deploy/compose/docker-compose.demo.yml`），独立 Compose 项目 `lucy-uat-req0282-cand`（WebUI `:55392` / MCP `:57998` / MySQL `:53392`）与 `lucy-uat-req0282-base`（WebUI `:55391` / MCP `:57997` / MySQL `:53391`），真实 MySQL 8.4 + KTX 0.16.0，7 个隔离合成业务角色（严禁使用管理员替代业务角色）：`uat_0282_reader_canon`、`uat_0282_reader_legacy`、`uat_0282_freshness_only`、`uat_0282_both`、`uat_0282_entity_only`、`uat_0282_none`、`uat_0282_scoped`（`permission_model_version=2`，`row_access=scoped`，`region='East'`）。
- **进程连续性与清理**：候选容器全程无重启（`uptimeS: 440 → 468`）；10/10 临时 MCP 令牌经官方 `DELETE /api/admin/agents/:userId/tokens/:label` 全部吊销；两个独立 Compose 项目已执行 `down`（保留具名卷），无残留容器。

## 2. 逐项验收结果（SC-01～09 + SRC-10～12，实机 36/36 PASS）

| 编号 | 合同 | 判定 | 实测与同候选自动化证据 |
|---|---|---|---|
| R0 | 环境与进程连续性 | **PASS** | 双栈 `/api/health` 校验通过，`gitDirty=false`，`uptimeS` 单调无重启，7 个合成角色与业务 Agent 独立建账。 |
| BASELINE | 改前首败留证 | **PASS** | 基线 `6141cdb0b` 实测 `uat_0282_reader_canon` 暴露 `view=freshness_only` 且调用成功（`isError=false`），固定修复前缺陷。 |
| SC-01～07 | 五组件同代快照、多候选解析、白名单净化、零侧信道与回归 | **PASS** | 同候选 `ebb23049a` 定向单测全绿（15 套件 291/291 + `typecheck` exit 0），含 `req0282-read-source-resolution.test.ts`（40/40）、`req0282-canonical-schema-projection.test.ts`、`req0282-schema-freshness-grant-scope.test.ts`（7/7）、`req-0282-sc09-ktx-hidden-publish.test.ts`（3/3）、`req-0278-row-policy-scoped-metadata.test.ts`（18/18）、`kx-acl.test.ts`（53/53）、`mcp-proxy-acl.test.ts`（21/21）、`query-guardrails.test.ts`（24/24）、`req0205`、`req0252` 等；实机 `SC07-query-regression`（297.35 ms）零退化。 |
| SC-08 | 隔离 Docker 纯 MCP 双 Profile 名称解析 | **PASS** | `legacy` (`lucy_read_source`) 与 `canonical` (`data_schema_get`) 下语义名、物理名、`conn.source`、`nameKind=source`、`nameKind=table` 10 次调用全部成功且 `uniqueBodies=1`；未知来源与 `schema=ops` 统一 `source_not_found`（`feedback.category=input`，零名称泄露）；非法 `nameKind=physical` 与别名冲突统一 `invalid_arguments` 零上游。 |
| SC-09 | 与 `REQ-0278` 行权限受限源联合回归 | **PASS** | `uat_0282_scoped`（`region='East'`）双 Profile 五种写法 10/10 逐字节一致（`uniqueBodies=1`）、零样本/行泄露；受限聚合 `total_sales` 命中 East 黄金值（`550670`）；官方 `validate+publish` 拒绝隐藏关联列 `region`（`422 VALIDATION_GATE_FAILED`）；发布隐藏列 `customer_name` 后五种写法 5/5 一致剔除（`uniqueBodies=1`）；并发 20 读叠加第二次发布（`customer_name + ship_mode`）实现 `coherent=16 / failClosed=4 / mixed=0`；恢复发布 `excluded_columns=[]` 后 `customer_name` 恢复可见。 |
| SRC-10 | SC-10 声明与执行同源 | **PASS** | `canonical` 下仅存在唯一 `data_schema_get`，`required=["connectionId","sourceName"]`，无 `entities`/`sources`/虚构 `outputSchema`/`results`；先调 `data_catalog_list` 取可见名再以最小声明参数直调 `data_schema_get` 成功（31.14 ms）；传 `entities` 或 `sources` 冲突均被 `invalid_arguments` 拒绝。上游工具顺序交换与重复声明无关性由同候选 `req0282-canonical-schema-projection.test.ts` 固定验证。 |
| SRC-11 | SC-11 四种能力组合与实体工具隔离 | **PASS** | ① 仅读源（`reader_canon` 与 `reader_legacy`）：`data_schema_get` 无 `view`/`freshness_only`，默认读源通过，`view=freshness_only`、直调 `lucy_freshness` 与 `entity_details` 全返 `tool_forbidden`；② 仅新鲜度（`freshness_only`）：`data_schema_get` 必填 `view=freshness_only` 且无 `nameKind`，显式新鲜度与旧名 `lucy_freshness` 成功，缺 `view` 与旧名 `lucy_read_source` 返 `tool_forbidden`；③ 双授权（`both`）：`view` 可选，默认读源与显式新鲜度均成功且返回异构结果，非法 `view=all`、混用 `nameKind`/`schema` 均返 `invalid_arguments`；④ 仅 `entity_details` 与无读源/新鲜度角色：`canonical` 不虚构 `data_schema_get`，调用返 `tool_forbidden`。 |
| SRC-12 | SC-12 授权变更、撤权与重授权隔离 | **PASS** | 同一个已打开的 `canonical` MCP 会话：动态追加 `lucy_freshness` 后 `tools/list` 立即出现 `view` 且调用成功；动态撤销 `data_schema_get` 与 `lucy_freshness` 后，**原旧会话**立即拒绝读源与新鲜度（`tool_forbidden`，无热缓存复用），`tools/list` 移除 `data_schema_get`；重新授予仅 `data_schema_get` 后，原身份经目录重读成功，且新鲜度继续保持 `tool_forbidden`。 |

## 3. 10 轮交替局部 MCP 性能对照（基线 `6141cdb0b` vs 候选 `ebb23049a`）

同环境、同角色（`demo_agent`）、同数据快照（MySQL 8.4 `superstore`），每场景先预热 1 次，再按 B/C 与 C/B 交替各 10 轮（全部错误数 `0`），记录中位往返耗时（并附 p95）：

| 证据项 | 场景 | 对照耗时 | 候选耗时 | 基线 p95 | 候选 p95 | 轮数 / 错误 |
|---|---|---:|---:|---:|---:|---|
| MCP 计时 | `data_schema_get` 语义名 | 32.22 ms | 31.68 ms | 38.89 ms | 37.39 ms | 10 轮 / 0 错 |
| MCP 计时 | `data_schema_get` 物理表名 | 28.37 ms | 29.70 ms | 39.24 ms | 31.44 ms | 10 轮 / 0 错 |
| MCP 计时 | `data_schema_get` `nameKind=table` | 27.62 ms | 30.34 ms | 30.26 ms | 38.06 ms | 10 轮 / 0 错 |
| MCP 计时 | `data_query_run` 聚合对照 | 297.86 ms | 296.65 ms | 319.07 ms | 314.23 ms | 10 轮 / 0 错 |

- **MIP 关联边界**：本跑次提供完整 10 轮交替局部 MCP 对照（零错误、中位与 p95 无显著退化），并关联 [UAT-MIP](../../../mcp-inquiry-performance/suite.md)（最近 PR 轻量档基线复验见 [UAT-MIP 2026-12-28 PR 基线](../../../mcp-inquiry-performance/runs/2026-12-28-pr-baseline/report.md)）；正式发布档 MIP 与整版候选升级回退归属 `v0.45.1` 发布取证，不构成单条功能合同收口阻断。

## 4. 未覆盖与诚实边界

- **HiveServer2 4.0.0 活库臂**：当前本机离线镜像库不含 `apache/hive:4.0.0`，未在本次新起 Hive 容器；Hive 读源路径与参数绑定已由同候选单测/代理集成及 2026-12-18 同代码链路 HS2 4.0.0 全真跑次（`42/42 PASS`）交叉覆盖，本次改动仅收紧 `data_schema_get` 权限映射（`tool-registry.ts` / `acl.ts`），未修改 Hive 执行分流逻辑。
- **WebUI 面**：本条为纯 MCP 协议与授权面合同，未触及 WebUI 可见页面与导航 IA，按治理规则不跑浏览器测试。
- **上线关系**：本条 S5 功能合同收口不表示可上线或已批准出包/部署。
