# REQ-0252 原合同与实现差异核对

| 项目 | 结论 |
|---|---|
| 核对范围 | 2026-12-29 · [原 Spec v1.0](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) §2.2、§3～4、SC-01～12 · [原 Plan](../plans/lucy-20261212-mcp-tool-registry-and-compatibility-plan.md) Step B |
| 调用链 | 重点核查 REQ-0357 依赖的目录发现和定义读取。其余条款核对已有实现与验收证据边界，未重做全量 UAT |
| 基线 | 主干 `21e5b9b0a`，专题分支 `d74b79733` 的相关运行文件与主干一致。历史快照见下表 |
| 影响 | [REQ-0357 定向发现前置](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#catalog-prereq)未满足。保留 [REQ-0252](../backlog/entries/REQ-0252-mcp-tool-registry-and-compatibility.md) 的历史 S5 及 v0.44.0 计划标签，保留四份 S2，未授权开发 |

**判断。** 注册表已描述目录能力，规范名也能路由到现有处理器。严格客户端收到的目录输入声明只允许空对象。继续检查服务端，目录构建未按这些参数裁剪与翻页。只改客户端参数拼写或只放开输入声明均不足以恢复定向发现。

## 1. 从原承诺追到实际执行

| 原 Spec 与证据位置 | 已实现部分 | 差异与影响 |
|---|---|---|
| §2.2、SC-01～03 · [注册表](../../webui/server/mcp/tool-registry.ts) `cap.data.catalog.list` | 登记了规范名、旧别名、范围、连接、关键词和分页键。连接别名有范围锁，控制键冲突可识别 | 参数白名单用于归一化，不能代替对外 Schema 或服务端执行。`keyword` 从未列入原合同，原键为 `query` |
| §2.2 · [本地工具构造](../../webui/server/proxy/mcp-proxy.ts) `localToolBuilders`、[会话投影](../../webui/server/mcp/tool-profile.ts) `projectToolsListForProfile` | 按权限选本地工具，再按规范名保留首个对应声明并替换名称和说明 | `connection_list`、`lucy_catalog`、`kx_catalog` 的本地输入均为 `properties: {}`、`additionalProperties: false`。规范说明声称可筛选分页，投影没有为目录补参。仅持其他旧工具的投影要按实际会话另验 |
| §2.2、SC-02～03 · [调用翻译](../../webui/server/mcp/tool-profile.ts) `translateIncomingToolCall`、[授权](../../webui/server/proxy/acl.ts) `allowedToolNames`、`toolGrantMatches` | `scope=connections` 转 `connection_list`，省略、`sources` 或 `all` 转 `lucy_catalog`。`connection_id` 可转 `connectionId`。同名冲突、旧连接别名改范围均可被翻译层拒绝 | 路由相同不能证明视图不同。目录分支未见仅来源视图或按连接筛选。仅连接授权、仅旧目录授权、无界元数据权限须用真实角色核验，不能把规范名可见等同于所有子能力可用 |
| §2.2、SC-02、09 · [代理](../../webui/server/proxy/mcp-proxy.ts) `validateLucyToolArgs` 与目录分支、[目录缓存](../../webui/server/proxy/catalog-cache.ts) `cachedLucyCatalog` | 目录走独立处理，复用当前身份的授权目录与描述装配。参数经 `filter` 传入缓存 | 命中路径用 `filterHash` 区分缓存键，未命中路径构建时仅传摘要键，关闭缓存路径也未把过滤条件传给 `lucyCatalog`。未见按 `query` 缩小结果、`limit` 截页或签发／消费 `cursor`。不同缓存键无法证明结果不同 |
| §2.2 · [分页辅助函数](../../webui/server/mcp/tool-profile.ts) `paginateAndFilterCatalog`、[首问建议](../../webui/server/proxy/starter-questions.ts) `starterQuestionsRequestAllowed` | 辅助函数支持连接和关键词匹配，按 `limit/offset` 切片。建议逻辑识别非首屏游标 | 在主干运行目录链路未找到该分页函数调用。关闭续页建议不代表翻页。原合同要求 `cursor`，未约定其内部编码，不能要求客户端改传 `offset` |
| §2.2、SC-08～09 · [单源校验](../../webui/server/proxy/read-source-resolution.ts) `validateAndNormalizeReadSourceInput` | `source` 可翻译成 `sourceName`，`sources` 有 1～4 项数量检查。显式 `freshness_only` 有独立路由 | 以本地读取声明投影时要求 `connectionId`、`sourceName`。仅给数组在声明层不通过，翻译后仍缺单个来源。未见数组逐源执行、独立裁决和默认内联静态新鲜度的完整证据。单独查新鲜度不能证明默认内联或往返减少 |

## 2. 四个快照的离线对照

从 Git 快照读取原工具构造函数、注册表、会话投影、调用翻译、单源参数校验及分页辅助函数。按本地构造顺序投影规范工具，用 Ajv 校验声明。翻译与后续单源校验独立调用，以定位不同环节。全部使用合成名称，不启动服务、不发网络请求。该对照只覆盖列出的纯函数，不代表真实会话授权或线上重放。

| 代码快照 | 目录声明通过 | 读定义声明通过 | 只给数组时通过单源校验 | 分页辅助函数返回的首项 |
|---|---|---|---|---|
| `3ea0ca24` · S5 记录中的隔离镜像 | 1/9 | 1/7 | 0/3 | A、A、B |
| `ee7fb08f` · S5 候选 | 1/9 | 1/7 | 0/3 | A、A、B |
| `6f59e66d6` · 调查期 0.44.2 对应代码 | 1/9 | 1/7 | 0/3 | A、A、B |
| `21e5b9b0a` · 本次主干 | 1/9 | 1/7 | 0/3 | A、A、B |

以上为构造输入的通过数，包含故意提供的非法输入，不能换算为产品成功率。

- **目录 9 组**。空对象通过。分别只传 `scope` 的三个枚举、`connection_id`、`query`、`limit`、`cursor`、`keyword` 都被该声明拒绝。游标样例只验证控制键是否被接纳，不验证示例值的有效性。
- **读定义 7 组**。`connectionId + sourceName` 通过。`connection_id + source` 能被翻译并通过内部单源校验，但未通过该对外声明。`connectionId + sources` 分别传 0、1、2、4、5 项，0 和 5 在翻译层被拒，其余三组通过数量检查后仍因缺单源名失败。
- **分页 3 组**。固定两条可见来源 A、B，`limit=1`。首轮取 A，只增加示例 `cursor` 仍取 A，改传辅助函数的 `offset=1` 才取 B。该函数没有生成可返回给客户端的续页游标。
- **授权及参数对照**。主干翻译层保留 `query/limit/cursor`，冲突的连接新旧键及旧 `connection_list` 显式请求来源均被拒。此处未对真实身份执行策略判定，不据此声称存在越权或已通过授权验收。

四个快照在这些观察点一致，缺口在原验收相关提交中已可见。不能据此推断每个部署和每轮会话都使用相同声明。Comate 20525 实际使用 `keyword`，两次客户端报错无对应服务端审计。调查期另一身份的声明与离线投影相符。两者合看支持复核合法参数，不能把该用户未尝试的 `query` 或批读记成其实际调用失败。

## 3. 历史验收能证明什么

[2026-12-19 收口记录](2026-12-19-tier2-mcp-suite-s5-closure-record.md)与[原跑次](../qa/uat/suites/mcp-tool-registry-and-compatibility/runs/2026-12-19-tier2-s5-docker-uat/report.md)保留 PASS WITH FINDINGS。本次在主干同代码上只重跑 [Step A](../../webui/server/__tests__/req0252-tool-registry-step-a.test.ts) 与 [Step B](../../webui/server/__tests__/req0252-canonical-cutover-step-b.test.ts)，两文件 18 条通过。以下逐组对照[原套件](../qa/uat/suites/mcp-tool-registry-and-compatibility/suite.md)，不重判历史状态。

| 原判据 | 本次可核实的覆盖与限制 |
|---|---|
| SC-01～03 | 已有规范名、旧别名、会话绑定、控制键归一和冲突测试。投影测试传入的是名称和描述，未验证真实目录声明对合同参数的接纳。受限身份的定向查询与连续翻页仍缺同链证据 |
| SC-04～05 | Step A 对照别名共用操作命名空间。该断言只覆盖映射，不能替代持久写入、并发认领、崩溃重放和撤权复验。本次未执行写操作 |
| SC-06～07 | 可见预算分类、注册表冲突及绝对拒绝检查。租约、真实在途取消、资源同权等保留原验收边界，本次未复验 |
| SC-08～09 | Step B 对两项数组断言翻译成功、对五项断言拒绝。分页用例直接调用辅助函数且 `offset=0`。未覆盖真实会话下连续两页、两源实际返回、静态新鲜度或同题往返对照 |
| SC-10～11 | 有网关身份、映射桥、会话名称渲染和调用分类证据。不能由此推断所有恢复回执、私有规程和最终任务均一次成功 |
| SC-12 | 历史跑次记录角色页面 HTTP 和管理 API，保留浏览器受限的 Finding。本次无 WebUI 变更，也未补做浏览器验收 |

## 4. 处置归属

按 [REQ-0252 原需求](../backlog/entries/REQ-0252-mcp-tool-registry-and-compatibility.md) 跟踪合同差异，不新增编号、不重开原跑次。目录入口、授权匹配集、筛选分页和游标复验见[专题前置表](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#catalog-prereq)。批量定义和默认静态新鲜度按 SC-08、09 单独取证，不额外阻塞可使用单源读取的 0357。0357 只在前置满足后核对同一授权页内描述分配，不能借此改变原集合、顺序、预算或权限。
