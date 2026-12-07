# REQ-0161 S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0161 `lucy_config` 控制面接通层 S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec v0.5](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md)、[Plan「推进到 S5」](../plans/lucy-20261202-lucy-config-control-plane-role-plan.md)、[统一候选全套复验](../qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-07-e59f9994-s5-full/report.md)、[Gate A 复验](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-e59f9994-gate-a/report.md) |
| 适用范围 | REQ-0161 开发台由 S4 推进到 S5 的依据 |
| 输出位置 | docs/reviews/2026-12-07-req0161-s5-closure-record.md |

## 结论

REQ-0161 推进到 **S5**（功能合同收口）。测试台 `UAT-SUITE-LUCY-CONFIG-ROLE` 判定 **PASS WITH GAP**，候选已合入本地 `lucy-v0.40`（`e4d726af`＋类型修复 `e30db14f`，未推送）。≠ 0.40 核心完成；≠ 可上线。

## 依据

| AC | 用例 | 结果 |
|---|---|---|
| AC1／AC2 | LCR-R0、LCR-01 | PASS |
| AC3 | LCR-02 | PASS |
| AC4 | LCR-03 | PASS |
| AC5 | LCR-04 | PASS |
| AC6 | LCR-05 | PASS |
| AC7 | LCR-06 | PASS |
| AC8 | LCR-07／07A／07B／07C，含概念写恢复围栏 | PASS |
| AC9 | LCR-09 前台 Chrome 两来源 E1–E10 | PASS |
| AC10 | LCR-10 | PASS WITH GAP（G1） |
| AC11 | LCR-11：基线由委托人 xingchen 具名接受，候选同键比较 PASS | PASS |

## 缺口与决策

- **G1**：LCR-10 恢复 Schema 后的启用表回填只能空集成立。WebUI 无扫描入口，隔离 Schema 无已扫描表。委托人 2026-12-07 选择接受 PASS WITH GAP 后收口。
- **合入**：委托人 2026-12-07 确认本地合入、不推送，并要求对合并后 SHA 做定向回归与轻量 Docker 冒烟后再升 S5。合并后发现候选自 `d0f06065` 起的 4 处类型错误，以只改类型的 `e30db14f` 修复，转译产物不变，类型检查、9 文件 127 项回归与全新卷冒烟通过。
- **AC11 基线范围**：已接受基线绑定 REQ-0161 隔离环境档 `lucy-lcr-161-perf-capB`，只保存于跑次证据目录，未改写 P1-78 公共 `baselines/LATEST.json`。

## 未纳入本条

- REQ-0172 宽 Role 套件：本次只补 WRC-01（Gate A）统一候选 PASS，WRC-02–07 未复跑，套件整体判定未改写。
- split＋WAL 拓扑下概念写恒不可用（F1）与参考模板默认筛选隐藏（F2）只登记为发现，未开修复项。
