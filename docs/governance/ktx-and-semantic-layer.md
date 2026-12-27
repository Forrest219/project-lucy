# 语义层、KTX 依赖边界与客户端接入

> 本文档从 [`DEVELOPMENT.md`](DEVELOPMENT.md) 与 [`AGENTS.md`](../../AGENTS.md) 拆出，作为**语义层（semantic-layer）manifest/overlay 分层、Claude Desktop / 云端接入、上游 KTX 依赖边界（含构建期补丁例外）、Skills 当前状态**的技术规范正文。

## 语义层（semantic-layer）分层

`semantic-layer/<connection>/` 下的 yaml 看似两份重名文件，实际是 ktx 的
**manifest / overlay 双层设计**，由 loader 合并（参考
[`ktx-sl` 的 `loader.py::_compose`](https://github.com/kaelio/ktx/blob/main/python/ktx-sl/semantic_layer/loader.py)）。
**manifest/overlay 的归类错误会导致引擎按物理列查表，触发 `Unknown column`
却 validate 通过**——本节明确每类改动落哪、怎么让 MCP 检索到。

### 文件分类

| 文件 | 角色 | 谁写 | 内容 |
|---|---|---|---|
| `_schema/<schema>.yaml` | **manifest**：仓库物理表结构 | ktx 扫描 warehouse 自动生成 | 表名、列名、类型、nullable、双语描述 |
| `<table>.yaml` | **overlay**：lucy 的业务扩展 | 人工维护 | grain、columns（含 `expr` 派生列）、measures、segments、joins |

### 改什么落哪

| 改动 | 落点 | 例子 |
|---|---|---|
| 加一条业务指标 | overlay `measures:` | `total_profit: sum(profit)` |
| 加一个常用过滤 | overlay `segments:` | `active_rows: is_deleted = 0` |
| 加一个派生维度 | overlay `columns:` | `order_year: type: time, expr: YEAR(order_date)` |
| 改物理列的描述/类型 | overlay `column_overrides:` | （不要改 manifest） |
| 新增物理列 | 等下次 ktx 扫描重生成 manifest | — |

### 关键 gotcha

- **manifest 的列模型叫 `ManifestColumn`，不接受 `expr` / `role`**——把派生列写在
  manifest 里 `ktx sl validate` 不会报错，但 `expr` 被静默丢弃，引擎按物理列查就
  `Unknown column`。**派生列只能落在 overlay 的 `columns:` 块。**
- **不要手改 manifest**：下次 ktx 扫描 warehouse 会被覆盖掉。
- **不要在 overlay 里"新建"与 manifest 同名的列**——要用 `column_overrides:`
  增量补丁。loader 注释明说「Manifest column names cannot be reused here」。
- `columns:` 块里的 `expr` 由 `_expand_computed_columns` 在 SQL 生成时内联展开，
  生成形如 `(YEAR(superstore_orders.order_date)) AS order_year` 的合法 SQL。

### 改完 yaml 的标准流程（必走）

`semantic-layer/` 文件夹是**磁盘**；MCP server / `ktx sl <搜索词>` 读的是
**本地 SQLite 索引**（`ktxLocalStateDbPath`）。改 yaml 后必须**手动重建索引**，
否则 MCP agent 用 `sl_search` 找不到新增的列/measure/segment。

```bash
# 1. 重建索引（扫盘 → 写 SQLite）
ktx --project-dir /Users/zhangxingchen/Projects/project-lucy admin reindex

# 2. 验证（任一即可）
ktx sl validate superstore_orders           # YAML 语法 + 合并结果合法
ktx sl read superstore_orders              # 列出列/measure/segment 实际可见
ktx sl "order_year"                        # 搜索索引能命中
```

**关键事实**：

- 索引输出按 scope 分行报告：`sl/mysql-aliyun` 的 `scanned/updated/embeddings` 反映
  这次到底改了几条。
- `admin reindex` 默认是**增量更新**；彻底重建用 `admin reindex --force`（清空后
  全量重写，谨慎用）。
- 改完 yaml **不需要重启 MCP daemon**——daemon 通过 SQLite 文件读取，下次查询
  立即生效。
- 如果配了 embedding provider，reindex 会重新计算 embeddings；未配置则只做
  lexical 索引（warn 级别提示，不阻塞）。

### 反例

```yaml
# ❌ 错：把派生列写在 manifest，expr 被 ManifestColumn 静默丢弃
# 文件：_schema/dataforai.yaml
- name: order_year
  type: time
  expr: YEAR(order_date)        # ← 生效无效

# ✅ 对：派生列写在 overlay，SourceColumn 支持 expr
# 文件：superstore_orders.yaml
columns:
  - name: order_year
    type: time
    role: time
    expr: YEAR(order_date)
```

## Claude Desktop / 云端 Claude 接入

Claude Desktop 的"添加自定义连接器" UI 要求 HTTPS，且 URL 由 Anthropic 云端做 MCP discovery / OAuth 探测——`localhost` 系列地址（localhost / 127.0.0.1 / *.local）从云端不可达，**本地 HTTPS 反代也救不回来**（验证过：表单接受 `https://localhost:7880/mcp` 但提交后静默卡死）。按客户端分两条路：

**统一入口：Lucy MCP Proxy（`:7879`，Bearer Token 鉴权）**

所有客户端（Claude Desktop、Claude Code、Codex、Cursor 等）都应通过 Lucy MCP Proxy 接入：Token 校验、停用/吊销、对象 ACL、行级策略、先持久后释放的审计只在 Proxy 上生效。**不得**把 `ktx mcp stdio`（Claude Desktop 直连 KTX 进程）或 KTX `:7878` 直连当作客户或常规开发的接入方式——那会绕过全部上述控制（企业安全整改 Spec 20261018 §3.3；客户 Service/Ingress 不暴露 `7878`）。

- 配置来源：WebUI「生成 Token」页复制出的 MCP 配置；Token 只放环境变量或客户端的密钥存储，不进命令行和仓库。
- 仅限本机、非客户数据的 KTX 内核调试可临时直连 `127.0.0.1:7878` 或 stdio，并且必须是回环地址、使用合成/脱敏数据；此类会话不产出任何验收或审计证据，不能用来证明 Lucy 行为。
- Claude Desktop 的"自定义连接器"要求 HTTPS 且由云端探测，`localhost` 不可达：需要 HTTPS 的客户端请使用已部署的 Lucy（Ingress TLS，`LUCY_PUBLIC_MCP_URL`），不要自行把 `:7878` 隧道出去。

**Web Claude / 云端 agent**

仅在确实需要从云端访问 Lucy 时考虑，且暴露的只能是带 Token 鉴权的 Lucy MCP Proxy（`:7879`，经 TLS 终止的 Ingress），**绝不是 `:7878`**；生产数据暴露面必须再叠加 Cloudflare Access 等入口控制。无鉴权的 quick tunnel（含 `cloudflared tunnel --url http://localhost:7878`）会把端点落在客户端配置、进程列表、浏览器 prefetch 中，**不算秘密**，禁止用于任何非合成数据。本仓库当前未预置 cloudflared 配置。

## 上游依赖：KTX

本仓库不包含 KTX 本体（CLI / MCP server / 语义层引擎），运行依赖外部 KTX 安装。

| 项 | 值 |
|---|---|
| 上游仓库 | https://github.com/kaelio/ktx |
| 本机 clone | `/Users/zhangxingchen/Projects/ktx` |

何时查阅 KTX 源码：

- 注册 / 调试 KTX MCP server（启动命令、传输方式、可用 tool 列表）
- 验证 `sl_read` / `sl_query` / `wiki_search` / `sl_validate` 的实际行为与 `CLAUDE.md` 描述是否一致
- 排查 `ktx.yaml` 字段含义、scan / ingest / agent 行为
- 在 KTX 本身有 bug / 缺特性时定位上游 issue

约定与开发优先级：

- 功能开发、缺陷修复、兼容适配和体验优化均以 Lucy 为实施主体；遇到 KTX 相关问题时，优先在 Lucy 的代理层、适配层、配置或文档中解决。
- 修改 KTX 源码属于**上游变更**，在 `/Users/zhangxingchen/Projects/ktx` 内进行，遵循该仓库自身的协作规则，不在本仓库提交。
- 本仓库只引用 KTX，**不复制** KTX 内部规则 / prompt 到本仓库。
- **例外（构建期补丁）**：Lucy 镜像构建时可以用 `scripts/runtime/patch-ktx-*` 修改**镜像内已安装的** `@kaelio/ktx` 制品（不是修改 KTX 源码仓库），前提是：代理层／适配层无法解决；补丁幂等、带标记；锚点缺失、命中数不为 1 或 KTX 版本不在受支持列表时**构建失败**；有单测并登记 `root-test-registry.json`；并行向上游提 PR，合入后撤补丁。已有补丁见 `scripts/runtime/patch-ktx-*`（含 REQ-0227 中文检索归一化）。
- 参考资料：[KTX 源码仓库](https://github.com/Kaelio/ktx) · [KTX Quickstart](https://docs.kaelio.com/ktx/docs/getting-started/quickstart)。

## Skills 当前状态

`skills/` 是 project-lucy 的业务 Skill 文件事实源。KTX MCP server **不**自动加载这些文件。

- `skills/` = single source of truth（业务 Skill 资产）
- `.ktx/skills/` 已废弃移除，不要再写入
- 业务 Skill 的 Agent 读取通道：现行经 Lucy MCP Proxy 主面 `/mcp` 的 `lucy_skill_search` / `lucy_skill_read`（受 Role 通道授予 + Skill `roles_allowed`）
- 独立 `lucy-skills` MCP server / `/mcp/skills` passthrough：规划见 `docs/specs/lucy-skills-mcp-spec.md`，**不是**当前客户端默认接入；仓库 `.mcp.json` 不得再指向该路径（门禁见 `scripts/smoke/mcp-client-config-guard.mjs`）

KTX 上游不承担 skill 加载职责（KTX 定位是语义层 + wiki 通用 MCP server）。现行对外问数入口是单一 Lucy Proxy `/mcp`。
