# `lucy_query` 排序维度别名支持与 MCP 错误信封一致性 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.1-draft |
| 日期 | 2026-12-18 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · ADJ-004 |
| 稳定 ID | REQ-0284 |
| 目标版本 | v0.44.0（2026-12-18 委托人批准立项挂入 v0.44.0，推进至 S1） |
| 本次优化计划版本 | v0.44.0 |
| 优先级 | P1（`v0.44.0` 同列车非核心；不入既有核心分母） |
| 状态 | S1｜配对 Spec 草案；终稿未确权，未获运行代码开发授权，未执行 UAT |
| 授权边界 | 本次仅获 Spec／Plan 文档起草授权（推进至 S1）；禁止在取得终稿确权（S2）与开发授权（S3）前修改运行时代码或执行 UAT |
| 验收 | [Spec](../specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) SC-01–SC-08；全部未执行 |

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0284-orderby-alias-error-envelope`、PR 回 `main`）落地 `REQ-0284`：在 MCP 代理层支持 `orderBy` 引用 `dimensions[].name` 别名、补全 Tool Schema 说明，并将本地护栏拒绝与上游透传错误统一为结构化 JSON 错误信封。

## 开工前置

1. 须先完成 Spec 终稿确权（`S2`）并由委托人另发运行代码开发授权（`S3`）。
2. 从最新 `origin/main` 拉取基线并记录完整 SHA，优先等待同列车 `REQ-030-113`（单来源参数规范化）与 `REQ-0252` Step A（统一注册表与错误信封中性化）就位，避免重复改造。
3. 核对 `webui/server/proxy/query-guardrails.ts` 与 `webui/server/proxy/mcp-proxy.ts` 现有错误封装与单测，明确向后兼容边界。

## 与 v0.44.0 同列车热点文件编排

- **共享热点文件**：`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/query-guardrails.ts`（与同列车 `REQ-030-113`、`REQ-0252`、`REQ-0212` 重叠）。
- **建议合入波次**：排在 `REQ-030-113`（单来源参数规范化）与 `REQ-0252` Step A（统一注册表与错误信封 `originLayer` 中性化）之后合入，直接复用两者的规范化管道与错误信封构造器，避免冲突与重复代码。

## 实施任务拆分（待 S2 确权与 S3 开发授权后执行）

1. **Task 1：`orderBy` 维度别名解析与冲突检测**
   - 位置：`webui/server/proxy/query-guardrails.ts`、`webui/server/proxy/mcp-proxy.ts`。
   - 内容：在 `unqualifiedFields` 扫描前识别当前查询已声明的 `dimensions[].name` 别名并确定性还原为规范 `field`；检测维度/度量同名冲突并返回 `ambiguous_order_by_alias`；保证 `lucy_query` 与 `lucy_explain_query` 共用同一解析函数，还原后完整走原 ACL/行权限/字段暴露校验。
2. **Task 2：Tool Schema 描述补全**
   - 位置：工具注册表定义（`REQ-0252` 落地后的单一注册表或 `mcp-proxy.ts` 工具定义）。
   - 内容：更新 `lucy_query` 与 `lucy_explain_query` 的 `description` 及 `orderBy` 参数说明，明确支持维度/度量别名及无度量明细前置条件。
3. **Task 3：统一 MCP 错误信封与上游纯文本错误归一化**
   - 位置：`webui/server/proxy/mcp-proxy.ts` 错误响应封装路径。
   - 内容：收敛所有 `isError: true` 返回路径（含上游透传纯文本错误），统一输出含 `reason`、`message`、`repair`、`retryable`、`failureDimension`、`trace_id`、`originLayer` 的脱敏 JSON 信封，并与 `REQ-0212` 明细拒绝回执共用同一信封 schema。
4. **Task 4：单测与隔离 Docker UAT 套件**
   - 新增 `UAT-SUITE-ORDERBY-ALIAS-ERROR-ENVELOPE`，覆盖 SC-01–SC-08 及与 `REQ-030-113`、`REQ-0212` 的组合回归。

## 验收

- 必过单元测试：覆盖中英文维度别名排序、维度/度量混合排序、别名冲突拦截、无权字段零放宽、上游纯文本错误归一化与 `tools/list` Schema 描述断言。
- 必过隔离 Docker UAT（`UAT-SUITE-ORDERBY-ALIAS-ERROR-ENVELOPE`）：SC-01–SC-08 全量通过，含与 `REQ-030-113` 联动的单来源裸字段+别名排序回归。

## 完成定义

- 所有改动通过单任务短分支 `feat/req0284-orderby-alias-error-envelope` PR 合入 `main`，不改 `VERSION`，不建 `lucy-v0.44` 分支。
- 必检全绿：`npm run lint:spec-suite`、`npm run lint:version`、`spec-and-webui`、`docker-smoke`、`k8s-static`、`k8s-upgrade-gate`、`ci-required`。
- 配对 UAT 套件实跑 PASS 并落盘收口记录后，方可申请升级至 `S5`。

## 风险

- **别名还原与 ACL 顺序错位**：若别名还原发生在 ACL 之后，可能绕过字段暴露检查或导致合法维度被误判。应对：强制在进入 ACL/字段暴露/护栏前完成确定性还原，并在单测中覆盖 SC-05 越权场景。
- **既有客户端依赖纯文本子串**：部分旧脚本可能用正则匹配 `MCP tool failed:` 文本。应对：结构化 JSON 序列化写入 `content[0].text` 且保留清晰 `message` 字段，并在 `REQ-0205` 双 Profile 回归中核对兼容性。
- **与 `REQ-030-113` 规范化顺序冲突**：若维度本身为单来源裸字段且带别名，须先完成 `REQ-030-113` 单来源限定再映射到 `orderBy`。应对：在联合单测 SC-03 中锁死执行顺序。
