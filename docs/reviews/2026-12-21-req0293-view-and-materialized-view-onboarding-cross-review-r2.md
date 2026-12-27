# REQ-0293 视图与物化视图接入 — 第 2 轮对抗性复核

| 元数据 | 内容 |
|---|---|
| 文档类型 | Review（独立对抗性复核记录） |
| 复核对象 | [Spec v0.2-draft](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v0.2-draft](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) · [需求正文](../backlog/entries/REQ-0293-view-and-materialized-view-onboarding.md) |
| 上游记录 | [第 1 轮评审](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r1.md) |
| 评审方式 | Codex CLI 只读沙箱（`codex exec -s read-only`），独立会话，无运行代码改动 |
| 评审日期 | 2026-12-21 |
| 结论 | **退回修订**（4 阻塞／4 高／3 中） |
| 复评基线 | 修订后为 [Spec v0.3-draft](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v0.3-draft](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) |
| 声明 | 只读评审；未改运行代码；未执行 SC；未终稿确权；未开发授权 |

## 1. 第 1 轮发现闭合判定

| ID | 判定 | 残留问题（摘要） |
|---|---|---|
| F01 | 未闭合 | 结构伪代码把探测 `unknown` 误判为 `type_unsupported`；快照差异另有独立 `missing` 事件路径 |
| F02 | 部分闭合 | 未证明视图结构结果如何经 append／上传成为可启用 Manifest |
| F03 | 部分闭合 | sidecar 并发、损坏与失效合同不足 |
| F04 | 部分闭合 | 前端类型仍是旧联合，Plan 又禁止改前端；缺兼容方案与编译门禁 |
| F05 | 部分闭合 | 存在性成员检查缺批次复用与数量／时间预算 |
| F06 | 部分闭合 | 指定的 guidance 模块不处理这两个拒绝码；公开提示接线未设计 |
| F07 | 未闭合 | 新增清单行、计数与状态本身即用户可见变化，浏览器豁免不成立 |
| F08 | 部分闭合 | 样本、版本、账号与不可达出口未冻结；追踪表与引擎对象模型不一致 |
| F09 | 部分闭合 | 需求正文仍有未证实表述，且带字面量 `+` |
| F10 | 部分闭合 | SQLite 低版本 virtual／shadow 判别缺可执行规则；第二梯队回归难以证伪 |

## 2. 新增发现与处置

| ID | 严重度 | 位置 | 源码事实与问题 | 处置 |
|---|---|---|---|---|
| N1 | 高 | Plan T1；`webui/src/lib/types.ts:325` | 服务端扩 `UNKNOWN` 而前端仍是旧联合，且 Plan 禁止改前端；运行时契约失配 | **已回写**：仅允许 `types.ts` 纯类型迁移；T1 加 `tsc`／构建门禁；SC-12 范围守卫 |
| N2 | 高 | Spec D5／SC-05 | sidecar 单文件多连接写会丢更新；缺损坏、过期、迟到写入合同 | **已回写**：D5 读改写锁＋临时 0600＋`rename`＋generation 迟到丢弃＋损坏回退告警；SC-05 补并发／损坏／过期测试 |
| N3 | 阻塞 | Spec D3／§3.1／SC-02 | 五类连接缺逐驱动探测 SQL、权限与预算；结构伪代码把 `unknown` 映射为 `type_unsupported` | **已回写**：新增 §3.1 逐驱动探测表；伪代码三态分支；预算 50 对象／并发 1／整批 10s／单语句 8s；外部 Catalog 单次列表复用 |
| N4 | 阻塞 | Spec D6／SC-04 | 未证明视图结构结果可经 append／上传成为可启用 Manifest | **已回写**：D6 明确「受控上传→catalog reload→启用→发布→纯 MCP」主路径；某驱动只能手工则称手工主路径；SC-04 分别验硬拒／告警／成功 |
| N5 | 高 | Plan T5 | 只改 `detail-sync-guidance.ts` 不足以保证专属提示到达公开响应 | **已回写**：D7 补 `detail-grain.ts`→`mcp-proxy.ts:3388-3406` hint→公开 `detail_true_rows_unavailable` 全链断言 |
| N6 | 阻塞 | Spec D8／SC-08 | 持续发现独立 `missing` 事件、`ReconciliationState` 四数组与事件 version 1 未纳入兼容合同 | **已回写**：D8 保持旧四数组＋新增可选 `objectStates`；事件保持 `version:1` 仅加可选字段；`missing` 仅确认不存在时写、`unknown` 不写；补旧数据回归 |
| N7 | 中 | Spec SC-10／Plan T8 | 「按原状态」缺逐连接基线与可执行断言，难以证伪 | **已回写**：SC-10 要求逐驱动列出现有测试或最小断言；不可达记 BLOCKED |
| N8 | 阻塞 | Spec SC-12／Plan 浏览器验证 | `git diff` 只查文件名，不能验证类型兼容与用户可见结果 | **已回写**：删除交互合同豁免，补交互合同／元素清单／交互评审；SC-12 范围检查与 `tsc`／构建并列；T9 真实前台浏览器 E1–E9＋计时 |
| N9 | 中 | Spec SC-11 | 六级支持状态与运行时 `UNKNOWN` 关系未定义 | **已回写**：SC-11 明确能力状态与运行时对象类型**正交**，含 `UNKNOWN` 回退、责任人、复核时间 |
| N10 | 高 | Spec D11／Plan 风险 | `UNKNOWN` 只有方向，无分母、窗口、阈值、负责人与可见说明 | **已回写**：D11 定义按连接／原因统计、3 次刷新窗口、20% 阈值、降级 `gated`、Owner 责任与用户说明 |
| N11 | 中 | 需求正文 | 正文带字面量 `+`；「生产」「无 UI 与结构读取支持」超出源码可证明范围 | **已回写**：清理 Markdown；改为 A／C 级事实；删除无证据的「生产」表述 |

## 3. 门禁与遗漏

1. 先修设计阻断：三态必须贯穿结构读取、持续发现事件与连接存在性检查；同时冻结 Manifest 写入到启用的可执行主路径。
2. 补兼容与验证合同：前端类型与事件消费者迁移、sidecar 生命周期、真实前台浏览器与计时；范围守卫不能替代构建和行为验证。
3. 保持证据等级：SelectDB／Doris 目标版本的 SQL、权限和性能，PostgreSQL MV、SQLite 部署运行库、KTX 视图扫描及编译行为均未核实；相应验收须留实际跑次。
4. 收紧验收矩阵：按引擎实际对象模型列样本，给第二梯队可证伪断言；明确 `UNKNOWN` 的故障可观测性与用户解释。

## 4. 报告声明

本报告为只读评审；未修改任何文件，未改运行代码，未执行 git 写操作，未运行 Docker；SC 未执行；未终稿确权；未开发授权。
