# UAT-SUITE-MCP-CONTRACT-PROFILE-VALIDATION — MCP 冻结 R1 与现行契约双 Profile 校验

| 元数据 | 内容 |
|---|---|
| 需求 | REQ-0205 · [Spec](../../../../specs/lucy-20261212-mcp-contract-profile-validation-spec.md) · [Plan](../../../../plans/lucy-20261212-mcp-contract-profile-validation-plan.md) |
| 当前判定 | **PASS WITH FINDINGS** · v1.0（2026-12-19 [跑次报告](runs/2026-12-19-tier2-s5-docker-uat/report.md) · [S5 收口记录](../../../../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)；S5｜功能合同已收口，`mip exempt`；保留 Finding：lean 无外部 DB 隔离栈仅覆盖协议与鉴权契约，未连接真实外部业务库执行查数臂；≠ 可上线；≠ 发布取证） |
| 必做面 | MCP · API · strict · Docker lean |
| 性能 | `mip exempt` · 本套件验证双 Profile 契约校验器、反例检测与三消费者门禁一致性，不主张热路径性能 |

## 执行顺序

1. **R0 环境与基线冻结**：启动隔离 Docker lean 栈，冻结 `r1-frozen-v1` 与 `current-v*`（8～12 正交代表格）独立 gold 清单及 `codename-freeze-baseline.json`。
2. **双 Profile 精确集与前置阻断校验（SC-01～SC-05）**：验证 `r1-frozen-v1` 严格原六项精确匹配与前置不符报 BLOCKED/差异；验证 `current-v*` 独立 gold 不随待测 Registry 自改，注入 extra/缺项/重复/别名改名/action 覆盖均被三消费者（冒烟、`readiness`、`release-bundle`）判 FAIL。
3. **安全反例、身份门禁与证据绑定（SC-06～SC-10）**：验证 Spec09 安全负控与独立安全反例必 FAIL；验证同一组 PASS/FAIL/BLOCKED/missing 证据输入冒烟、`readiness`、`release-bundle` 与 `observability.ts` 结论完全一致（显式区分 MCP 握手 `serverInfo.name === "semantic-mcp-gateway"`／`originLayer === "mcp_gateway"` 与历史 R1 报告 `target === "lucy-mcp-proxy"`），且损坏/错配证据被拒绝。

## 用例清单

| 用例 ID | 关联 SC | 验证要点 |
|---|---|---|
| CPV-01 | SC-01 | `r1-frozen-v1` 严格原六项精确集可见且可用；替换 `freshness`、多加 `connection_list` 或任意额外项均 FAIL |
| CPV-02 | SC-02 | R1 前置不符（缺 active/绑定不可见/预算开/缺 grant）准确报 BLOCKED 或差异，修复夹具后重跑成交 |
| CPV-03 | SC-03 | `current-v*` 每格独立精确集可核对；未知 profile、旧摘要或缺指纹不得产 PASS |
| CPV-04 | SC-04 | 注入 extra/缺项/重复/别名改名/action 覆盖/schema 不兼容，冒烟、`readiness`、`release-bundle` 均 FAIL |
| CPV-05 | SC-05 | active/inactive/unknown、`REQ-0218`、预算开关、续查与 integration 组合按合同格精确验证 |
| CPV-06 | SC-06 | Spec09 安全负控与合法目标同时成立；`REQ-0200` 无工具权与合法缺参区别不被断言吞掉 |
| CPV-07 | SC-07 | 独立安全反例使禁止项出现在 list 或 call 放行时必 FAIL，假校验器被识别 |
| CPV-08 | SC-08 | 同组多态证据输入三消费者与 `observability.ts` 门禁结论完全一致（`serverInfo.name` 与历史 `target` 分轨），且与 `codename-freeze-baseline.json`（`listedTools` 清零＋总并集单调非增）一致 |
| CPV-09 | SC-09 | 工具面通过但查询失败或预算逃生不可达时整格不能 PASS；历史 `REQ-0192` 结果不被重写 |
| CPV-10 | SC-10 | 证据绑定 profile/case/manifest 摘要与候选配置身份；损坏、迟到或错配证据被拒绝 |

## 证据与总判定

按[测试台约定](../../CONVENTIONS.md)判定：保留双 Profile 校验输出、反例注入日志、三消费者一致性对照表与证据摘要指纹。逐项全过且清理完成才可登记 PASS。
