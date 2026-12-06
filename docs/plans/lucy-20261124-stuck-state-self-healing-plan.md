# 假活状态自愈与探针一致性 Plan

| 元数据 | 内容 |
|---|---|
| 状态 | S5.func｜v0.3。**功能合同已收口**（2026-11-29，[收口记录](../reviews/2026-11-29-p181-s5-closure-record.md)）；测试台现值 **BLOCKED**（2026-12-02 改判取证缺口，原判定 PASS 保留为历史记录；补证复测见 [处置单 §5](../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md)）；不入核心分母；≠ 可上线 |
| 主 Spec | [`docs/specs/lucy-20261124-stuck-state-self-healing-spec.md`](../specs/lucy-20261124-stuck-state-self-healing-spec.md) |
| 总账 | **P1-81**／REQ-030-102；**不入核心分母** |
| 授权边界 | 终稿已确权、开发授权已获得（委托人 2026-11-24）。OQ-1–4 已按 Spec 裁定实现。范围限于进程内看门狗、`readyz`／`/api/health`、健康检查脚本与 demo compose；客户编排不在内。正式 UAT 跑次未执行 |
| 验收 | Spec SC-01–SC-07；测试台 `UAT-SUITE-SELF-HEAL` R0／01–04 |

## 目标

假活状态下不依赖人工重启即可恢复：同实例限时恢复，或探针如实转红并由监管器替换；合法路径不被误杀。

## 开工前置

- 已入总账；Spec／本 Plan／测试台已挂。
- 委托人裁定 Spec OQ-1（机制）、OQ-2（W／T_A／T_B）、OQ-3（compose `restart` 是否在范围）、OQ-4（排空还是强退）。
- 终稿确权与开发授权：未取得。
- 改前对照：P1-75 `f5e4b14d` 压力跑次停压后观察段。

## 步骤

| 步骤 | 内容 | 验证 | 授权 |
|---|---|---|---|
| 0 | 测试台改前基线：R0 构造假活，跑 01／02／03 | FAIL 或实测值入 `runs/`；R0 失败则 BLOCKED | 需授权跑次，不构成开发授权 |
| 1 | 委托人裁定 OQ-1–OQ-4，Spec 升 v0.2 | 阈值与机制写入 Spec | 文档 |
| 2 | 终稿确权与开发授权 | 总账、Spec 头部同句 | 委托人 |
| 3 | 按所选机制实现（待授权后细化） | 单元守卫加 UAT | 开发授权后 |
| 4 | 同一最终镜像跑 R0／01–04，至少 3 次独立假活 | INDEX | 开发授权后 |

## 浏览器验证

不适用：不改变用户可见 WebUI 表面。测试台中管理页展示读的恢复判定仍按仓库约定用真实前台浏览器取证，并与 API 耗时分列；纯 MCP 路径不要求浏览器。

## 验收

Spec SC 加测试台 `runs/`；不以重启后恢复或手工重启关单；自愈事件必须有证据。

## 完成定义

文档同句；UAT 必做 PASS；**≠ 可上线**。

## 风险

| 风险 | 处理 |
|---|---|
| 自愈误杀仍在服务的实例 | UAT-HEAL-04 必做；假活判定要求业务探针 100% 失败 |
| 压力下重启抖动 | UAT-HEAL-06 记录；OQ-2 补最小重启间隔 |
| 假活难以稳定复现 | R0 不过则 BLOCKED，不得降级为 PASS；可在 N 与 C 两种触发间切换 |
| 自愈掩盖根因 | 事件留痕；不改写 P1-75 压力跑次的 FAIL 判定 |

## 实施注记（r2，2026-11-24）

MCP/KTX 探针可独立触发（先原位重启 KTX，T_A 后退出 75）；`readyz` 转 503；compose 不加 `on-failure:N`（Docker 计数不复位）。Docker 故障注入证据 `inbox/p181-p182-docker-verify/p181-single-path-ktx-heal.json`。UAT 仍 NOT RUN。
