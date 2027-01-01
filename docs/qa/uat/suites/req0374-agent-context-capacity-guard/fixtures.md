# REQ-0374 · Agent 上下文容量基线与导入门禁夹具

目标版本 v0.46.0 · S5 · **PASS**（[2027-01-01 跑次](runs/2027-01-01-antigravity-req0374/report.md)） · [套件](suite.md) · [用例](cases.md)

## 环境和身份

隔离 Docker [lean](../../scale-baseline.md#0-环境档位选型leanscale)，最低配置 `2C/4Gi`，`deploy/compose/docker-compose.demo.yml`，复用已有具名卷，小批量自建数据。纯 MCP 为主入口，辅以前台浏览器（WebUI 四个路由及 `/catalog` 跳转源）。证据等级分列：单测与组件测试、Docker `lean` 实栈、本机 3 组主流 Agent+模型一次真实采集。

三类合成身份（均固定 canonical MCP profile，报告记录）：

1. **作者身份**：具备 `lucy_config` 角色（并单独覆盖 `lucy_admin` 角色），持有管理写入与 HTTP 预览权限，可经 `skill_get` 读取 `asset-authoring`。
2. **运维读者身份**：`lucy_ops_reader`，纯 MCP 只读，用于 SC-10 冻结 5 题拆分前后对照（`skill_get` / `wiki_get`）。
3. **探针与存量读取身份**：纯 MCP 只读，显式授权读取合成 wiki、合成 skill 以及隔离库中的合成表级 YAML 源 `uat374_probe_tbl`（全列暴露，用于 SC-02/SC-04/SC-11 的 `wiki_get`、`skill_get`、`data_schema_get`），不假定 `lucy_ops_reader` 可读业务测试表。

## 数据与真值

- 合成资产：程序按固定种子生成中文 wiki、英文 skill、含列描述的表级 YAML（`uat374_probe_tbl`），体积按估算 token 取低于、等于、略高于建议值各一份，另有一份远超建议值但低于既有硬上限的存量资产。
- 事实针：每份资产在层 2 返回内容的前 10%、中间、后 10% 各放一处可核对事实，内容由种子序列随机生成，每次采样独立生成夹具实例与全新会话。
- 本机 3 组真实采集矩阵（冻结在 `scripts/capacity/probe-matrix.json`）：
  1. `claude-deepseek`：本机 `claude` v2.1.346 + `--model DeepSeek-Flash`（记录实际端点与返回 model ID）；
  2. `codex-gpt`：本机 `codex` v0.173.0 + `-m gpt-6.3-astra`；
  3. `kimi-k32`：本机 `kimi` v2.11.1（Kimi Code CLI）+ `-m kimi-code/k3.2-flash`（2027-01-01 委托人裁定替换原 `grok-auto`；隔离空目录 `.kimi-code/mcp.json` 直连 Lucy MCP，每次会话记录 `toolsCalled` 与响应轨迹）。

## 多文件维护包真值（SC-07）

先从隔离 `lean` 栈导出真实维护包基线，**只修改包内可编辑覆盖文件** `overlays/uat374/t_big_*.yaml`（对应服务端目标路径 `semantic-layer/uat374/t_big_*.yaml`），保持只读依赖 `_schema/dep_ro.yaml` 与基线逐字节一致（防触发 `409 PACKAGE_BASELINE_MISMATCH`）。相对建议值 R（1.0）排序规则为 `estTokens` 降序、同值按目标路径逐字节升序：

| 包内路径 | 响应目标路径 | 相对量 | 期望名次 |
|---|---|---|---:|
| `overlays/uat374/t_big_a.yaml` | `semantic-layer/uat374/t_big_a.yaml` | 3.0R | 1 |
| `overlays/uat374/t_big_b.yaml` | `semantic-layer/uat374/t_big_b.yaml` | 2.0R | 2 |
| `overlays/uat374/t_big_c.yaml` | `semantic-layer/uat374/t_big_c.yaml` | 1.5R | 3 |
| `overlays/uat374/t_big_d.yaml` | `semantic-layer/uat374/t_big_d.yaml` | 1.5R | 4（同值按路径升序在 c 后） |
| `overlays/uat374/t_big_e.yaml` | `semantic-layer/uat374/t_big_e.yaml` | 1.2R | 5 |
| `overlays/uat374/t_big_f.yaml` | `semantic-layer/uat374/t_big_f.yaml` | 1.1R | 6 |
| `overlays/uat374/t_big_g.yaml` | `semantic-layer/uat374/t_big_g.yaml` | 1.05R | 7 |
| `overlays/uat374/t_big_h.yaml` | `semantic-layer/uat374/t_big_h.yaml` | 1.01R | 8 |

另附 2 个合法小覆盖文件（`overlays/uat374/t_small_1.yaml` `0.2R`、`t_small_2.yaml` `0.3R`）与 1 个未改动的只读依赖文件（`_schema/dep_ro.yaml` `2.5R`，不得出现在 `exceeded` 中）。
- 3 超限包：仅改 `a/b/c` + 2 小文件 + 只读依赖 → 期望返回 `a, b, c`，`totalExceeded: 3`。
- 8 超限包：改 `a–h` + 2 小文件 + 只读依赖 → 期望返回 `a, b, c, d, e`，`totalExceeded: 8`。
- 无变更包：导出后零修改导入 → 期望 `no_change`、`reason: "no_changes"`、`/catalog` 不跳转。

## 冻结的运维问数 5 题（SC-10 拆分前后对照）

取材自当前 `skills/lucy-ops/ops-questioning.md`（v1.2.0）。拆分要求：Q4 与 Q5 的细则须落在拆分后的同域引用文件中（入口保留路由摘要与引用键），以真正验证引用发现与授权读取。拆分前须先验证 5/5，拆分后须 5/5、读取调用 ≤ 2 次、中位耗时增幅 ≤ 20%。

| 题号 | 冻结问题 | 必须命中的关键事实（逐项核对） | 拆分后细则归属 |
|---|---|---|---|
| F1 | 问「Token 数量」默认查哪个指标？能否用 `count(distinct token_label)`？ | ① 默认查 `ops_agents.available_token_count`；② 禁止用 `count(distinct token_label)` 当任何 Token 人口 | 入口或引用 |
| F2 | 访问分层 MECE 五档是哪五档？能否输出「从未连接」？ | ① 窗口无记录、窗口仅连接、窗口轻量业务未问、窗口查数未问、窗口问询活跃；② 禁止输出「从未连接」 | 入口或引用 |
| F3 | 用户问「上线 30 天从未被访问的表」如何答？deny 与评测探针算访问吗？ | ① 必须先改述为近窗未访问（`ops_table_adoption` 且 `window_unvisited=1`），禁止答成上线以来从未；② deny 与评测探针不计为访问 | 入口或引用 |
| F4 | `lucy_ops_diagnose` 返回 `no_entries_observed` 或 `truncated:true` 时，能否答成「没有异常」或把 `earliest_at` 当异常起点？ | ① 均不得；② `no_entries_observed` 覆盖为 `unknown`（`no_write_watermark`）；③ `truncated:true` 时 `earliest_at` 仅代表已返回样本最早时间（记录环约 24 小时） | **引用文件** |
| F5 | 查「不含控制面调用榜」为什么不能用 `LIKE`？能否用 W1 聚合源计算？ | ① `_` 是通配符会误排除，必须使用显式控制面工具名单；② W1 已丢失工具维度，不得用于不含控制面调用榜 | **引用文件** |

## 清理

专用 Compose 项目名 `lucy-uat-374`，以 `docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-uat-374` 启停。结束后删除合成资产与测试表，执行同项目 `down` 并保留具名卷。
