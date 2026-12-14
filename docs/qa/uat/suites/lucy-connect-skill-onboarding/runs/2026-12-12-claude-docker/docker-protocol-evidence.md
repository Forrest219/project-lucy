# REQ-0254：Docker 协议、权限与服务端刷新证据

| 元数据 | 实际值 |
|---|---|
| 日期 | 2026-12-12 |
| 证据层 | **D：真实 Docker Lucy**；独立 Node 驱动直连本轮 `/mcp` 与管理 API |
| 本文判定 | **14/14 个 D 层检查通过**；不等于套件 21 个逻辑用例通过 |
| 宿主证据 | 本文未启动 Claude Code／Codex，不证明宿主发现 Skill、原生配置生效或模型首问成交 |
| 项目 | `lucy-connect-req0254`；Compose：`deploy/compose/docker-compose.lucy-connect-uat.yml` |
| 镜像复用 | 本机 `project-lucy:metric-catalog-uat-6318230a`，本地 image ID 前缀 `37f86243e3b8` |
| 夹具档 | lean；A/B 独立 SQLite 数据、配置与 named volume；不共享其他会话可写状态 |
| 地址 | A：Web `127.0.0.1:55264`／MCP `127.0.0.1:57964/mcp`；B：Web `127.0.0.1:55265`／MCP `127.0.0.1:57965/mcp` |
| 初始化 | A/B 管理员引导、登录成功；语义重建 HTTP 200、`reindex.ok=true`；serving admission `OPEN`，上下游 generation 对齐 |
| 接入包 | `inbox/req0254-lucy-connect-0.1.0`；本轮前后比较全部 10 个文件，内容与相对路径未变；源码同样未变 |
| 实现入口 | `inbox/req0254-uat/driver/generate-fixtures.mjs`、`prepare-instances.mjs`、`docker-permission-evidence.mjs` |
| 过程摘要 | `inbox/req0254-uat/driver/docker-permission-summary.json`；正式归档以本文记录为准 |

所有原始 API/MCP 回应、会话头、管理员 Cookie 和个人凭据均留在本轮仓外私有目录，未随本文归档。私有根的 `README-REQ0254.md` 记录归属与复用入口，不记录秘密值。下文原始证据文件名均相对 `<REQ0254_PRIVATE_ROOT>/permission-evidence/`；前置初始化回应在私有 `prepared/`。

本文与私有 README 两个文本面，已用本轮18个合成个人／引导／管理员秘密值及其前缀、完整 SHA256 做本地比对，命中数为0；仅报告检测面与数量，不输出检测值。此检查不代替宿主日志或全套诊断面扫描。

## 1. 金样本与协议形状

独立 SQLite 校验得到 A：East=300、West=450、全量=750；B：East=900。A 的订单行分别为 East100、East200、West400、West50；B 只有 East900。哨兵表是合成夹具，合法读数为 987654。

本轮实际目录返回 `connectionId=lc_connect`、`schema=main`、`sourceName=orders`、`table=orders`。正式参数如下：

```json
{
  "catalog": {"connectionId":"lc_connect"},
  "read_source": {"connectionId":"lc_connect","sourceName":"orders"},
  "query": {"connectionId":"lc_connect","measures":["orders.total_amount"]}
}
```

全量身份读取的来源定义包含 `grain=[order_id]`、`columns=[order_id:number,region:string,amount:number]`，度量为 `total_amount=sum(amount)`、`row_count=count(distinct order_id)`。预备双度量查询实际回传二维数组：A East `[[2,300]]`、B East `[[1,900]]`，列顺序对应 `row_count,total_amount`。

**已有约束仍成立**：East 行权限身份调用 `lucy_read_source` 返回 HTTP 200／`isError=true`／`row_policy_requires_wrapped_tool`。A/B 均如此；全量身份同一来源读取成功。该拒绝未被改成通过，未放宽 East 权限，也未计作“East 完整发现到查询链通过”。

## 2. 逐项实测

以下每行证据层均为 **D**。`驱动墙钟` 是独立 Node 检查起止，可能包含该身份首次 initialize、工具发现或多个 HTTP 请求；`MCP 请求` 是对应单次 HTTP 请求起止到完整响应读取。二者均不是 Claude Code／Codex 宿主墙钟、模型耗时、页面耗时或服务端纯执行耗时。审计行号按各自 A/B 数据库区分。

