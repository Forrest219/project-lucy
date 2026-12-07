# REQ-0183 MCP 明细 grain 对齐与过滤值来源引用诚实

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0183` |
| 类型 | 事故修复 |
| 优先级 | P1（不入既有核心分母） |
| 阶段 | S4 |
| 目标版本 | `v0.40.0`（2026-12-06 委托人裁定：同列车非核心，只复测，不挡核心完成） |
| 授权边界 | 委托人 2026-12-04 明示「授权定稿，进入开发」，后授权修复四项 CR 发现。终稿确权＋开发授权已获得；实现已落地，待验收。2026-12-08 委托人明示「支持修订合同，推进到 S5」：Spec v1.1 修订 SC-G05（N 臂改判 `row_identity_unproven`，`no_grain` 由单测覆盖），并授权 r2 复测批（G05／G08／G09／G10／F06＋回归）。UAT NOT PASS（[isolate lean](../../qa/uat/suites/mcp-detail-grain-filter-ref/runs/2026-12-06-cursor-dfr-isolate.md)：PASS 15／BLOCKED 2／PARTIAL 3）；≠ 功能合同收口；≠ 可上线。 |

## 来源与背景

- 提出日期／来源：2026-12-04／客户与 FDE 反馈《Lucy MCP 明细查询与来源歧义问题反馈》（坚果云 `WIP@坚果云/lucy 升级相关/Lucy明细查询与来源歧义问题反馈_20261204.md`）；本机 Docker `lucy-local-docker`（`:57881`）对照复现
- 现象一：表已启用、权限诊断允许、`lucy_read_source` 展示 grain，无业务 measures 的有界明细仍返回 `detail_true_rows_unavailable`
- 现象二：来源已钉选的审计／文本搜索中，filter `value` 含点号表名（如 `biz.ceo_report`）时误拦 `source_ambiguity_gate`；同形仅改值为 `CEO` 则放行
- 定性（复现结论）：Lucy MCP Proxy 产品缺陷，非 Doris／MySQL 协议或权限发布问题

## 期望方向（非实现承诺）

- 明细 grain 与已生效目录／`lucy_read_source` 同代可对账；可信治理 grain／主键、最终字段权限允许时有界明细成交。扫描全列补全不自动证明唯一行标识；真无 grain、行标识未证明、未暴露字段与定义不可用须诚实区分并给 MCP 诊断，不能把聚合重复行标成真明细
- 结构化 filter 的 `value`／`values` 同时移出实际来源及 unresolved 两集合；已知／无权／未知表名都只作字面值，原过滤语义不丢失；真正引用位的硬线保留
- 本地 Docker lean 可复现正反例；回归挂测试台，不依赖腾讯云／客户现场

## 非目标与边界

- 不放宽 ACL／行权限／字段暴露／口径绑定硬线
- 不恢复默认 `technical_projection` 伪明细；不取消 REQ-0124 真明细合同
- 不把 kill switch／只改问法／只改 instructions 当作本条出口
- 不改 WebUI；不以客户 amd64／Helm 交付为本条验收环境
- 不新增没有可信行标识的物理逐行读取引擎；诚实拒绝这类表不表示原逐行任务已完成，也不宣称本条修复所有非空 grain 来源

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- [Spec](../../specs/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md) · [Plan](../../plans/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-plan.md)
- [UAT](../../qa/uat/suites/mcp-detail-grain-filter-ref/suite.md)
- [文档修订记录](../../reviews/2026-12-04-req0183-document-revision.md)（五项发现映射；SC-G01–G10／SC-F01–F10；UAT 仍 NOT RUN）
- [四项 CR 修复记录](../../reviews/2026-12-04-req0183-code-remediation.md) · [isolate lean 跑次](../../qa/uat/suites/mcp-detail-grain-filter-ref/runs/2026-12-06-cursor-dfr-isolate.md)（当前进度；Day-0／B2 为历史子集）
- 父／相关：[REQ-0124 真明细](../../specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md) · [P1-35／REQ-030-056 来源歧义逃生](../../specs/lucy-20261116-source-ambiguity-mcp-escape-spec.md) · [P0-3 表级歧义门闩](../../specs/lucy-20261107-source-ambiguity-gate-spec.md)
