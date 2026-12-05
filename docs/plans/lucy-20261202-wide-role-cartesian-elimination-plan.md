# 宽角色行策略序列化去笛卡尔积与治理全链路乘法放大消除 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 宽角色行策略序列化去笛卡尔积与治理全链路乘法放大消除 Plan |
| 文档类型 | Plan |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 基于材料 | 配对 [Spec](../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md) v1.0；二次复审基线 `8e04624b`；[REQ-0157](../specs/lucy-20261202-role-row-policy-webui-save-roundtrip-spec.md)；[REQ-0171 Plan](lucy-20261202-control-data-plane-decoupling-plan.md)；[规模基线](../qa/uat/scale-baseline.md) |
| 适用范围 | `lucy-v0.40` 分支宽角色行策略单写序列化、预览与发布锁校验线性化、模板批量与治理读面去笛卡尔积实施计划。 |
| 输出位置 | docs/plans/lucy-20261202-wide-role-cartesian-elimination-plan.md |
| 稳定 ID | REQ-0172 |
| 状态 | S4｜实现已落地，待验收（v1.0）。后端／脚本静态代码与独立 CR（[CR-T4a](../reviews/2026-12-05-s4-b1-t4a-static-cr.md)、[CR-T4b](../reviews/2026-12-05-s4-b1-t4b-static-cr.md)）已 PASS；WebUI／Docker／统一验证后置；≠ UAT PASS；≠ 功能合同收口；≠ 可上线。 |
| 授权边界 | 按[总实施计划](lucy-20261203-v040-architecture-integration-plan.md)在 `lucy-v0.40` 实施和验收，KSXC CLI 分任务开发，Codex 审查与监督。 |
| 验收 | 对照 Spec SC-01 至 SC-08 与 [UAT-SUITE-WIDE-ROLE-CARTESIAN](../qa/uat/suites/wide-role-cartesian-elimination/suite.md) 分三波验收 |

## 目标

分三个可独立验证的波次，在 `lucy-v0.40` 分支彻底消除宽角色行策略序列化笛卡尔积（`CR-01`）及全链路排查确认的其余 5 处乘法级放大（`CR-02` 至 `CR-06`），并用计数断言、等价快照和 `target-3m` 隔离 Docker 实跑守住复杂度与权限语义不退化。

## 开工前置

- **开发授权**：配对 [Spec](../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md) v1.0 已定稿。获得委托人明示开发授权（S2 → S3）后，方可修改 `webui/src/**` 与 `webui/server/**`。
- **分支隔离**：所有开发与测试严格在 `lucy-v0.40` worktree 进行，严禁触碰已锁定的 `lucy-v0.35` 分支。
- **与 REQ-0171 协同**：核对 `lucy-v0.40` 上 REQ-0171 `T02`（`RolePolicyIndex`）的最新落点，使 Wave 3 的控制面能力索引视图直接对齐 `RolePolicyIndex`，避免重复造两套索引结构。
- **同镜像联合验收**：宽角色与模板负载跑在 REQ-0171 最终候选上。对比每组谓词数、角色／Agent 求值次数、表目录读取次数、发布锁持有时间、控制面 RSS 与同窗 MCP 的按时正确成交。浏览器页面耗时和后端 API 耗时分列。
- **规模夹具基线**：在开工前先在 `target-3m`（`2C/2Gi`）记录 `CR-02`（预览与确认保存）、`CR-04`（200 表模板批量）与 `CR-05`（行权限表清单／授权摘要）的改前耗时与调用次数基线，用于改后同环境对照。

## 实施顺序

三波按风险严重度从 P0 到 P2 递进，每波自带自动化计数／等价守卫与回归验收：

1. **Wave 1 — 根治上游谓词笛卡尔积与后端重复守卫（关闭 `CR-01`、`CTRL-01`；验收 SC-01、SC-02、SC-08）**
   - 修改 `webui/src/lib/rolePermissionDraft.ts` 的 `groupTableGrants` 与 `buildTableAllow`：移除 `group.names.flatMap(...)` 谓词复制，组内仅保留去重后的组级谓词集合且不注入伪 `sourceName`；保持单表差异化规则独立成组。
   - 清理 `webui/src/pages/admin/RoleDetail.tsx` 中 `5cee0617` 的临时出口去重补丁为防御性校验，确保上游直接产出干净载荷。
   - 在 `roles.ts` 的 `normalizeRoleForSave`／`resolveRoleForWrite` 与 `row-policy.ts` 的 `compileScopedRowGrant` 复用有类型的精确去重。先验证全部输入，再去重和字段绑定，由最终约束入口判限。成功写入目标角色时保存规范化内联内容，预览和写回诊断走 `data.rowPolicyDiagnostics`。保留模板引用、不同运算及不同类型。
   - 重构 `webui/server/proxy/acl.ts` 复用已规范化的选择器，按规范来源一次分桶。记录传输谓词、实际字段绑定与桶访问计数，以 32／33 条、模板合并、遗留重复、类型和数据写回对照守住 DNF 及授权语义。
   - 补齐 `rolePermissionDraft.test.ts`（200 表共享 1/5 条谓词、单表覆写、二次 round-trip 幂等）与 `AgentDetail.tsx`（`CTRL-01`）防退化测试。
