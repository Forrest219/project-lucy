# Lucy v0.42 指标清单核心数据模型与存储契约 Plan（Spec 01）

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan（v0.42 指标清单套件 1/4） |
| 稳定 ID | REQ-0240 |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-11 |
| 基于材料 | [Spec 01](../specs/lucy-20261211-metric-catalog-schema-spec.md) v1.1 · [需求正文](../backlog/entries/REQ-0240-metric-catalog-schema-and-storage.md) |
| 状态 | S3｜开发授权已获得；基础代码已合流至 `lucy-v0.42`（2026-12-12，源分支 `feat/v0.50-metric-catalog`）；各自合同差异仍待实现或实测，测试台未全通过，未收口 |
| 授权边界 | 2026-12-11 委托人发放 Wave 1（01+02）开发授权（S3），明确要求**在独立开发分支 `feat/v0.50-metric-catalog` 实施与验证，禁止合入 `lucy-v0.41`**；不改动 `CONTENT_DIR_NAMES` 既有 4 目录，不修改 `semantic-layer/` 与 KTX 上游源码 |
| 验收 | Spec 01 SC-01–SC-10（后端 Vitest 单测＋确定性序列化与原子写夹具＋门禁） |
| 本次优化计划版本 | v0.45.0（仅后继职责分授增量） |
| 本次优化批次 | P0 关联基线；增量以 REQ-0253 为准 |


## v0.45 职责分授后继合同（2026-12-12）

本条 `v0.42.0` 基础范围、S3 状态、原授权及 MC-G 差异编号继续以原合同为准。本次仅添加 v0.45.0 计划标签；未来按职责授权的指标读取、普通维护、绑定及认证／废弃／删除，统一由 [REQ-0253 Spec](../specs/lucy-20261212-delegated-metric-maintenance-spec.md) 与 [Plan](../plans/lucy-20261212-delegated-metric-maintenance-plan.md) 承接。0241 基线的 Admin-only 写接口表不是未来职责分授规则，亦未被本次直接改变运行权限。0242 原 MCP 发现仍遵守 Agent 同源 ACL，不用 WebUI 账号职责替代。

后继实现须先补齐本条原存储一致性、字段往返及巡检等相关 MC-G 差异；不得把当前多文件逐次替换当作已实现事务，或用新职责需求替代旧差异收口。后继读投影、跨域移动、预演／幂等／中断恢复的增量验收以 0253 的 SC 为准；基线原 SC 与已有证据不重编号。本次不做运行实现或 UAT。

## 0.42 范围与证据边界（2026-12-12）

- 委托人于 2026-12-12 将 REQ-0240、REQ-0241、REQ-0242 纳入 `v0.42.0`。保留原文件身份与 2026-12-11 独立分支授权历史；REQ-0243 仍为 `v0.50.0` 的 S1 草案，不随本批开发。
- 本次将 `origin/feat/v0.50-metric-catalog`（核对提交 `4405f686`）既有文档导回 `lucy-v0.42`，只对齐范围与合同。实现提交 `817ff773`（Wave 1）、`8b0917d4`（Wave 2）在前序文档导回时仍独立；本轮已将基础代码合入 `lucy-v0.42`，保留后续合同差异与未验收事实。
- 分支中“单测与静态门禁通过”为既有记录，不是本次复测结果。阶段保持 S3；测试台 `UAT-SUITE-METRIC-CATALOG` 为 `NOT RUN`，未产生 UAT 跑次或功能收口记录。
- 测试关联：[套件](../qa/uat/suites/metric-catalog/suite.md) · [用例](../qa/uat/suites/metric-catalog/cases.md) · [夹具](../qa/uat/suites/metric-catalog/fixtures.md)。SC 编号按对应 Spec 分别解释，不跨 Spec 合并为同一编号。
- 共享差异编号与完整性结论见 [2026-12-12 套件完整性审查](../reviews/2026-12-12-metric-spec-suite-completeness-review.md)；`MC-Gxx` 在三份 Spec／Plan 与测试台间共用，不另派同义编号。

## 本轮 0.42 代码合流（2026-12-12）

