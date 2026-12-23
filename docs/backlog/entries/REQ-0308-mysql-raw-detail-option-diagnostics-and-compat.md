# REQ-0308：REQ-0299 MySQL 原生明细直查受控选项诊断枚举、安全兼容与隔离夹具收口

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0308` |
| 类型 | `事故修复` |
| 优先级 | `P0`（`v0.44.1` 随 `REQ-0299` S5/UAT 收口前置阻塞项；不入既有核心分母） |
| 阶段 | `S5`（PR #203 已合入 `main`，2026-12-23 完成隔离 Docker `lean` MySQL 8.4 纯 MCP UAT PASS 与功能合同收口；以 Spec 头部「阶段」格为唯一事实源） |
| 目标环境 | Lucy MCP Proxy（目标列车 `v0.44.1`） |
| Spec | [REQ-0299 MySQL 原生明细直查受控选项诊断枚举、安全兼容与隔离夹具收口 Spec](../../specs/lucy-20261223-req0308-mysql-raw-detail-option-diagnostics-and-compat-spec.md)（`v1.0`） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。未完成 S2 独立终审与 S3 开发授权前，禁止修改运行代码 |

## 来源与背景

- 提出日期 / 来源：2026-12-23，源自 `0.44.0` 现网能力修复验证（`FP-17 / REQ-0299`，用例 `FP17-03 / 05`）。
- 现象或痛点：
  1. 现网 `fin_mysql` / `rds-test` 触发 `raw_detail_execution_unavailable`（`detailExecution` 仅报泛化的 `stage=config, cause=unsupported_option` 或 `stage=route, cause=route_mismatch`），无法直接定位具体不兼容的连接配置项。
  2. 原生明细直查与回退物理行折叠披露（`detailRowCollapse` + `_row_count`）缺乏独立可重复的隔离夹具/单测覆盖收口。

## 期望方向（非实现承诺）

- 严守安全红线：**严禁为命中直查而放宽弱 TLS（`rejectUnauthorized: false`）、明文内联密码或路径穿越等安全门禁**；仅对安全可控的标准连接选项（如合法 IANA/常见时区或明确安全的驱动选项）做受控兼容。
- 在管理员侧 `detailExecution` trace 诊断中补充**受控选项键名枚举**（如 `unsupportedOptionKey`），仅落盘于管理员 trace / 审计，**严禁向普通问数端 MCP 回执泄露 `ktx.yaml` 连接拓扑、凭据引用方式或宿主机路径**。
- 补齐覆盖“含未引用表达式列的原生直查放行并保留重复行（`FP17-03`）”与“回退 `GROUP BY` 出现 `_lucy_detail_count > 1` 返回 `detailRowCollapse` + `_row_count`（`FP17-05`）”的确定性回归测试与隔离夹具。

## 非目标与边界

- 不放宽 Fail-Closed 合同（不可直查时仍须拒绝，不得静默降级为分组折叠）。
- 不修改 KTX 上游源码。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本：[v0.44.1 补丁范围](../../releases/v0.44.1-scope.md)
- 关联既有需求：[REQ-0299](REQ-0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure.md)
