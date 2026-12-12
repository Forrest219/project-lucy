# REQ-0241：WebUI 轻量指标清单（`/metrics`）、三区渐进表单与 原生 Excel（.xlsx）与 CSV 批量导入

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0241` |
| 类型 | 需求 |
| 优先级 | P0（`v0.42.0` 核心：指标清单 2/4） |
| 阶段 | S4.2 |
| 目标版本 | v0.42.0 |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-11 委托人已独立确认新增 `/metrics` 导航入口并发放 Wave 1（01+02）开发授权（S3），在独立分支 `feat/v0.50-metric-catalog` 实施与验证、禁止合入 `lucy-v0.41`；≠ 功能合同收口；≠ 可上线 |

## 0.42 范围与证据边界（2026-12-12）

委托人将本条纳入 `v0.42.0`，基础代码已合入 `lucy-v0.42`。2026-12-11 的开发授权与独立分支实施事实保留；文档导回时的“代码未合流、S3、NOT RUN”仅为历史快照，已被本轮 Docker 实测取代，不得当作现值。REQ-0243 仍为 0.50/S1 草案。

原生 Excel／CSV 已实现，真实 Docker 前台已各完成 100 行导入并读回；继承的 Schema／字段保真与跨域第二次 rename 失败恢复仍实测失败。当前 S4.2，完整格式、资源、故障和恢复矩阵尚待验。证据与测试判定见[本轮 Docker UAT](../../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)，不以局部成功代替整套验收。

## 原生 Excel 范围修订（2026-12-12 本轮）

委托人明确要求 0.42 支持直接上传原生 `.xlsx`，并对格式/校验作约束。当前范围改为原生xlsx主入口、CSV兼容，取代先前CSV首版/xlsx后置口径；旧记录仅作历史。合同修订时的“原生 xlsx 尚未实现、S3／NOT RUN”是历史快照；后续已实现 xlsx／模板／受限解析与预检，并在本轮真实前台完成 XLSX／CSV 各 100 行导入。MC-G04 的完整校验与恢复矩阵尚待验；当前返工阶段以 Spec 头部 S4.2 为准。

## 来源与背景

- 提出日期 / 来源：2026-12-11／委托人（xingchen）。承接 [REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md) 的数据契约，面向业务人员与数据治理方提供低门槛的 WebUI 指标清单管理入口与旧 Excel 字典迁移能力。
- 痛点：指标口径长期散落在 Excel 中难以共享与检索；如果强行要求录入指标时同步配置复杂的语义层表绑定，业务人员不会用，导致上线阻力大。

## 期望方向（非实现承诺）

- 提供独立 Fastify CRUD API（`webui/server/metrics.ts`）与 WebUI `/metrics` 列表页（支持按治理状态、绑表进度、业务域与同义词筛选）。
- 采用三区渐进侧滑抽屉表单：1. 基础口径（默认展开，4 项必填 30 秒完成草稿保存）；2. 表与语义绑定（默认折叠，只读读取 `semantic-layer/` 级联下拉）；3. Agent 避坑与校验（默认折叠）。
- 提供原生 `.xlsx` 上传与可下载标准模板、CSV兼容；7列4必填，选1个可见工作表/首行表头映射，域填写合法技术标识，保留源行列地址与前导零，隐藏/筛选数据行透明计数，不自动合并说明/隐藏/其他表。
- 按 Spec v1.2 校验文件/资源/表头/单元格/公式与错误值，提供具体原因和修复路径。原始文件10MiB、解压实际总量50MiB与1000项、所选表64列/10000物理行/640000节点、规范JSON2MiB和500非空业务行分别限制；惰性可取消worker不替代资源边界。
- `dryRun`零写，文件/映射/内容/策略改变作废旧报告；默认行错不提交，明确仅导有效行才部分导入。服务端独立重验白名单业务字段/权限/ID/冲突，强制 `draft + unbound` 并保护已认证/废弃条目；正式提交后核对真实回执，写盘部分失败不假报零写或全成功。
- 独立于 `publish-coordinator` 主发布流，不触发 KTX 全量重载，语义层读取异常时不阻塞纯文字指标录入。

## 非目标与边界

- 不在本条范围：数据契约与落盘底座（归 [REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md)）、断链巡检与 MCP 运行时工具（归 [REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md)）、Evals 校验与审计回流飞轮（归 [REQ-0243](REQ-0243-metric-flywheel-evals-and-feedback.md)）。
- 不做仪表盘式 KPI 看板堆砌，不将指标清单嵌入发布工作台同步流。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：[Spec 02](../../specs/lucy-20261211-metric-webui-form-spec.md)（v1.2，S4.2，`/metrics` 导航 IA 已独立确认） · [Plan](../../plans/lucy-20261211-metric-webui-form-plan.md)（v1.2，S4.2）
- 同套件拆分条目：[REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md) · [REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md) · [REQ-0243](REQ-0243-metric-flywheel-evals-and-feedback.md)
