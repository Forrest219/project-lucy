# 读取来源时关联定义可见性实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施计划 / v1.0 / 2026-12-28 |
| 稳定 ID | REQ-0339 · P1 · 目标版本 `—` · 不入核心分母 |
| 状态 | S4.2｜v1.0 终稿已确权，2026-12-28 获授权并实施，[UAT 返工](../qa/uat/suites/req0339-read-source-join-visibility/runs/2026-12-28-lean-mcp/report.md)，SC-10 未通过 · [REQ-0341 联合复验](../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0341/report.md)仍未通过 SC-10 |
| 独立终审 | [2026-12-28 R2 通过](../reviews/2026-12-28-req0339-s2-independent-review.md) · 遗留阻断 0 |
| 授权边界 | 2026-12-28 委托人批准 P1 独立立项、排查、设计及终稿确权。同日获 S3 四批开发及验收授权，通过后才收口 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [同编号 Spec](../specs/lucy-20261228-req0339-read-source-join-visibility-spec.md) · [愿景](../governance/vision.md) §1、5、6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AR-05 · MCP §6.3 |
| 需求与证据 | [正文](../backlog/entries/REQ-0339-read-source-join-visibility.md) · [根因及三组对照](../reviews/2026-12-28-req0339-baseline.md) |
| 验收 | [UAT-SUITE-REQ0339-READ-SOURCE-JOIN-VISIBILITY](../qa/uat/suites/req0339-read-source-join-visibility/suite.md) · SC-01～10 |
| 配对合同 | [Spec](../specs/lucy-20261228-req0339-read-source-join-visibility-spec.md)（产品取舍、画像、输出合同与验收以此为准） |

## 目标

在 Lucy 读取来源的成功响应中逐条裁决关联，未获准目标不披露，已获准关系仍可用。三组授权分别保留 0、1、2 条。标准名和兼容名一致。不改 KTX、角色存储、查询执行、工具注册表、导航、版本范围或客户配置。

## 开工前置

1. 独立终审无未闭合阻断，S2 确权后另获委托人 S3 授权。开工核对最新主干、工作树、总纲版本及已批准范围，复核与 `9af9b7351` 的响应路径差异。改范围先重审。
2. 按[夹具](../qa/uat/suites/req0339-read-source-join-visibility/fixtures.md)复用隔离 Docker lean 卷或小批量自建，记录镜像和发布代。先复核改前样例，确认 A 可用及三组差异，确认受限行域和 Hive 基线。脚本与证据只保留合成名称和必要摘要。
3. 开工和合入前复核 MIP 档位，本设计触及逐目标授权，按 `mip linked` 执行，预检[专项夹具](../qa/uat/suites/mcp-inquiry-performance/fixtures.md)、真实 Agent 和基线。缺前置时明确记录阻塞，不改判为局部通过。

## 实施批次与依赖

| 顺序 | 施工和责任边界 | 批次出口 |
|---|---|---|
| B1 合同回归 | 先在代理及投影测试固化双载体、全量／裁列、双工具名和 0/1/2 断言，记录改前失败及预期通过的合法对照。盘点 `read-source-resolution.ts` 的语义快照、可用关联语法、源键及失败分支 | 改前 SC-01、02 的隐藏断言应失败，SC-03 全授权和 SC-04 直接拒绝应通过，保留真实差异。若现有表示不足，列明需从同代已解析材料提取的最小字段 |
| B2 关系判定 | 在代理层实现独立、可测的关系投影。由来源解析链向输出传递请求级权限和同代事实；复用完整授权引擎和字段曝光裁决，不复制授权代数。建立一次性来源索引、限制解析复杂度、按规范对象去重。将可能触发 I/O 的状态校验批量预取，复用同代纯裁决，不在关联循环内反复调用顶层 ACL。以调用计数和对照用例核实与原授权语义一致。重验同步更新上下文 | SC-05、06 覆盖正反边界，单次读取无按边新增 I/O、跨请求最终缓存或隐式授权 |
| B3 下行接入 | `mcp-proxy.ts` 的 KTX 成功出口与 `field-exposure-discovery.ts` 协同，先做既有字段／行策略投影，再统一生成安全载体。核对 `maybeAppendContextDelivery` 追加之后的最终字节、`beginGatedResponse` 与 `barrier.isCurrent()`、错误回退和缓存。原始明细适配器专用的 `beforeCommit` 不承担来源读取屏障。Hive 及 scoped 路径保持既有白名单和零额外查询 | SC-01～09 自动测试通过。故障注入覆盖不完整载体、代际变化和撤权；确认没有旧正文旁路 |
| B4 真实验收 | 重建隔离候选，按矩阵先做 Day-0 正反样例，后做并发、发布、撤权、Hive 及专项 MIP。对比改前、候选，逐项留存证据与复核结论 | SC-01～10 全部通过，落盘跑次，核对测试台、Spec 及同码镜像 |

## 验收

以[用例](../qa/uat/suites/req0339-read-source-join-visibility/cases.md)执行。自动回归至少包含来源解析、代理 ACL、字段曝光、scoped 投影、Hive、查询护栏和追踪。类型检查、文档套件、阶段镜像、台账、变更涉及的 CI 必检与聚合检查均须核实。Day-0 首先执行单表、部分授权、全授权、直接拒绝、恢复，首败独立保存。不得以静态检查替代实时调用。

## 完成定义

S2 设计已确权。S3 获授权后完成 B1～B3，B4 进入 S4.1 实测，专项失败转 S4.2。S5 要求功能证据和性能证据完整、所有阻断闭合，Spec、需求台、测试台、索引同批回填。发布与交付另走流程。

## 风险与回退

- 只删 `to`、只改文本、按连接一刀切或把整个来源改成拒绝，均由双载体和合法对照拦截。未知扩展必须有明确投影规则才能输出。
- 旧客户端仍需可读的主来源。载体无法证明安全时按 Spec §2 拒绝并记录内部固定原因。部分合法关联丢失也阻断验收。
- 性能异常先定位逐边 I/O、重复解析和跨代重算。禁止通过关闭投影、放宽 ACL 或复用已撤销快照回退。出现回归即停止推进，保留证据，优先安全修复。仅能回到经同套负控证实安全的构建，无安全版本时保持受影响出口受控失败并保留授权目录与合法单表查询。
