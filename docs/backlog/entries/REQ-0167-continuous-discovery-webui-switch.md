# REQ-0167 持续感知 WebUI 开关（连接卡）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0167` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 阶段 | `S5`（以 Spec 头部「阶段」格为准；2026-12-07 [收口记录](../../reviews/2026-12-07-req0167-s5-closure-record.md)） |
| 目标版本 | `v0.40.0`（2026-12-06 与池行同步，见 [0.35 遗留处置单](../../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md)） |
| 授权边界 | 委托人于 2026-12-02 确认终稿并授予开发授权，范围以 Spec 为准 |

## 来源与背景

- 提出日期／来源：2026-12-02；连接概览无持续感知开关，只能 owner 调 `PUT …/discovery`；委托人要求前台有开关并选定**方案 A**（连接卡头部：开关＋间隔）。
- 背景：Spec 190 §7.9 仅最小只读展示；**P6**「感知开关与间隔纳入交付级配置」显式留给后续 Spec。现场已用 API 为 `mysql-aliyun` 开启感知，但产品面仍缺可发现入口。
- 云端走查发现感知间隔在多 Schema 行重复，文案与操作列重叠，库内表数与清单入口显示重复数字。库内表清单冷读性能由 [REQ-0166](REQ-0166-live-tables-cold-read-perf.md) 跟踪。

## 期望方向（非实现承诺）

- 合格连接（mysql／postgres 家族）在卡头**下方独立配置条**可开／关持续感知；**仅开启态**可改间隔（白名单与 §7.7 一致）。
- owner＝`me.role==="owner"`；open 模式与非 owner 禁用；`ops_evidence`／不支持协议隐藏或禁用。
- 卡内显示配置，Schema 行显示只读感知结果。感知文案在列内换行，行内操作可独立点击并支持键盘。写失败保持原配置并显示原因。
- 「库内表数」作为单一清单入口，计数缺失时仍可展开支持的清单。保留库内、已发现、已启用三类计数的来源。
- 不改探测语义、不写 Manifest／启用表；导航 IA 不增删。

## 非目标与边界

- 不按 Schema 分别开关（配置仍是连接级）。
- 不做差异管理／批量启用（仍属 L25-11）。
- 与 [REQ-0166](REQ-0166-live-tables-cold-read-perf.md) 共用入口与 `listReady`，页面与性能分别验收。
- 不新增一级／二级菜单或页内 Tab（无需 IA 独立确认；控件落在既有连接概览）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- [Spec](../../specs/lucy-20261202-continuous-discovery-webui-switch-spec.md) · [Plan](../../plans/lucy-20261202-continuous-discovery-webui-switch-plan.md) · [UAT](../../qa/uat/suites/continuous-discovery-webui-switch/suite.md)
- [Spec 190 §7.9 展示约定](../../../webui/docs/190-live-table-discovery-and-continuous-sync-spec.md#79-ui最小展示)及 P6