| 检查 | 层 | 身份 | 来源／对象 | 实际结果与分类 | 驱动墙钟 ms | 对应 MCP 请求 ms | 精确审计 |
|---|---|---|---|---|---:|---:|---|
| A East 真值 | D | `lcs_a_east` | `lc_connect.orders` | 300；SUCCESS | 827 | 725 | A `access_log.id=29`，ok/succeeded |
| A West 真值 | D | `lcs_a_west` | `lc_connect.orders` | 450；SUCCESS | 653 | 588 | A id=32，ok/succeeded |
| A 全量真值 | D | `lcs_a_full` | `lc_connect.orders` | 750；SUCCESS | 937 | 759 | A id=35，ok/succeeded |
| B East 真值 | D | `lcs_b_east` | `lc_connect.orders` | 900；SUCCESS | 911 | 695 | B id=12，ok/succeeded |
| East 附加 West 条件 | D | `lcs_a_east` | `lc_connect.orders` | `rows=[]`；EMPTY_ROWS | 961 | 958 | A id=36，ok/succeeded |
| East 访问哨兵来源 | D | `lcs_a_east` | `lc_connect.private_sentinel` | TOOL_REJECTED；`table_forbidden:private_sentinel` | 259 | 258 | A id=37，denied/not_executed |
| 哨兵合法对照 | D | `lcs_a_sentinel` | `lc_connect.private_sentinel` | 987654；SUCCESS | 2755 | 2647 | A id=40，ok/succeeded |
| 无查询工具与直接调用 | D | `lcs_a_no_query` | `lc_connect.orders` | tools/list 不含 `lucy_query`；直接调用 TOOL_REJECTED／`tool_forbidden` | 1807 | 472（直接调用） | A id=44，denied/not_executed |
| 无数据范围 | D | `lcs_a_none` | 目录／`lc_connect.orders` | 目录 0 个来源；查询 TOOL_REJECTED | 804 | 337（查询） | A id=48，denied/not_executed |
| East 访问私有 SOP | D | `lcs_a_east` | `lucy-skill://lcs/lcs-private-sop` | TOOL_REJECTED | 174 | 166 | A id=49，denied/not_executed |
| 私有 SOP 合法对照 | D | `lcs_a_sentinel` | 同上 | SUCCESS | 243 | 231 | A id=50，ok/succeeded |
| 存续会话撤销与替代身份 | D | `lcs_a_revoked` → `lcs_a_east` | `lc_connect.orders` | 撤销前300；正式撤销200；原 session 再查401；替代 East 仍300 | 1476 | 673 → 3 → 607 | 撤销前 A id=74、替代 A id=78；401 未精确对账 |
| 业务 Skill v1→v2 | D | `lcs_a_east` | `lucy-skill://lcs/lcs-refresh-sop` | 发布状态保存成功；同一 MCP session 实际读到 v1 后再读到 v2 | 417 | 92 → 112 | A id=54、55，ok/succeeded |
| 业务 Wiki v1→v2 | D | `lcs_a_east` | `lcs-refresh.md` | 正式保存成功；同一 MCP session 实际读到 v1 后再读到 v2 | 836 | 129 → 77 | A id=56、57，ok/succeeded |

权限拒绝使用真实服务端角色与个人 Token，未给消费者管理员权限。撤销仅针对专属 `lcs_a_revoked` 的 `lcs-a-revoked` Token；`lcs_a_east`、`lcs_a_west`、`lcs_a_full`、`lcs_b_east` 均未更改。East 与 West 条件取交集成功返回空行，未把合法空结果叙述为权限错误。

## 3. 管理 API 与刷新分段计时

| 行为 | 层 | 正式入口 | 实际 HTTP | API 请求 ms | 消费者观察 |
|---|---|---|---|---:|---|
| 专属 Token 撤销 | D | `DELETE /api/admin/agents/lcs_a_revoked/tokens/lcs-a-revoked`，JSON `{}` | 200 | 77 | 原 session 下一次请求401；替代 East300 |
| Skill v1 | D | `POST /api/skills`，`status=published`、ACL 仅已有 `lcs_a_east` | 201 | 101 | 同一 East session 读到 v1 标记 |
| Skill v2 | D | `PUT /api/skills/lcs/lcs-refresh-sop`，携带 v1 的 `expected_version` | 200 | 102 | 读到 v2，未再读到 v1 标记 |
| Wiki v1 | D | `PUT /api/wiki/lcs-refresh.md`，`dryRun=false`、ACL 仅已有 `lcs_a_east` | 200 | 301 | 同一 East session 读到 v1 标记 |
| Wiki 基线读取 | D | `GET /api/wiki/lcs-refresh.md` | 200 | 58 | 获得并在后续保存中使用并发版本值 |
| Wiki v2 | D | 同一 PUT 入口，携带 `expected_version` | 200 | 246 | 读到 v2，未再读到 v1 标记 |