2. **Wave 2 — 预览确认线性化与模板批量单次基座（关闭 `CR-02`、`CR-04`；验收 SC-03、SC-04、SC-05）**
   - **W2a 请求与窗口复用**。在 `webui/server/proxy/acl.ts` 扩展 `previewSubjectPermissionsForCandidate` 的 options，显式接收 `windowCatalog`／`roleCompileMemo` 并传给实际求值与角色编译。 `row-policy-preview.ts` 把求值移到逐表循环外，按有效角色组合共享角色授权部分，个人约束按 Agent 单独应用。缓存记录字段目录与每连接能力，严格复算使用同一轮当前证据。
   - **W2b 锁内三步复用**。在 `webui/server/admin/roles.ts` 的 PATCH 锁内读取权威基线后构建 `windowCatalog` 与 memo，并交给 `resolveRoleForWrite`、`verifyRowPolicyPreviewConfirmation`、`buildRoleGateInput` 和 RACS 编译依赖摘要。测试同一编译身份一次、基线与候选隔离、同角色不同个人约束不合并；计时从基线复核至首个持久化动作前。
   - **W2c 线格式、入口和生命周期**。在 `webui/server/admin/row-policy-confirmation.ts`、`row-policy-routes.ts`、`row-policy-setup-wizard.ts` 和四个角色写路由接入可选 `previewProof`，更新对应 WebUI 请求及响应类型。保留原 vocabulary，验四种 operation、源目标身份、向导原样转发、5 分钟、512 项和重启／淘汰。旧确认无字段走严格复算；RACS 已记录结果先按旧请求摘要重放，再处理新写凭据。
   - **W2d 权威证明及快确认**。基于已验证语义发布清单代次和按连接能力证据，分别绑定兼容载体、WAL 的当前权限版本。先完成对外部改盘、即时能力、未确认快照和同代迟到的负控，再启用快路径。快路径整段 P95 ≤ 100 ms、零逐表目录 I/O；严格复算单列并验证合法保存；证据证明已漂移或凭据失效时验证 409、零撤权意图与草稿保留。
   - 重构 `webui/server/admin/routes/row-policy.ts`：
     - `POST /api/admin/row-policy/templates/batch` 改为先调用一次 `readRowPolicyViewBase(projectRoot)` 并共享表目录缓存，再投影全部请求表；
     - `GET /api/admin/row-policy/templates` 跨模板共享每个规范来源的字段目录；冻结 200 表请求中的模板数量和共享率，并记录读模型构建、适用性判断与响应字节。
   - 补齐调用次数断言单测（断言 `compileRole === 1`、`readRowPolicyViewBase === 1`、每表目录读 `≤ 1`）与漂移并发测试。
3. **Wave 3 — 治理读面与访问关系图索引化及全量 UAT（关闭 `CR-03`、`CR-05`、`CR-06`；验收 SC-06、SC-07、SC-08 与整套 UAT）**
   - 重构 `webui/server/admin/row-policy-views.ts`（`listRowPolicyTables`）：角色成员、角色组合并集按实际组合复用。用 500 Agent 共用宽角色和不同个人约束验证计数、筛选及重复项折叠。
   - 权限键沿用包含连接、Schema、逻辑来源的规范身份；同一角色对同表的等价授权才可折叠，真实差异使用现有行策略并集运算。角色集缓存共享角色授权部分，每个 Agent 独立应用个人约束。测试覆盖多角色重叠、禁用角色或身份、同名跨 Schema、个人约束差异与显示数据兼容性。
   - 重构 `webui/server/admin/authorization-summary.ts`：预建 `capabilitiesBySourceKey` 索引消除 `.find()` 嵌套扫描，合并 `buildAuthorizationSummary` 中的 Role 双编译。
   - 重构 `webui/server/admin/access-map.ts`：`countOrphanGrants` 改用预建索引 `Map`，`foldAccessMapGraph` 改用 `nodeById` `Map`。
   - 跑通冻结金样本 100% 等价回归，并在 `target-3m`（`2C/2Gi`）隔离 Docker 栈执行 `UAT-SUITE-WIDE-ROLE-CARTESIAN`（含 1920×1080 前台 Chrome 验证与 API 耗时分列）。

## 验收

对照 [Spec](../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md) SC-01 至 SC-08 硬通过／失败门槛，以及 [UAT-SUITE-WIDE-ROLE-CARTESIAN](../qa/uat/suites/wide-role-cartesian-elimination/suite.md) 的 `WRC-R0` 与 `WRC-01`–`WRC-07`，在单测＋`target-3m` 隔离 Docker 栈逐项取证。

## 浏览器验证

- 路由：/admin/roles/:roleId、/admin/row-policies、/admin/agents/:userId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：未执行

## 完成定义

Wave 1 至 Wave 3 全部实现并通过独立代码审查，SC-01 至 SC-08 自动化与 `target-3m` 隔离 Docker 证据齐全（含前台 Chrome E1–E18 与 API 耗时分列），既有 ACL／行权限／授权摘要／访问关系图等价回归 100% 通过，`UAT-SUITE-WIDE-ROLE-CARTESIAN` 在测试台 INDEX 获判 PASS。

## 风险

- **单表覆写与共享组拆分边界失误**：若 `canonicalGroupKey` 漏掉模板参数或谓词规范化顺序，可能导致本应拆分的表被误合并。缓解：Wave 1 编写涵盖同组多表、单表覆写、空谓词、模板+内联混合与二次保存的往返等价矩阵测试。
- **预览指纹漏绑依赖代次导致陈旧确认绕过**：若 `verifyRowPolicyPreviewConfirmation` 省略重算但指纹未覆盖 `catalogRev`、`enabledTablesDigest`、`rowPolicyTemplateRev` 或关联角色版本，可能在并发变更下放行过期预览。缓解：指纹强制绑定全部依赖代次，并在 SC-04 设并发漂移负控用例（必须返回 `409 ROW_POLICY_PREVIEW_REQUIRED`）。
- **控制面读面口径偏差**：用冻结金样本验证 `catalog_bound`、多角色并集、个人约束、计数、排序与失败状态。只按 SC-06 折叠精确重复项。
