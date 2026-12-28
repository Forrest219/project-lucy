# Lucy 直连上游只读 API

> 本手册适用于 [REQ-0207 候选实现](https://github.com/Forrest219/project-lucy/pull/271)。[0.47 核心功能](../roadmap/README.md#req0207)仍在验收返工中，0.45 不提供此能力。下文示例在含候选代码和夹具的工作树执行。

适用于 [REQ-0207](../specs/lucy-20261227-api-source-mcp-spec.md) 的隔离接入与验证。运行状态见[测试台](../qa/uat/suites/api-source-mcp/suite.md)。Lucy 在问数时调用 HTTPS 接口。上游负责在查询、汇总和分页之前隔离授权范围。连接后无需建立同步表、调度任务或 Moz 流程。原话、业务输入按实例隐私设置留痕，治理、授权、限流和审计仍有持久状态。客户端和上游各自管理留存。

## 部署方核准目标

1. 确认数据所有者、接口版本、独立只读证据、筛选执行位置、服务身份和可用业务区域。试查与正式调用用同一凭据。上游必须有独立测试分区和可验证的实际执行分区证明。不能落实时保持关闭。仅提供全局汇总、任意写入或只回显请求参数的接口不适用。
2. 将目标策略、凭据和必要时的私有 CA 以只读文件挂入运行环境。仅服务账号可读。拆分治理和执行端读取相同文件、共享实例数据卷，使用相同绝对路径。设置 `LUCY_API_TARGETS_FILE` 指向目标 JSON，设置 `LUCY_API_SOURCES_ENABLED=1`。治理库默认在项目的 `.ktx-ui/api-sources.sqlite`，可用绝对路径 `LUCY_API_SOURCES_DB` 指定。不要把密钥、认证头、完整目标网址放入界面或 MCP。
3. 下面的命令只生成策略样例。它直接引用[合成日销售声明](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/webui/server/__tests__/fixtures/api-source-daily.json)，不会创建凭据、联网或修改实例。部署时换成经审批的主机、地址范围、只读声明与隔离依据。使用公共 CA 时可省略 `ca_file`。凭据文件只含单个可打印的凭据值。`auth` 选 `bearer` 或 `api_key`（X-API-Key）。

```sh
node --input-type=module <<'NODE'
import { readFileSync } from "node:fs";
const contract = JSON.parse(readFileSync("webui/server/__tests__/fixtures/api-source-daily.json","utf8"));
const target = {
  base_url: "https://sales.example.invalid",
  allowed_cidrs: ["192.0.2.10/32"],
  credential_file: "/run/secrets/sales-reader",
  credential_version: "1",
  principal: "sales-reader",
  auth: "bearer",
  policy_version: "1",
  operations: [{
    contract, scopes: ["华东","华西"], isolation_evidence: "QA synthetic-v1",
    read_only: true, pre_filter: true
  }]
};
console.log(JSON.stringify({[contract.target_id]:target}, null, 2));
NODE
```

每个声明的 `target_id` 必须与目标键相同，规范化后在对应策略里恰好匹配一次。字段、参数和顺序需一致。使用 HTTPS 域名和最窄的地址范围。目标、凭据或 CA 变更后重新核验受影响的全部操作，再发布和授权。演练可用[隔离 Compose 夹具](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/README.md)。

## 所有者发布并授权

1. 打开现有「连接」页面的 API 数据源入口，手工声明或导入本地 OpenAPI JSON／YAML，选择已核准的操作。保存草稿并离线校验。确认服务端策略参数、内部范围证明列、单位、时区及业务截止日映射。GET 和已独立核准的只读 POST 都可按声明调用。
2. 试查只看核验摘要。5 分钟内核对受影响主体、预览并确认发布。版本或授权影响变化时重新预览。若回执未到，按原操作号核对。保护阶段按界面明确提示继续原操作，使用原预览和幂等键。若已过期，先确认终态再重新试查。可用[管理 API](../../webui/docs/03-api-spec.md)核对回执。
3. 在已保存角色的工具权限内，选择操作、模式和可用区域，逐项选择输出列、筛选列、排序列、参数域并预览保存。A 允许按固定业务参数调用，B 只允许声明可映射的原生日粒度。B 不能承载日期区间以外的必填输入。需两种能力时分别授权。旧全表角色、仅工具名和复制角色都不自动取得直连权限。
4. 用该角色的业务 Agent 验证正控和越域拒绝。若 Agent 另有不兼容的约束，核对有效授权，不要通过删除约束来扩大访问。依次确认其他角色不可见、授权身份可发现、原数据库查询仍可用。

## 问数与恢复

保留原 MCP 地址和凭据，新建默认会话。先用 `data_catalog_list` 发现连接，再用 `data_schema_get` 传入 `connection_id` 和 `source` 获取定义。遇到 `next_scope_cursor` 时用同一操作的 `scope_cursor` 读取下一页。多范围要按模式选一个 `scope_id`，5 分钟内原会话使用，过期后重新读定义。调用示例见 [Spec §3.1](../specs/lucy-20261227-api-source-mcp-spec.md)。不得用月汇总代替日值，也不得把缺日当成零。答复中区分上游声明的截止时间与 Lucy 的独立核验状态。

上游异常时保留追踪号，核对拒绝、超时和结果交付状态。停用受影响操作不要求上游在线。必要时关闭功能开关并确认原数据库查询。禁止重放未决的业务请求来补审计。旧版本切换需先撤销授权并隔离直连，独立执行离线预检，核对实际项目目录及与镜像绑定的源码树。

```sh
node scripts/upgrade/check-api-source-downgrade.mjs --project /absolute/project --current /absolute/current-source --target /absolute/target-source
```

预检只读。退出码 2 表示阻止切换，保留当前版本并修复。退出码 0 后仍需核验权限、持久状态、数据库正反例和旧角色编辑。该命令不自动切换，也不能代替备份和实际升级验收。