基础实现已合入 0.42，保持 S3；本条未达到完整功能验收。已修指标工具的同源权限与未绑表业务投影，原生 Excel、Schema/字段往返、存储一致性及健康失败反馈等未完成项按各自 MC-Gxx 保留。WebUI 前台验证因 Mac 锁屏阻塞，不用 API 或单测冒充通过。工程检查、局部 Docker 冒烟与差异归属见 [合流记录](../reviews/2026-12-12-metric-v042-merge-record.md)。

## 夹具与验证约定

- 最低充分档：`lean`；选型事实源为 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。普通功能与权限验收使用少量指标/语义层夹具。REQ-0242 巡检性能另设 `scale` 局部性能臂：按合同小批量自建 500 指标＋2000 表元数据，不能用 lean 功能样本推定性能通过；不要求 target-3m／target-10k。
- 复用策略：优先复用本机 Docker compose 已有 named volume；专属小批量夹具在测试目录隔离创建，测后移除。本任务不执行 ensure、seed 或重灌已有数据。
- Compose 显式项目名，使用 `docker compose -f deploy/compose/<file>.yml -p <project>`；一次性用例用 `run --rm`，执行会话结束 `down` 并保留 named volume。

## 目标

落地 Lucy 指标清单的零耦合数据底座：前后端共享的 Zod 契约（`webui/shared/metric-schema.ts`）、基于 `<contentRoot>/metrics/<domain>.yaml` 的安全原子存储层（`webui/server/metric-store.ts`），以及术语表补录。确保缺失 `metrics/` 目录的老客户实例零报错、不干扰既有 `semantic-layer/` 与 `publish-coordinator`。

## 开工前置

1. ~~委托人完成 Spec 01 评审与终稿确权（S2），裁定 O1–O2~~ → **已满足（2026-12-11 随 Wave 1 批准推进至 S2，O1＝A、O2＝A）**。
2. 2026-12-11 已发放 `REQ-0240` 开发授权（S3）并在独立分支实施；2026-12-12 纳入 v0.42.0，本次只迁入合同文档。
3. 核对现行 `webui/server/content-layout.ts`、`webui/server/paths.ts` 与 YAML 无 alias 写入工具的导出签名，确保复用而非复制。

## 实施步骤

| 步骤 | 范围 | 预计改动文件 | 验证 |
|---|---|---|---|
| 1 | 定义共享 Zod Schema、TypeScript 类型、双状态机校验（宽进严出）与结构化 `MetricStoreError` 错误码 | `webui/shared/metric-schema.ts` | 单测：SC-01、SC-02、SC-03（合法/非法组合矩阵） |
| 2 | 实现安全原子存储层：路径围栏、symlink 拒绝、`metrics/` 缺失静默返回空集、无 alias 确定性 YAML 序列化、临时文件原子 rename | `webui/server/metric-store.ts` | 单测：SC-04、SC-05、SC-06、SC-07、SC-08 |
| 3 | 补齐示例夹具（不写入默认生产配置，仅用于单测与 Demo 参考）并核对 `content-layout.ts` 零副作用 | `webui/server/__tests__/metric-store.test.ts`、`webui/shared/__tests__/metric-schema.test.ts` | Vitest 全绿；SC-09 差分确认未改动 `proxy/` 与 `data-qa-instructions.md` |
| 4 | 补录产品术语标准并运行静态门禁 | `webui/docs/00-product-terminology-standard.md` | `npm run typecheck`、`npm run lint:terminology`、`npm run lint:spec-docs` 全绿 |

## 浏览器验证

不适用：本条为数据契约与存储层，不改变用户可见 WebUI 表面；页面与健康提示分别按 Spec 02／03 的浏览器合同验收。

## 合流前实现差异

- `MC-G01`：字符串 `schema_version: "1.0"`、父域继承与可空治理字段尚未被分支实现完整接受；保持规范示例，SC-01 使用整份 golden fixture 验证。
- `MC-G02`：`metric_type`、`datatype`、`format`、治理更新时间存在静默丢弃风险，须修复共享 Schema 的字段往返后再验收；本次不改运行代码。

## 内容生命周期验证

按 Spec 01 §2.1，在 Docker 本机验证默认与外置 `LUCY_CONTENT_ROOT` 的实际指标目录均被内容备份覆盖；恢复后整份 YAML/稳定 ID/治理与绑表状态保持一致。降版保留 `metrics/` 目录，回升后可重读，不做破坏性清理。此检查挂 SC-07，由本套件既有内容生命周期验收承接；本次尚未执行，不扩大客户交付范围。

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
