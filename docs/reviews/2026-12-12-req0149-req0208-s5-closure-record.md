# REQ-0149 语义执行门禁逃生与 Manifest 度量边界 ／ REQ-0208 大表查询护栏与按数据源故障隔离 — S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0149／REQ-0208 S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-12 |
| 撰写人 | KSXC Agent |
| 委托人 | xingchen |
| 基于材料 | [REQ-0149 Spec](../specs/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md) · [REQ-0208 Spec](../specs/lucy-20261211-large-table-query-guard-and-source-isolation-spec.md) · [终稿确权评审](./2026-12-11-req0149-req0208-final-review.md) · [开发授权](./2026-12-12-req0149-req0208-development-authorization.md) · [SEG 跑次](../qa/uat/suites/semantic-execution-gate-escape/runs/2026-12-12-ksxc-uat/report.md) · [LTG 跑次](../qa/uat/suites/large-table-query-guard/runs/2026-12-12-ksxc-uat/report.md) |
| 适用范围 | `REQ-0149` 与 `REQ-0208` 功能合同 S5（Phase 1）。≠ 可上线；≠ 发布取证；≠ Phase 2／P4 收益 |
| 输出位置 | `docs/reviews/2026-12-12-req0149-req0208-s5-closure-record.md` |

## S5 准入三条

| # | 条件 | 证据 |
|---|---|---|
| 1 | 测试台必做套件实测 | SEG：`PASS`；LTG：`PASS WITH GAP`（LTG-05 触发臂 BLOCKED，单测覆盖） |
| 2 | `runs/` 落盘 | `docs/qa/uat/suites/semantic-execution-gate-escape/runs/2026-12-12-ksxc-uat/`、`docs/qa/uat/suites/large-table-query-guard/runs/2026-12-12-ksxc-uat/` |
| 3 | 收口记录 | 本文 |

## 候选

- 镜像 `project-lucy:uat-0149-0208`，image id `9bcd51686262`，manifest `sha256:9bcd516862623c01849bff44dcae81e8ba94298e33f06d963ae592a736be777f`。
- 源 SHA `2d233c0d6834960ec44eb813d72cff6a74553552`，`gitDirty=true`（含未提交实现与文档）。
- 本机 `linux/amd64` 候选（宿主 `linux/arm64` 经仿真运行），只证明功能合同。

## REQ-0149（SEG）

| 用例 | Spec | 判定 | 证据要点 |
|---|---|---|---|
| SEG-R0 | 前置 | PASS | 镜像／SHA／dirty／KTX 已记录；双容器健康 |
| SEG-01 | SC-01 | PASS | 顶层与条目级 `measures` 均 `OVERLAY_FIELD_IN_MANIFEST`；合法 Manifest 放行 |
| SEG-02 | SC-02 | PASS | `manifest_measure_unsupported`／`stale_store_unreadable`+`degraded`／`unknown` 分类正确；只读字节不变 |
| SEG-03 | SC-03 | PASS | reload 联动 `semanticExecutionLinkage.triggered=true`，按 release 去重 |
| SEG-04 | SC-04 | PASS | `reverify` 逐源 `still_gated`／`cooling_down`／`release_missing`；非法 mode 400 |
| SEG-05 | SC-05 | PASS | 非 Owner 403；空源／短 reason 400；`force_clear` 逐源 `cleared`、未点名源不受影响；审计 `committed` |
| SEG-06 | SC-06 | PASS | 定向回归 6 套件 103 passed + 新增 6 套件 24 passed |

→ **`REQ-0149` 升 S5**。

## REQ-0208（LTG，Phase 1）

| 用例 | Spec | 判定 | 证据要点 |
|---|---|---|---|
| LTG-R0 | 前置 | PASS | 镜像／SHA／dirty／双源／并发配置已记录 |
| LTG-01 | SC-01 | PASS | `lucy_read_source` 透出 `queryGuard`（源级 require 覆盖连接级 warn）；非法配置解析 fail-closed |
| LTG-02 | SC-02 | PASS | `require` 无过滤 `missing_required_filter`、`retryable=true`；补过滤成功；字符串 filter 保守拒绝；审计原因码正确 |
| LTG-03 | SC-03 | PASS WITH GAP | `warn` 放行 + `_meta.lucy.queryGuard`；`data.next_step` 被 AV 投影丢弃（F-LTG-03） |
| LTG-04 | SC-04 | PASS | 连接级舱壁 `capacityScope=connection`、`active=2 max=2`；槽位 100% 归还 |
| LTG-05 | SC-05 | PASS WITH GAP | 分类矩阵／有界状态单测；触发臂 API BLOCKED（F-LTG-05） |
| LTG-06 | SC-06 | PASS | 定向回归 103 + 新增 24 passed |

→ **`REQ-0208` 升 S5（Phase 1 scoped）**。

## 本轮修复

| 修复 | 说明 | 验证 |
|---|---|---|
| F-SEG-01 | `force_clear` 空 `sources[]` 曾回退为「清空全部 stale 源」（fail-open），违反 Spec D4 | 改为抛 `400 INVALID_RECOVER_REQUEST`；新增单测；新镜像 API 复验 |
| F-LTG-01 | `lucy_read_source` 未透出 `queryGuard` 配置（SC-01 缺口） | 新增 `resolveQueryGuardForSource` 并注入 `_meta.lucy.queryGuard`／`data.queryGuard`；单测 + API 复验 |

## Findings

| ID | 说明 | 处置 |
|---|---|---|
| F-LTG-03 | `warn` 提示 `data.next_step` 被 `projectBlockLossless` 从原始上游 wire 重建时丢弃 | **已修复**：`applyAnswerVerifiabilityToLucyQuery` 新增 `extraResultData`，`projectBlockLossless` 回填 `enriched.result.data`；单测「SC-03 data 保留」通过；API 复验待镜像重建 |
| F-LTG-05 | 熔断 `recordFailure` 仅 HTTP 4xx/5xx 上游失败路径触发；fetch 超时路径不写状态 | **已修复**：`dispatch` fetch 错误路径补 `isConnectionCircuitFailure`→`recordFailure`；单测/类型检查通过；API 级 5 次超时触发待镜像重建 |
| F-SEG-02 | open 模式 `recover`／`reload` 返回 400 `AUTH_NOT_CONFIGURED` | 与 Spec D4 一致；正例在 required 容器执行 |

> **补记（2026-12-12 晚）**：F-LTG-03／F-LTG-05 两处缺口已补代码与单测（见 [LTG 跑次补记](../qa/uat/suites/large-table-query-guard/runs/2026-12-12-ksxc-uat/report.md#补记2026-12-12-晚用户授权补缺口)）。本跑次镜像 `9bcd5168` 早于修复；API 级复验按用户决定暂缓（镜像先不重建），功能合同以代码 + 单测为准。

## 委托人确认

- 2026-12-12：授权多 Agent 开发、Docker 构建镜像、完成测试并推进到 S5。

## 声明

S5 功能合同收口 ≠ 可上线 ≠ 发布取证完成。REQ-0208 只证明「过滤列存在」护栏与连接级隔离，**不证明**过滤具有选择性；P4 收益不得超出此边界。LTG-05 触发臂与 `data.next_step` 为已披露缺口，客户侧证据归发布取证。
