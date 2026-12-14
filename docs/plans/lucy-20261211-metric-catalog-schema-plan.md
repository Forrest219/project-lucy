# Lucy v0.42 指标清单核心数据模型与存储契约 Plan（Spec 01）

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan（v0.42 指标清单套件 1/4） |
| 稳定 ID | REQ-0240 |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-11 |
| 基于材料 | [Spec 01](../specs/lucy-20261211-metric-catalog-schema-spec.md) v1.1 · [需求正文](../backlog/entries/REQ-0240-metric-catalog-schema-and-storage.md) |
| 状态 | S5｜UAT PASS 已收口（2026-12-13 Build 2；[跑次](../qa/uat/suites/metric-catalog/runs/2026-12-13-s5-build2/report.md) · [收口记录](../reviews/2026-12-13-req0240-0241-0242-s5-closure-record.md)；候选 `b62fc065`。≠ 可上线；≠ 发布取证） |
| 授权边界 | 2026-12-11 委托人发放 Wave 1（01+02）开发授权（S3），明确要求**在独立开发分支 `feat/v0.50-metric-catalog` 实施与验证，禁止合入 `lucy-v0.41`**；不改动 `CONTENT_DIR_NAMES` 既有 4 目录，不修改 `semantic-layer/` 与 KTX 上游源码 |
| 验收 | Spec 01 SC-01–SC-10（后端 Vitest 单测＋确定性序列化与原子写夹具＋门禁） |
| 本次优化计划版本 | v0.45.0（仅后继职责分授增量） |
| 本次优化批次 | P0 关联基线；增量以 REQ-0253 为准 |


## v0.45 职责分授后继合同（2026-12-12）

本条 `v0.42.0` 基础范围、原授权及 MC-G 差异编号保留；当前 S4.2 实测返工状态以头部与 Docker 跑次为准。本次仅添加 v0.45.0 计划标签；未来按职责授权的指标读取、普通维护、绑定及认证／废弃／删除，统一由 [REQ-0253 Spec](../specs/lucy-20261212-delegated-metric-maintenance-spec.md) 与 [Plan](../plans/lucy-20261212-delegated-metric-maintenance-plan.md) 承接。0241 基线的 Admin-only 写接口表不是未来职责分授规则，亦未被本次直接改变运行权限。0242 原 MCP 发现仍遵守 Agent 同源 ACL，不用 WebUI 账号职责替代。

后继实现须先补齐本条原存储一致性、字段往返及巡检等相关 MC-G 差异；不得把当前多文件逐次替换当作已实现事务，或用新职责需求替代旧差异收口。后继读投影、跨域移动、预演／幂等／中断恢复的增量验收以 0253 的 SC 为准；基线原 SC 与已有证据不重编号。本段仅登记 v0.45 后继合同，不实施该增量或其 UAT；不替代本条 v0.42 当前跑次。

## 0.42 范围与证据边界（2026-12-12）

- 委托人于 2026-12-12 将 REQ-0240、REQ-0241、REQ-0242 纳入 `v0.42.0`。保留原文件身份与 2026-12-11 独立分支授权历史；REQ-0243 仍为 `v0.50.0` 的 S1 草案，不随本批开发。
- 本次将 `origin/feat/v0.50-metric-catalog`（核对提交 `4405f686`）既有文档导回 `lucy-v0.42`，只对齐范围与合同。实现提交 `817ff773`（Wave 1）、`8b0917d4`（Wave 2）在前序文档导回时仍独立；本轮已将基础代码合入 `lucy-v0.42`，保留后续合同差异与未验收事实。
- 文档导回时的 S3／`NOT RUN` 是历史快照，已由本轮 Docker 实测取代，不得当作现值；分支既有单测与静态门禁仍不替代 UAT。当前 S4.2 与未完成矩阵见[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。
- 测试关联：[套件](../qa/uat/suites/metric-catalog/suite.md) · [用例](../qa/uat/suites/metric-catalog/cases.md) · [夹具](../qa/uat/suites/metric-catalog/fixtures.md)。SC 编号按对应 Spec 分别解释，不跨 Spec 合并为同一编号。
- 共享差异编号与完整性结论见 [2026-12-12 套件完整性审查](../reviews/2026-12-12-metric-spec-suite-completeness-review.md)；`MC-Gxx` 在三份 Spec／Plan 与测试台间共用，不另派同义编号。

## 0.42 代码合流历史（2026-12-12）

基础代码合入 `lucy-v0.42` 时的 S3、原生 Excel 待补及 Mac 锁屏阻塞只描述早期合流历史，已被后续实现与本轮 Docker 前台跑次取代，不得当作现值；原授权、源分支与工程检查见[合流记录](../reviews/2026-12-12-metric-v042-merge-record.md)。当前阶段与实测差异见头部及[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。

## 本轮 Docker UAT 进展（2026-12-12）

规范 golden YAML、nullable 治理输入与 `metric_type/datatype/format` 往返已在真实候选中实测失败（MC-G01／MC-G02）；UAT-MCAT-06 的第二次 rename 故障造成跨域移动半写（与 Spec 02 MC-G03 共用证据）。阶段进入 S4.2；修复后返回 S4.1 复验。证据与测试判定见[本轮跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)；未收口。

## 夹具与验证约定

- 最低充分档：`lean`；选型事实源为 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。普通功能与权限验收使用少量指标/语义层夹具。REQ-0242 巡检性能另设 `scale` 局部性能臂：按合同小批量自建 500 指标＋2000 表元数据，不能用 lean 功能样本推定性能通过；不要求 target-3m／target-10k。
- 复用策略：优先复用本机 Docker compose 已有 named volume；专属小批量夹具在测试目录隔离创建，测后移除。本任务不执行 ensure、seed 或重灌已有数据。
- Compose 显式项目名，使用 `docker compose -f deploy/compose/<file>.yml -p <project>`；一次性用例用 `run --rm`，执行会话结束 `down` 并保留 named volume。

## 目标

落地 Lucy 指标清单的零耦合数据底座：前后端共享的 Zod 契约（`webui/shared/metric-schema.ts`）、基于 `<contentRoot>/metrics/<domain>.yaml` 的安全原子存储层（`webui/server/metric-store.ts`），以及术语表补录。确保缺失 `metrics/` 目录的老客户实例零报错、不干扰既有 `semantic-layer/` 与 `publish-coordinator`。

## 开工前置

1. ~~委托人完成 Spec 01 评审与终稿确权（S2），裁定 O1–O2~~ → **已满足（2026-12-11 随 Wave 1 批准推进至 S2，O1＝A、O2＝A）**。
2. 2026-12-11 已发放 `REQ-0240` 开发授权（S3）并在独立分支实施；2026-12-12 纳入 v0.42.0；文档迁入是早期步骤，其后已合流运行代码并进入本轮实测返工。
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

## 合同差异与本轮实测

- `MC-G01`：规范 golden YAML 与 nullable 治理输入已在真实候选中实测失败；保留规范示例，修复版本、父域继承及 nullable 兼容后按 SC-01 整份复验。
- `MC-G02`：`metric_type`、`datatype`、`format` 已实测创建成功后读回丢失，须修复共享 Schema 后复验；治理更新时间仍待专项往返证据。
- UAT-MCAT-06：跨域移动第二次 rename 故障实测未恢复原状态，留下半写；与 Spec 02 MC-G03 共用修复与复验证据。见[本轮跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。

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
