# REQ-0330 发布工作台阻塞隔离与 503 回归 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 | Spec |
| 稳定 ID | REQ-0330 |
| 版本 | v1.0 |
| 阶段 | S3 |
| 状态 | S3｜独立终审通过，开发授权已获得，实施中 |
| 目标版本 | 待排期 |
| 关联 | [需求](../backlog/entries/REQ-0330-workbench-stall.md) · [Spec](../specs/lucy-20261227-req0330-workbench-stall-spec.md) · [Plan](../plans/lucy-20261227-req0330-workbench-stall-plan.md) · [UAT](../qa/uat/suites/req0330-workbench-stall/suite.md) |
| 验收 | [UAT-SUITE-REQ0330-WORKBENCH-STALL](../qa/uat/suites/req0330-workbench-stall/suite.md) · WB-01–06 · 未评 |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-11 |
| 架构对齐说明 | 沿用管理读鉴权，保留语义身份、证据与基线，失败显式返回，隔离并发读取，不改变写入和发布协议。 |
| 授权边界 | 2026-12-27 已批准 A、B、C，独立终审通过后，仅实施本合同内的修复和隔离测试。 |
| 独立终审 | [S2 通过](../reviews/2026-12-27-req0330-s2.md) |
| 更新 | 2026-12-27 |

## 闭口层级

- 层级：功能合同
- 本条承诺：大型清单的影响分析不在 WebUI 主线程同步执行。保持授权、差异、影响范围与证据语义。
- 本条出口：WB-01–06 实测与 CR，记录不确定项。
- 不在本条出口：D 取证增强、其他页面产品代码修复、历史生产归因、升级或发布。
- 上线关系：本条收口不表示可上线。

## 用户画像

| 画像 | 变化 | 验收 |
|---|---|---|
| P1 问数方 | ↑ 纯 MCP（Cursor、Claude、WorkBuddy）与管理读不依赖前台，保持原授权 | WB-04 |
| P2 治理方 | ↑ 工作台保留基线、影响、证据、错误及恢复 | WB-01、02 |
| P3 运维方 | ↑ 隔离失败与饱和明确可重试，禁止伪绿和静默截断 | WB-03、05 |
| P4 管理层 | → 不改变数据口径 | WB-02、06 |

## 合同

1. A 在既有 GET /api/diff 鉴权后沿用一次内容扫描和同一快照。把影响分析（包括全量索引、YAML 解析及依赖解析）移到资源受限的独立执行单元，保持内容根、身份、文件差异、基线、证据、eval 域与不完整提示。不得跳过大清单或空变更、同步回退、复用过期快照、串项目或泄露秘密。保持原写路径、KTX、导航不变。
2. 默认单并发、无无界排队，单任务总截止不超过 55 秒，单子进程 V8 老生代不超过 1024 MiB，限制载荷。取消、排空、超时与异常有终态，进程退出后才归还槽位。基础设施异常返回明确、脱敏、可恢复的失败，不能返回完整成功或空数据。破损清单保留原有阻断语义。
3. B 盘点全部页面与服务路由及共享调用链，列出分母、可重复方法、未覆盖项和有源码定位的分级发现，区分主线程风险、已有隔离与待实测。未验证项不得宣称根因。
4. C 在实际 CI 接线中用两份大型清单测空和真实非空变更，核对 HTTP 业务结果、连续探针与进程标识；本地独立 Docker 验前台、API、纯 MCP。每场景 GET /api/diff 和前台各 <60 秒；大请求内三探针真实重叠，每次 ≤1800 ms 且业务健康，WebUI 代次与启动标识稳定，无计划外 5xx、替换和丢样。隔离 HTTP CI 定时器最大额外延迟 <500 ms，保留失败和负控。MIP local。

## 核心流程（伪代码）

```text
authorizeExistingRead()
scanOnceAndCaptureSnapshot()
impact = await boundedImpact(snapshot, resolvedRoot, cancellation)
return existingReadWithEvidenceAndImpact()
```
