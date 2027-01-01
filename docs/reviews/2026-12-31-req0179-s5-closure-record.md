# REQ-0179 S5 功能合同收口记录 · 2026-12-31

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0179` |
| 目标版本 | `v0.46.0` |
| 收口层级 | 功能合同（**≠ 可上线**） |
| 关联 Spec / Plan | [Spec v0.4](../specs/lucy-20261203-mcp-initialize-current-identity-spec.md) · [Plan v0.4](../plans/lucy-20261203-mcp-initialize-current-identity-plan.md) |
| 前置终审 | [2026-12-25 S2 独立终审](2026-12-25-req0179-s2-independent-review.md) |
| 实现提交 | `3c036548f`（`feat(mcp): implement REQ-0179 initialize Current Identity injection (S4)`）；最新分支 HEAD 复验 `e02d01441` |
| UAT 跑次 | [2026-12-31 隔离 Docker lean 跑次](../qa/uat/suites/mcp-initialize-current-identity/runs/2026-12-31-req0179-lean-uat.md)（**PASS**） |

## 收口核对

1. **授权链路完整**：2026-12-25 完成 S2 终稿确权；2026-12-31 获委托人明示 S3 开发授权（与 REQ-0376 同期放行，推进至 S5 收口）。
2. **代码与文档对齐**：新增纯模块 `webui/server/proxy/current-identity.ts`，接入 `acl.ts` 已提交快照读与 `mcp-proxy.ts` 三条指引路径（interactive 完整、interactive 基础降级、integration 静态），注入顺序置于 `filterInstructionToolReferences` 之后，并回写 `webui/docs/07-mcp-auth-proxy-spec.md` §4.4。
3. **验证完整**：
   - `req0179-initialize-current-identity.test.ts` **23/23 PASS**；`mcp-proxy-instructions-{injection,degrade,sync}.test.ts` **75/75 PASS**；TypeScript `typecheck` 通过。
   - 隔离 Docker Compose `lean`（单体 `e02d01441` + Split+WAL + `LUCY_ENABLE_INSTRUCTIONS_INJECTION=false`）覆盖 MII-R0、MII-01–15 及与 REQ-0376 的 2×2 联验矩阵，全部 **PASS**。
4. **验收面与边界**：`suite-faces.json` 登记 `faces: ["mcp"]`、`mip: exempt`，不涉及 WebUI 可见面；本记录仅代表 REQ-0179 功能合同收口（**S5**），不表示可上线，不影响 REQ-0376 独立状态。
