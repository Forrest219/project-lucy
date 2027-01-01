# REQ-0375 v0.7 实现交叉评审与裁决

2027-01-01 · [Spec](../specs/lucy-20261231-ops-authoring-spec.md) · [Plan](../plans/lucy-20261231-ops-authoring-plan.md) · [B0 终审](2027-01-01-req0375-ops-authoring-v07-b0-review.md) · [UAT 证据](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-v07/report.md)

## 结论

集成人复核后，未发现仍需修改运行代码的阻断项。Claude Code 对撤权时已完成执行的留痕仍有异议，原意见与不同裁决均记录在下文。此结论限实现，功能验收按 UAT 的独立结果判定。

## 审阅基线与限制

改前 888d8a634。Claude Code 参与工作池和审计实现，Codex 负责集成、口径实现、复核和实测。独立会话使用 Claude Code 2.1.346、DeepSeek-Flash 别名，仅读本需求合同、差异及脱敏证据，未赋予工具权限。分轮审阅 8a37252aa 及后续整改 91ba1af1c、421958faa、c37425c90。没有让编码会话自签。代码定位以 c37425c90 为准。

## 发现列表

| 意见 | 复核、修复及依据 |
|---|---|
| P1 · 明确请求但口径未编译的指标会丢失，Manifest 空度量可跳过检查 | 采纳。独立保留 requested 集合，先判缺项和冲突，按四维最差结果汇总。[引擎 L96–220](../../webui/server/ops/authoring-engine.ts#L96) 与[定向回归](../../webui/server/ops/__tests__/authoring-verification.test.ts)。91ba1af1c 修复 |
| P1 · DECIMAL 的精度和证据等级边界 | 部分采纳。精度不可证明给 UNCONFIRMED，显式等级仅允许有来源的 A、B。C+ 不能通过。用户直接给出的独立定义无须自报等级，按 [Spec 独立依据](../specs/lucy-20261231-ops-authoring-spec.md#verification-v07) 保留。见[表达式解析](../../webui/server/ops/authoring-formula.ts)、引擎 L138、172 |
| P1 · 宿主错误传参、显式要求行数后误报缺项 | 实测采纳。421958faa 区分顶层成品与独立口径，c37425c90 修复请求明确包含 row_count 时错误排除它的逻辑。只提供行数无法证明其他业务指标，单列存储单位不会制造业务度量。新增回归先红后绿 |
| P1 · 分组撤回后顶层状态与 retry 不正确 | 初轮提出，补上下文后独立复审撤回。复核[事务组](../../webui/server/ops/authoring-prepare.ts#L2047)，对调目标序号后失败均只影响依赖组。整库故障的准备请求无成功行，原预览退回 v1 |
| P1 · 正常执行后失权是否应删除已写入的 ready 行 | Claude Code 两次复审均认为应删除，并曾把 policy、wal 两个跑次混作同一请求。集成人不同意。依据[执行与发送合同](../specs/lucy-20261231-ops-authoring-spec.md#audit-v07)，组内写入失败才整组回滚。执行已成功且依赖完整时要保留原代次。独立的最终授权检查可拒绝交付。撤权后的拒绝没有下发候选或可用计划，不能以成功执行推定交付。详见下文 |
| P2 · run_id 不含测试跑次及连接 | 不采纳向生产表加字段。[审计存储 L166–184](../../webui/server/ops/authoring-audit.ts#L166) 已拆解 request_id 与 target_index。连接与发送结果属于测试旁证，见跑次 requests.jsonl。看不到作者号的并发拒绝只做批次比对，不能指定某条执行对应哪一个客户端 |
| P2 · 队列刚好耗尽与审计尾部超时 | 采纳复查，无需改限额。在 2000 ms 完成等待允许转入执行，排队阶段不再增加等待。下一次派发检查剩余预算。内部函数只经[入口与总期限检查](../../webui/server/ops/authoring-prepare.ts#L2740)返回。独立审阅未发现超限继续派发或返回候选的确证 |

### 撤权时序复核

[请求文件](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-v07/requests.jsonl)筛选 run=policy、连接含 realrevoked。[执行表](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-v07/audit.jsonl)筛同跑次、动作 gov_config_prepare。连接 3 的 id 4 为切换前控制，作者号前缀 25685e2f。连接 0、1、2 的 id 4 各自收到 ops_grant_unmatched，零候选，拒绝回执未披露作者号。对应窗口内原代次 a2d5388cf9b9e34b 的三笔执行已完成，分别是 0812707、1b5eaf3、1992893。连接 3 的 id 5 在撤权期间仍被拒，恢复后 id 6 在新代次 b5beba9746109e57 完成，作者号 934c29dc。wal 为不同的拆分服务，单独的预检、拒绝与恢复由 5→5→5→6 计数验证。

代码在 [ops-tools L968](../../webui/server/ops/ops-tools.ts#L968) 绑定执行裁决，显式 authority 缺代次即不可用。[prepare L2202](../../webui/server/ops/authoring-prepare.ts#L2202) 捕获执行上下文，L2581 写入，L2590–2650 复查授权和读权。审计读取者需同时核对执行、发送两个状态。已撤权对象的执行留痕仅供审计，未追加公开读取入口。

## 未发现问题与补充验证

- 35 个 Ops 测试文件、518 项通过，TypeScript 通过。全量轮曾有 3 个断言失败与并发构建时的计时超限，修正后将测试并发限为 4，测试框架期限 20 秒。业务预算不变。[可控时钟](../../webui/server/ops/__tests__/authoring-budget.test.ts#L89) 核验 2000/2001、5000/5001、8000/8001 ms，以及原预览预算 3000 ms。
- 6 个作者适用面、37 组对拍及 11 条既有差异核对通过。8 项源摘要一致。未调整宿主安装要求、权限授予、提交门槛和确认协议。无 WebUI 变更。
- 已执行的失败、重试和无法签署的子场景以[功能跑次](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-v07/report.md)为准。面向版本的发布、升级与交付取证另行处理。
