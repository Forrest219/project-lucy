# UAT-SUITE-CODENAME-STOP-BLEEDING — 帮助中心、MCP 指令与接入包去代号

REQ-0260 · v0.43.0 · [Spec](../../../../specs/lucy-20261212-codename-stop-bleeding-spec.md) · [Plan](../../../../plans/lucy-20261212-codename-stop-bleeding-plan.md) · **PASS**（S5，[Build 2](runs/2026-12-16-req0260-docker-uat-build2/report.md) · [首轮底账](runs/2026-12-16-req0260-docker-uat/report.md)）

## 执行顺序

1. 获开发与验证授权后按[夹具](fixtures.md)冻结候选、配置和真值，记录实际变更及专项触发判断。
2. Day-0 先做[用例](cases.md) C04 的合法查数、握手及可见描述核对，再做 B02 的匿名与登录访问，含配置缺失和损坏。目标 5–10 分钟，保留证据供后续复用。
3. 补齐 A–D 其余断言。功能目标合计 30 分钟以内，含首轮。超时记录分段瓶颈，继续完成断言。预算为估算，不能据此判定通过。
4. `mip exempt`。冻名与文案不改执行算法，随 A–D 核对工具和接入兼容性。仍记录真实入口耗时。范围扩大按 Plan 重新分级，高风险补专项。

## 判定

按[测试台约定](../../CONVENTIONS.md)和[跑次要求](runs/README.md)记录。已证实违约记 FAIL，缺必要环境或证据记 BLOCKED。八项及适用专项全部通过且完成清理才能报 PASS。历史 S5、其他需求豁免、首轮冒烟均不能代替本候选结果。
