# P0-1 业务日完整性与缺批提示开发计划

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能实施 Plan / v1.0 |
| 日期 / 需求 | 2026-12-28 · [REQ-0350](../backlog/entries/REQ-0350-daily-completeness.md) · [配对 Spec](../specs/lucy-20261228-daily-completeness-spec.md) |
| 状态 | S2｜终稿已确权（2026-12-28 [独立终审](../reviews/2026-12-28-lus001-round1-final-review.md)通过），待开发授权 |
| 验收 | SC-01～06 · [测试套件](../qa/uat/suites/lus001-daily-analysis/suite.md) · NOT RUN |
| 目标版本 / 台账号 | — / 无 |
| 授权边界 | 仅设计。未排版本，开发、验收和发布另行决定 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261228-daily-completeness-spec.md) · [愿景](../governance/vision.md) §1、§5 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · 治理面 §2 · AR-02 · AR-05 |
| 夹具档／复用 | lean，复用隔离项目已有 named volume，缺失小批量自建，见[夹具](../qa/uat/suites/lus001-daily-analysis/fixtures.md) |
| 对侧 | project-moz · US-055 · docs/specs/spec-015-daily-completeness.md · docs/plans/2026-12-28-spec-015-daily-completeness.md |
| 依据 | [故事](../stories/LUS-001-query-to-daily-analysis.md) · [评估 §3A](../reviews/2026-12-28-lus001-value-review.md) · [接口约定](../design/lus001-round1-contract.md#coverage) · [联合计划](../roadmap/lucy-20261228-lus001-joint-iteration.md) |

## 目标

按[配对 Spec](../specs/lucy-20261228-daily-completeness-spec.md)的产品取舍交付业务日完整性与缺批提示。以下为获得单独开发授权后的顺序。每步先留旧候选的失败证据，再做最小修改与同条件回归。

## 开工前置

确认来源负责人、公共完结许可、可信输出读取方式和单产品试点。先按评估 3A 测现有候选。若无法从真实执行侧取得同快照凭据，只允许给未知，正例记阻塞。

## 开发顺序

| 批次与责任 | 修改位置和先失败的例子 | 离开条件 |
|---|---|---|
| L1 代理合同 | webui/server/modules/data-modeling 下 schemas、orchestration.ts 与模块测试。先送错误状态组合、旧回包 | 原 v1 可读，只有协商成功接受 A，SC-03、05 |
| L2 发布与缓存 | staging.ts、freshness-cache.ts。建立受控映射导入和实际执行回执核验，先复现同名误命中与切换竞态 | 全坐标和代次隔离，失败即清，SC-02～04 |
| L3 问数 | webui/server/proxy 下 mcp-proxy.ts、answer-verifiability.ts 和模块 instructions-fragment.ts。先留缺批被解释成零的对照 | 真实代理返回分离的时效和可读提示，SC-01～06 |
| L4 联合 QA | Moz SPEC-015 先提供三组独立输出与直读对照，Lucy 重放 T6 与 T5 的日期判断 | 保留日期、映射代次、匿名角色、工具往返和失效窗口，T5 盲问仍另验 |

## 风险与撤回

复用共用问数代理，按 mip linked 联跑[问数性能](../qa/uat/suites/mcp-inquiry-performance/suite.md)。同负载记录开关前后耗时和 SPI 调用数，新增同步调用须为零。发现错绑、漏权或回退后残留则停 A、清缓存与映射、重验原读，保留后台故障分类与关联号，不记录结果行。

## 验收与完成定义

Lucy 负责 SC-01～06 脱敏输入输出、实际工具和授权结果，Moz 交叉核对版本与关联记录。用实际服务进程覆盖本地边界，锁定提交和配置，拒绝与恢复各留一次，保留首败。开发后独立审差异，按 Spec 关闭功能合同。跨仓再按[测试套件](../qa/uat/suites/lus001-daily-analysis/suite.md)在隔离 Compose 留证，不能用局部通过改写整套结论。无前台变更，默认不跑浏览器。若实际涉及前台，重新评估范围，补真实前台与 API 分列计时。

T5 本轮仅核 B 的明确日期和缺同输出 A 证明时暂缓比较，不能判 T5 通过。T6 核对重放后授权不重复以及观测与问数的产品和有效范围一致。联合验收涉及管理观测时另记真实前台和 API 计时。
