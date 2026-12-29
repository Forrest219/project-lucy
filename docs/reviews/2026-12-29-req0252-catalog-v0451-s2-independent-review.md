# REQ-0252 目录补修独立终审

| 项目 | 记录 |
|---|---|
| 日期与结论 | 2026-12-29 · READY · v1.0 · S2，待开发授权 |
| 评审对象 | [增量 Spec](../specs/lucy-20261229-catalog-filter-and-cursor-spec.md) · [Plan](../plans/lucy-20261229-catalog-filter-and-cursor-plan.md) · [UAT 套件](../qa/uat/suites/req0252-catalog-filter-and-cursor/suite.md) · [用例](../qa/uat/suites/req0252-catalog-filter-and-cursor/cases.md) · [夹具](../qa/uat/suites/req0252-catalog-filter-and-cursor/fixtures.md) |
| 范围 | [v0.45.1](../releases/v0.45.1-scope.md) 的声明、授权过滤和连续分页。沿用 REQ-0252，保留[原 S5](2026-12-19-tier2-mcp-suite-s5-closure-record.md)及原跑次。批读、默认内联新鲜度不在本次范围 |
| 方法 | 对照主干 21e5b9b0a。文档作者负责修订。Codex CLI 在两个无历史、只读会话分别审查 S1 提交 8c8215a2f 和修订后的五份文档。首轮 BLOCKED，复审逐项确认闭合，无新增阻断。复审后采纳 SC-09 建议并同步阶段、索引和回链 |
| 授权 | 委托人要求独立终审并推进 S2。仅冻结设计，未授权开发、执行 UAT、开线或发布 |

## 首轮反例与复审裁定

| 编号 | 会造成误判的反例 | 复核依据与裁定 |
|---|---|---|
| B1 · AUTH-02 | 同一身份的甲角色仅能发现和读取 A1，乙角色只能查询 B1。单角色对照抓不到合并工具与来源后错误展示 B1 的问题 | 已闭合。Spec §二和 Plan 分支授权按完整分支形成集合。SC-02、08、09 独立写定乙目录资格授予前、授予后和撤回后的发现、读、查真值，覆盖旧名、缓存和旧游标。撤回目录资格后仍保留合法直查 |
| B2 · 独立连接视图 | 来源目录能续页，连接处理器却可能忽略所有控制键 | 已闭合。Plan 分派单列 connectionList。SC-02、06～08 在仅连接角色下用共同字符分两页取得 alpha、beta，逐页核对 connections 与 items。相斥词、终页、换条件失效和重新开始分别判定 |
| B3 · 拒绝证据 | 声明裁掉 sources 后，严格客户端无法向网关发出仅连接角色的越界请求 | 已闭合。SC-01、03、08 将严格端未发送与隔离协议负例分开，分别核对错误类别、权限优先、审计及无目标读取。纠正后由严格客户端提交合法请求 |

**补充覆盖。** SC-05 用 A2 专属词验证截断前命中和移除后为空，共同词继续用于 SC-06 分页。复审建议在 SC-09 对照全局降级与健康空集，已补入用例和夹具。该对照落实 Spec 的失败语义，避免将内部空目录误报为业务结论。

## 边界与可行性

- [四快照差异](2026-12-29-req0252-catalog-contract-gap-review.md)支持三项补修。Comate 两次 keyword 拒绝不能证明服务端收到合法 query。若目标基线在同身份下已通过声明、实际匹配和连续分页对照，复用证据并停止重复建设。
- [ACL](../../webui/server/proxy/acl.ts) 在编译角色时仍持有工具和选择范围，可在合并前提取授权分支。[工具投影](../../webui/server/mcp/tool-profile.ts)与[代理](../../webui/server/proxy/mcp-proxy.ts)须按实际资格分派，保留规范入口、旧名、空参和直查。复核 MCP §6.3、ADJ-004／005、AUTH-02／03／06／08 及 Spec 四画像，没有新增授权或导航变化。
- [描述装配](../../webui/server/proxy/source-descriptions.ts)可在描述裁剪前核对绑定。[目录缓存](../../webui/server/proxy/catalog-cache.ts)已有目录和权限代次。Plan 选择有界服务端引用，真实续页须覆盖关缓存、路由、过期及撤权。有效期、容量与实例可达范围在运行验收前登记，SC-11 和专项 MIP 仍需实测。
- [专题 V0](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#catalog-prereq) 由 0252 独立提供有序页、续页位置和可见定义依据。仅显式 query 的来源页进入 [0357](../specs/lucy-20261229-business-source-discovery-spec.md) 的描述分配，沿用 8192 个 UTF-16 码元预算，成员、顺序和续页边界不变。SC-12 无须等待 0357 实现。

**保留阻断。** 设计已确权，SC-01～12 均为 NOT RUN。尚无本次增量的同身份实测，0357 定向实施与验收仍受 V0 阻断。其他已确权需求及原版验收结论保持不变。
