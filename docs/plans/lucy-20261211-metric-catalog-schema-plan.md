# Lucy v0.43 指标清单核心数据模型与存储契约 Plan（Spec 01）

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan（v0.43 指标清单第一批 1/4） |
| 稳定 ID | REQ-0240 |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-11 |
| 基于材料 | [Spec 01](../specs/lucy-20261211-metric-catalog-schema-spec.md) v1.0 · [需求正文](../backlog/entries/REQ-0240-metric-catalog-schema-and-storage.md) |
| 状态 | S3｜开发授权已获得（Wave 1 零运行时风险管理面，独立分支 `feat/0.43-metric-catalog` 实施中；2026-12-12 定档随 0.43 第一批发布）；≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 2026-12-11 委托人发放 Wave 1（01+02）开发授权（S3）；2026-12-12 定档随 0.43 第一批发布，明确要求**在独立开发分支 `feat/0.43-metric-catalog` 实施与验证，禁止合入 `lucy-v0.42`**；不改动 `CONTENT_DIR_NAMES` 既有 4 目录，不修改 `semantic-layer/` 与 KTX 上游源码 |
| 验收 | Spec 01 SC-01–SC-10（后端 Vitest 单测＋确定性序列化与原子写夹具＋门禁） |

## 目标

落地 Lucy 指标清单的零耦合数据底座：前后端共享的 Zod 契约（`webui/shared/metric-schema.ts`）、基于 `<contentRoot>/metrics/<domain>.yaml` 的安全原子存储层（`webui/server/metric-store.ts`），以及术语表补录。确保缺失 `metrics/` 目录的老客户实例零报错、不干扰既有 `semantic-layer/` 与 `publish-coordinator`。

## 开工前置

1. ~~委托人完成 Spec 01 评审与终稿确权（S2），裁定 O1–O2~~ → **已满足（2026-12-11 随 Wave 1 批准推进至 S2，O1＝A、O2＝A）**。
2. 委托人明确发放 `REQ-0240` 开发授权（S2→S3），并切出独立开发分支（禁止合入 `lucy-v0.41`）。
3. 核对现行 `webui/server/content-layout.ts`、`webui/server/paths.ts` 与 YAML 无 alias 写入工具的导出签名，确保复用而非复制。

## 实施步骤

| 步骤 | 范围 | 预计改动文件 | 验证 |
|---|---|---|---|
| 1 | 定义共享 Zod Schema、TypeScript 类型、双状态机校验（宽进严出）与结构化 `MetricStoreError` 错误码 | `webui/shared/metric-schema.ts` | 单测：SC-01、SC-02、SC-03（合法/非法组合矩阵） |
| 2 | 实现安全原子存储层：路径围栏、symlink 拒绝、`metrics/` 缺失静默返回空集、无 alias 确定性 YAML 序列化、临时文件原子 rename | `webui/server/metric-store.ts` | 单测：SC-04、SC-05、SC-06、SC-07、SC-08 |
| 3 | 补齐示例夹具（不写入默认生产配置，仅用于单测与 Demo 参考）并核对 `content-layout.ts` 零副作用 | `webui/server/__tests__/metric-store.test.ts`、`webui/shared/__tests__/metric-schema.test.ts` | Vitest 全绿；SC-09 差分确认未改动 `proxy/` 与 `data-qa-instructions.md` |
| 4 | 补录产品术语标准并运行静态门禁 | `webui/docs/00-product-terminology-standard.md` | `npm run typecheck`、`npm run lint:terminology`、`npm run lint:spec-docs` 全绿 |

## 验收

以 Spec 01 SC-01–SC-10 为准：
- 纯契约与存储层能力，不涉及 WebUI 页面与浏览器表面（无需浏览器验证）。
- 在本地及 Docker lean 环境下执行 `vitest` 单测覆盖 SC-01–SC-08，并通过差分检查（SC-09）与文档门禁（SC-10）。

## 完成定义

- `webui/shared/metric-schema.ts` 与 `webui/server/metric-store.ts` 全部落地，SC-01–SC-10 全绿。
- 术语标准已同步登记，`typecheck` 与相关静态门禁零报错。
- 形成收口记录后方可推进 S5；本条收口不表示可上线。

## 风险

| 风险 | 缓解措施 |
|---|---|
| 老客户实例无 `config/metrics/` 目录导致启动或读取失败 | 存储层显式处理 `ENOENT`，无目录时返回空列表且不打印错误告警（SC-07） |
| YAML 写入产生 alias/anchor 或字段乱序导致 Git diff 噪音 | 复用仓库既有无 alias YAML 写出口并按 `name` 字典序固定排序（SC-05） |
| 异常 `domain` 或符号链接引发目录穿越写盘 | 写入前执行正则白名单 + `lstat` 禁 symlink + `path.resolve` 围栏断言（SC-04） |