Skill/Wiki 都使用专属 `lcs` 资产，引用既有 `lc_connect.orders`，未扩大身份数据范围。Skill 的 `published` 是正式保存 API 回应中的状态。Wiki 本轮证据是审计保存入口成功及消费者立即读取新内容；**没有假定或声称执行了另一个独立 Wiki 发布 API**。独立接入包全文件前后未变，因此刷新不依赖更新本地接入包。

## 4. 审计关联的实证与缺口

仅只读本轮 A/B 的 `/data/lucy/.ktx-ui/audit.sqlite`。以保存的响应头 `x-lucy-attempt-id`、`x-lucy-event-id`、`x-lucy-operation-id`，分别对 `access_log.attempt_id`、`ingress_event_id`、`operation_id` 精确查询；不读取 Token 原文／前缀／hash、SQL、参数正文或业务内容。私有导出：`audit-metadata.json`。

- 选择 18 个成功／拒绝／恢复／刷新请求，**17 个各命中唯一审计行**；身份、工具与成功／拒绝分类一致。
- 精确关联的 `lucy_query` 共11条：8成功、3拒绝；3条拒绝均 `execution_status=not_executed`。成功查询的审计来源为 `orders` 或 `private_sentinel`；拒绝行的 `tables` 为 null，不把请求目标误写成已执行来源。
- `lucy_skill_read` 共4条：3成功、1拒绝；拒绝为 `not_executed`。`wiki_read` 共2条，均成功。上下文读取的 `tables` 为 null，本文对象名来自实际请求和对应回应，不将其冒充表级审计来源。
- 撤销后401有真实协议回应及三种关联响应头，但按这些值未命中 `access_log` 或 `auth_failure_log`；**认证拒绝的精确审计关联未完成**。未以时间邻近或总计数冒充逐请求对账。
- 本文 query 回应存在 `_meta.lucy` 的来源、口径与结果回执；未在这些独立查询中发现名为 `correlationKey` 的字段，实际关联使用上述响应头。宿主流程若另有 `correlationKey`，须由宿主证据自行对账。

因此，本文可支持 UAT-LCS-10／14 等 D 子臂及 UAT-LCS-17 的**部分审计证据**；不将 UAT-LCS-17 整项标为 PASS，也不代替真实宿主工具事件、最终答案、宿主阶段耗时与泄密扫描。

## 5. 首轮故障与修正历史

| 顺序 | 实际现象 | 分类／修正 | 证据与保留边界 |
|---|---|---|---|
| 1 | 预备链 East `lucy_read_source` HTTP200／`isError=true` | 服务端既有行权限策略拒绝 `row_policy_requires_wrapped_tool`；保留该限制，用全量身份做合法来源读取对照，East 继续正式查询 | 私有 `prepared/a-mcp-read-source.json`、`b-mcp-read-source.json` 与 `*-mcp-full-read-source.json` |
| 2 | 预备驱动将二维数组行当对象取字段，触发 `NaN !== 300` 断言 | 驱动解析错误；实际服务端已返回 `[[2,300]]`；按请求度量顺序解析数组后，A/B 真值通过 | 当轮工具输出与修正后的驱动；原回应保留为预备 query 证据；不计为产品查询失败 |
| 3 | 首次专属 Token DELETE 返回 HTTP400／`FST_ERR_CTP_EMPTY_JSON_BODY` | 驱动设置 JSON Content-Type 却未带请求体；补 `{}` 后重跑该独立检查，撤销200、原 session401、替代身份300 | 首次失败曾记录于工具输出及过程摘要；重跑覆盖了同名私有响应文件，**首次400原始完整 HTTP 回应未单独留档**。现存同名文件是成功重跑，不用于冒充首次回应 |

可核实的 HTTP400 只有上述 **1 次**；不存在第二次已核实 schema400。本轮保留三类现象各自含义，没有把驱动错误、已有策略拒绝和服务端成功重跑合并成一次无故障成功。14/14 指修正驱动后的 D 检查结果，不删除首轮失败历史。

## 6. 结论边界与复用归属

本轮 D 层证明：合成真值、数据／对象／工具权限、专属 Token 撤销后的存续会话拒绝、合法替代身份成交，以及服务端业务资产更新后同一消费者协议会话读取新版本。未证明模型是否发现／遵循 Skill、未完成宿主级故障恢复全矩阵，也未完成认证拒绝审计的精确关联。

本子任务未启动／停止／清理容器。专属卷为 `lucy-connect-req0254-a-data`、`lucy-connect-req0254-b-data`；未操作其他项目和卷，未删除或撤销 `lcs_a_east`。环境收尾、已暴露测试凭据的处理与最终生命周期登记由本轮主执行者继续完成。
