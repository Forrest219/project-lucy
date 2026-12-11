# REQ-0246 S3 开发授权记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0246 多引擎对象名校验与 StarRocks 方言兼容加固 S3 开发授权记录 |
| 文档类型 | Review（开发授权记录；非功能合同收口、非上线放行） |
| 版本 | v1.0 |
| 授权日期 | 2026-12-12 |
| 委托人 | xingchen |
| 授权对象 | [REQ-0246 Spec v1.0](../specs/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-spec.md) · [Plan v1.0](../plans/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-plan.md) |
| 目标 | 完成实现、Docker 镜像构建、测试与隔离 UAT，推进到 **S5｜功能合同收口**（收口不表示可上线） |

## 1. 授权内容

2026-12-12 委托人明示授权 `REQ-0246` 进入 **S3｜开发中**，允许：

1. 按 Spec v1.0／Plan v1.0 修改运行代码；
2. 安排多 Agent 并行开发（按文件域拆分，禁止跨域互相覆盖）；
3. 在 Docker 中构建镜像；
4. 执行定向与全量测试、隔离 Docker `lean` 栈 UAT；
5. 以 UAT PASS 证据推进到 **S5｜功能合同收口**。

## 2. 范围

- SQL Server：五入口（`writeSourcePatch`、`writeSourceYamlImport`、`writeSchemaManifestAppend`、`semantic-batch-service` staging/publish、`semantic-assets` 上传/发布）两段名缺 schema 发布拦截、`knownSchemas` 权威源、缺省 `table:` 阻断、运行时 208 归因与 recovery 形状。
- StarRocks：暴露列方言提示、中文列名反引号静态校验、`Unexpected input '('`／标识符错误分类、按 turn 的重试收敛、审计落点。
- 全引擎回归与 SC-01–SC-10 验收。

## 3. 硬前置处理

Spec §5.2 的两项 S3 硬前置（样本补采回填、KTX `known_schemas` 键名实查）**不阻塞开发启动**，但必须在 **S5 收口前**完成并落盘：

1. 采样结论回填 D2/D4 词表；
2. KTX 键名容错实查结论回填；不可容忍时回退 `config/known-schemas.yaml`。

若采样推翻现有词表，按变更流程修订 Spec D2/D4，并在 S5 收口记录中如实披露。

## 4. 多 Agent 文件域拆分（防冲突）

| Agent | 文件域 | 交付 |
|---|---|---|
| A | 新增 `webui/server/semantic-table-name.ts`；`webui/server/semantic-layer.ts`、`webui/server/schema-manifest-append.ts`、`webui/server/semantic-query-bind.ts`、`webui/server/live-tables.ts` | SQL Server 引擎解析、对象名矩阵、knownSchemas 探针、D1 门禁与缺省回退 |
| B | `webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/detail-recovery.ts`、`webui/server/proxy/field-exposure-discovery.ts`、`webui/server/proxy/question-experience.ts`、`webui/server/proxy/audit-trace-span.ts` | 运行时 208 归因、StarRocks 方言提示与求交、错误分类、重试收敛、审计 |
| C | `webui/server/semantic-assets.ts`、`webui/server/semantic-batch-service.ts`、`webui/server/index.ts` | 五入口集成、并发/幂等、回滚开关、warning 通道 |
| D | `deploy/`、`docs/qa/uat/`、`scripts/` | Docker 镜像构建、UAT 套件与跑次证据 |

## 5. 声明

- 本记录是开发授权，不是功能合同收口，也不是上线放行。
- 开发完成 ≠ UAT PASS；UAT PASS 前不得写 S5。
- 功能合同收口 ≠ 可上线；`v0.42.0` 正式 tag 与发布仍按发版流程另行裁决。
- 不改 KTX 源码、不重写 KTX 生成的 SQL AST、不自动改写存量语义 YAML。

## 6. 签署

| 角色 | 姓名 | 签署日期 | 备注 |
|---|---|---|---|
| 委托人（开发授权） | xingchen | 2026-12-12 | 明示授权 S3、多 Agent 开发、Docker 构建与测试、推进 S5 |
| 执行 | KSXC CLI | 2026-12-12 | 按文件域拆分多 Agent 实施 |
