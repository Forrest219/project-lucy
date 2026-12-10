# UAT-SUITE-MCP-ROW-CAP-DISCLOSURE — 一期核心（rowCap／batchHint）

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-ROW-CAP-DISCLOSURE` |
| 总账 | REQ-0221 |
| 合同版本 | Spec／Plan v0.4（S5 scoped）；**本套件＝一期核心切片**（委托人 2026-12-10 批准拆套） |
| 关联 | [Spec](../../../../specs/lucy-20261209-mcp-row-cap-disclosure-spec.md) · [Plan](../../../../plans/lucy-20261209-mcp-row-cap-disclosure-plan.md) · [正文](../../../../backlog/entries/REQ-0221-mcp-row-cap-disclosure-and-batched-fetch.md) · [FUP](../mcp-row-cap-disclosure-fup/suite.md) · [拆套记录](../../../../superpowers/plans/2026-12-10-req0221-0222-uat-suite-split.md) |
| 环境 | 隔离本机 Docker lab（`lucy-doris-sim`）；真实纯 MCP；interactive＋integration；无浏览器 |
| 验收面 | `suite-faces.json`：`faces=[mcp]`、`tier=strict` |
| 结果 | 见 INDEX；核心 PASS WITH FINDINGS 支撑 S5 scoped；FUP 挂 v0.41.0；≠ 可上线 |

## 范围

**本套件只证核心目标：** 成功路径 `rowCap` 披露；钳位／触顶／短页诚实；`manifest_pk` 单列 `batchHint` 与 5+1 游标 oracle；服务端 `initialize` 指导下发。

**不在本套件（归 FUP）：** ksxc Agent 行为；P-C／P-N／行策略全负控；宽行背压；改前镜像 B 逐项对照；smoke／tools/list 基线差分；注入失败全矩阵。

## 夹具与执行前置

| 代号 | 定义 | 缺失时 |
|---|---|---|
| ID-I | `workloadClass=interactive` | 整套 BLOCKED |
| ID-G | `workloadClass=integration` | RCD-02 BLOCKED |
| P-A | 四分区外表 500／1000／5000／20000，已发布单列 pk `id` | 整套 BLOCKED |
| O | 独立 oracle：有序主键切片（不取自接口） | RCD-04 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| RCD-R0 | 前置 | 镜像 ID、gitSha、MCP 地址、身份；Docker healthy 且 health 数据真实 ready |
| RCD-01 | SC-01 | ID-I 在 5000 行分区 `limit=5000`→返回 1000；`rowCap`：`requestedLimit=5000`、`effectiveLimit=1000`、`clamped=true`、`returnedRows=1000`、`mayHaveMore=true`；合规 `limit=1000`→`clamped=false`、`mayHaveMore=true`。三载体至少文本载体完整；有结构化／`_meta` 则核对一致 |
| RCD-02 | SC-02 | ID-G：20k 上 `limit=2500`→`clamped=false`、`returnedRows=2500`、`mayHaveMore=true`；5k 上 `limit=10000`→`returnedRows=5000`、`mayHaveMore=false` |
| RCD-03 | SC-03（短页臂） | 500 行分区 `limit=1000`→`returnedRows=500`、`mayHaveMore=false`、无 `batchHint` |
| RCD-04 | SC-04 | 倒序首屏后 `restart=from_first_page_asc`；5+1 页与 O 逐页主键相等，合并无重复无遗漏；前 5 页 `mayHaveMore` 不为 `false` |
| RCD-08 | SC-08（握手臂） | 候选镜像 `initialize.result.instructions` 含 `rowCap`／`batchHint`／`mayHaveMore`（不依赖 ksxc） |

## 判定纪律

- 任一必做 FAIL／BLOCKED → 整套不得 PASS／PASS WITH GAP。
- 基线 B、ksxc、P-C／P-N／P-W、smoke 差分**不是**本套件前置；缺失不得拖垮本套件。
- 本套件 PASS／PASS WITH FINDINGS **不得**主张 Spec SC-05–SC-07／SC-09 已关闭。

## 跑次

- [2026-12-10-v041-s5-core](runs/2026-12-10-v041-s5-core/report.md)（合入 lucy-v0.41 后；S5 证据）
- [2026-12-10-phase1-core](runs/2026-12-10-phase1-core/report.md)（分支镜像 day0；历史）
