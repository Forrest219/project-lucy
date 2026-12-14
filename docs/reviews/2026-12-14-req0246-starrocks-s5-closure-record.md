# REQ-0246 StarRocks S5 收口记录（真实 UAT 增量）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0246 多引擎对象名校验与 StarRocks 方言兼容加固 StarRocks S5 收口记录 |
| 文档类型 | Review（功能合同收口记录；非上线放行） |
| 版本 | v1.0 |
| 日期 | 2026-12-14 |
| 阶段 | **S5｜StarRocks 部分真实 UAT 收口（scoped）** |
| 合同 | [Spec v1.1](../specs/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-spec.md) · [Plan v1.0](../plans/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-plan.md) |
| 关联 | [S2 终稿确权](2026-12-12-req0246-s2-final-confirmation.md) · [S3 开发授权](2026-12-12-req0246-s3-development-authorization.md) · [自动化 S5 收口](2026-12-12-req0246-s5-closure-record.md) · [UAT 跑次](../qa/uat/suites/req0246-multi-engine/runs/2026-12-14T03-32-09-574Z-req0246-multi-engine/report.md) |
| 证据等级 | 真实外部 StarRocks `3.3.19`（`10.69.65.62:8090`，`lucy_ro`）＋隔离 Docker Lucy 镜像；纯 MCP／真实 HTTP；`MEV-R0`／`MEV-03`／`MEV-05` 自动臂 PASS；`MEV-04` 受控载荷手工 |

## 1. 结论

2026-12-14 委托人批准使用 `lucy_ro` 在 OrbStack 中构建 Lucy，验证 StarRocks 支持能力，并将 REQ-0246 的 StarRocks 部分推进到 S5。

本轮以 **StarRocks-only** 跑次收口：

- `MEV-R0`：连接、只读账号、写拒绝、MCP 工具清单通过；
- `MEV-03`：`lucy_read_source` 对 `starrocks-req0246`／`starrocks-mysql-req0246` 返回 `dialect="starrocks"` 与 `dialectHint`，中文列 `中文列名`／`含 空格列` 命中，纯 MySQL 反例无方言键；
- `MEV-05`：六个表达式载体的未闭合反引号均被 `STARROCKS_IDENTIFIER_QUOTE_UNCLOSED` 拒绝，合法双反引号放行；
- `MEV-04`：受控 MCP 载荷臂仍为手工项，`NOT RUN`；SC-04 的自动化测试证据保留在 [自动化 S5 收口](2026-12-12-req0246-s5-closure-record.md)。

**跑次总判定：PASS WITH GAP。** 本收口不等于可上线；`MEV-04` 受控载荷、`MEV-03` trimmed／fail-closed、`MEV-05` 合法转义／Doris 隔离仍为手工子臂；SQL Server 子集另跑 [2026-12-14T03-25-22](../qa/uat/suites/req0246-multi-engine/runs/2026-12-14T03-25-22-856Z-req0246-multi-engine/report.md)（PASS WITH GAP）。

自动化回归：21 文件／303 测试通过（exit 0），含本轮新增的 `lucy_read_source` YAML 载荷方言提示单测。

## 2. 环境与镜像

| 项 | 值 |
|---|---|
| StarRocks | `10.69.65.62:8090`（MySQL wire；FE 内部 QueryPort `9030`；版本 `3.3.19-4d73b31`） |
| 账号 | `lucy_ro`（只读；`CREATE TABLE` 被 `ERROR 5203` 拒绝） |
| 夹具 | `lucy_demo.orders` 2 行（含 `中文列名`／`含 空格列`／`身份证号`）；`lucy_demo.wide_cn` 55 个中文列 |
| Lucy 镜像 | `project-lucy:req0246-multi-engine-uat` |
| 镜像 ID | `sha256:18cdb330e2447c0dee72ea98f47ec6236d3776c011127d8ca3101a0b79da9309` |
| KTX | `0.16.0` |
| Compose 项目 | `lucy-req0246-sr-uat` |
| 跑次 | [`2026-12-14T03-32-09-574Z-req0246-multi-engine`](../qa/uat/suites/req0246-multi-engine/runs/2026-12-14T03-32-09-574Z-req0246-multi-engine/report.md) |

镜像迭代共 2 次：第 1 次构建后 `MEV-03` 暴露 `lucy_read_source` YAML 载荷未派发方言提示；修复适配层后第 2 次构建通过。第 3 次额度未使用。

## 3. 本轮修复

| 文件 | 修复 |
|---|---|
| `webui/server/proxy/upstream-dialect.ts` | `findColumnsCarrier` 增加对 `structuredContent.yaml` 的解析，从 YAML 的 `columns` 派生 `nonAsciiColumns`，把 `dialect`／`dialectHint` 挂到同一 `structuredContent` 节点 |
| `webui/server/__tests__/upstream-dialect.test.ts` | 新增 `lucy_read_source` YAML 载荷派发单测；34/34 通过 |
| `scripts/uat/req0246-multi-engine/run-uat.mjs` | 新增 `--starrocks-only`（外部 `lucy_ro`，跳过 SQL Server／StarRocks 容器）；`lucy-data-init` 改为 `docker wait`；`MEV-05` 使用合法 YAML 标量、basename 与 200／`data.errors` 契约 |
| `scripts/uat/req0246-multi-engine/project-template/ktx.yaml` | 三个 StarRocks／MySQL 连接指向外部 `10.69.65.62:8090`；`starrocks-mysql-req0246` 显式 `engine: starrocks` |

## 4. 复跑命令

```bash
cd /Users/zhangxingchen/projects/project-lucy
export LUCY_REQ0246_COMPOSE_PROJECT=lucy-req0246-sr-uat
export LUCY_REQ0246_WEBUI=http://127.0.0.1:55256
export LUCY_REQ0246_MCP=http://127.0.0.1:57956/mcp
export LUCY_REQ0246_WEBUI_HOST_PORT=55256
export LUCY_REQ0246_PROXY_HOST_PORT=57956
export LUCY_REQ0246_PUBLIC_MCP_URL=http://127.0.0.1:57956/mcp
export LUCY_REQ0246_STARROCKS_RO_PASSWORD="$(cat .ktx/secrets/starrocks-lucy-ro-password)"
node scripts/uat/req0246-multi-engine/run-uat.mjs --starrocks-only
```

## 5. 残留缺口

- `MEV-04` 受控 MCP 载荷（`__unexpected_paren__`／`__identifier_quote__` 等）需按 [fixtures.md §4](../qa/uat/suites/req0246-multi-engine/fixtures.md) 手工执行；SC-04 自动化测试证据已收口，但真实 `Unexpected input '('` 在 StarRocks 3.3.19 未复现（返回 `No viable statement for input 'LIMIT ('`），词表需保留版本变体。
- `MEV-03` trimmed／fail-closed 臂需先发布字段暴露台账；`MEV-05` 合法转义／Doris 隔离为手工项。
- SQL Server 子集（`MEV-01`／`02`／`06`／`07`／`09`／`10`）另跑 [2026-12-14T03-25-22](../qa/uat/suites/req0246-multi-engine/runs/2026-12-14T03-25-22-856Z-req0246-multi-engine/report.md)，与本轮 StarRocks 结果分开判定。
- 两项硬前置（样本词表回填、KTX `known_schemas` 键名实查）仍为发布前事项。

**本记录不构成上线放行。**
