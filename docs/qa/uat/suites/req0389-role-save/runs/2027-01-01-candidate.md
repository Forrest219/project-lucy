# REQ-0389 · 角色保存无损与非授权编辑隔离 · 候选复验

2027-01-01 · [验收套件](../suite.md) · [用例](../cases.md) · [环境](../fixtures.md) · [主干对照](2027-01-01-baseline.md) · [首轮 FAIL](2027-01-01-first.md)

**PASS**。本候选的 UAT-389-01～05、SC-01～04 和 E1～E9 全部通过。保留首轮 FAIL。本报告仅覆盖角色保存合同。

## 基线与适用范围

从 `git archive f9af186421be09376c1956196c2654af19211a88` 构建 `project-lucy:req0389-f9af18642`，镜像 ID `sha256:96b70d406c2bf93d89f73ad349edcfede2c091207a535bf82b9f50ac0d299295`，构建标记 dirty=0。按首轮同角色结构，重新建立三个独立 Compose 项目和新卷，均核对容器 BUILD_REVISION。项目名为 `lucy-req0389-s5-<剖面>-cand2`，剖面依次为 legacy、full、narrow。每次均使用仓内 demo 与 customer-stability 配置，实测 Lucy NanoCpus 2000000000，内存 4294967296 字节，MySQL 8.4，lean 档。两种 WAL 先在本卷以普通入口创建初始执行视图和本地账号，切换后按对应 WAL 入口验收。

## WebUI 与 API

- E1、E2 进入 `/admin/roles/:roleId` 时说明为空，未编辑时无保存条。填入说明，E5 抽屉明示「仅更新备注」。E8 确认前后抓到的 patch 都只有 description。E6 保存后回读与重开，新说明生效，allow 对象与原件深比较相同，包括 sl_validate、gov_semantic_publish 原名和数组顺序。
- E9 首轮 v2 原件的键序导致预演将授权误报为变更。复验保留相同键序，检查完整 YAML 差异。普通入口及全量 WAL 的空说明样本从 48 行变更变成 2 行，历史样本全量 WAL 从 38 行变为 2 行。每组只见说明一删一增，无授权变更行。
- E7 历史角色预演显示「历史未分类工具」及 unknown_custom_x，说明保留原件并继续拒绝执行。专用入口沿用工具目录不可用的真实环境，仍可在确认前读到该提示。
- E3、E4 在另一请求真实修改角色后，短暂暂停浏览器发出过期预演以核对「检查中」按钮禁用，放行原请求并得到真实 409，保留草稿和「读取最新值」入口。另行核对当前角色仍是并发提交的内容。人为暂停不计入正常操作计时。

前台 Chrome 1440×900，记录 document.hasFocus 与 visibilityState。首访从导航到说明框可用，配详情 GET。预演从点击到确认抽屉可见，提交从确认到抽屉关闭，各配对应 PATCH。各格为一次实测的浏览器 / API 时间，单位 ms。

| 剖面 | 空说明首访 | 预演 | 确认 | 重开 | 历史角色首访 | 历史预演 | 历史确认 |
|---|---|---|---|---|---|---|---|
| 普通 | 251 / 38 | 155 / 50 | 203 / 154 | 119 / 27 | 62 / 17 | 103 / 46 | 184 / 146 |
| 全量 WAL | 948 / 18 | 131 / 64 | 228 / 187 | 832 / 22 | 825 / 21 | 106 / 47 | 131 / 98 |
| 专用 WAL | 935 / 15 | 85 / 6 | 105 / 67 | 816 / 16 | 813 / 18 | 50 / 17 | 109 / 67 |

以下依次为普通、全量 WAL 和专用 WAL 的首访计时。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 251 ms | 38 ms |
| WebUI 证据 | 前台 | 948 ms | 18 ms |
| WebUI 证据 | 前台 | 935 ms | 15 ms |

三组均无 pageerror。两种 WAL 的品牌和使用量接口返回 503，专用 WAL 的连接、授权摘要、上下文访问及工具目录也返回 503。与首轮相同的限制项不列作成功，确认抽屉不再依赖目录可用性。

## 操作与恢复

| 用例 | 实测 |
|---|---|
| UAT-389-01 · SC-01 | 三剖面各对空说明和历史角色执行预演、确认、回读，各 2 次 PATCH。普通和全量 GET 提供 baseObjectVersion，保存使用该对象版本和 previewToken。专用 GET 未提供 baseObjectVersion，抓到的两次请求只含 dryRun、version、patch。 |
| UAT-389-02 · SC-02 | 普通及全量分别提交空 allow，预演和实写均为 400 BAD_REQUEST。角色、版本未改，原凭据 wiki_search 仍成功。另将工具列表从 wiki_search、wiki_read 缩短到 wiki_search，真实确认与回读通过，所附未改动的 ops 仍为原别名。 |
| UAT-389-03 · SC-03 | 三剖面均检查预演 proposedYaml 与权威 GET，gov_semantic_publish 原样保留。普通、全量另将 ops 显式改为 lucy_ops_source_import，确认及回读成功。旧预演后由另一请求修改授权，专用入口改说明，旧确认均返回 409，新值保留。专用入口另验额外字段与含行策略角色各 400、非 Owner 403，均核对预演和提交。 |
| UAT-389-04 · SC-04 | 只改说明后 unknown_custom_x 仍在原配置，未进入可用工具列表。实际调用返回拒绝。普通、全量显式改授权仍含该项，预演与提交均为 400 INVALID_ROLE，回读无改写。 |
| UAT-389-05 · 版本与并发 | 普通、全量 v1 角色预演明确显示版本升为 2、增加 row_access 为 all。提交后选择器按预期迁移，工具与 ops 字面量和有序数组未改。读取有效权限时只排除随说明变化的 snapshotHash，其他字段逐项相等。 |

## 纯 MCP 与局部计时

本条采用 mip local。历史工具处理限于角色编译，逐请求准拒、调度和 I/O 沿用原逻辑。独立合成 Agent 通过原凭据和 legacy 工具名新建会话，全程不带浏览器 Cookie。混合角色基线 tools/list 返回 403，未产生查询耗时，未将其混作正常基线。下表前两行为相同 v2 正常角色在主干与候选的首次和第二次查询，后续行为候选同角色保存前后对照。每格 1 次实调，不能推断总体分位数。

| 计时项 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| MCP 计时 | 普通正常角色首次查询 | 3142 ms | 2386 ms |
| MCP 计时 | 普通正常角色热查询 | 547 ms | 563 ms |
| MCP 计时 | 普通混合角色 tools/list | 19 ms | 16 ms |
| MCP 计时 | 普通混合角色 lucy_query | 512 ms | 522 ms |
| MCP 计时 | 普通混合角色 unknown_custom_x 拒绝 | 14 ms | 15 ms |
| MCP 计时 | 普通残缺授权拒绝前后 wiki_search | 29 ms | 25 ms |
| MCP 计时 | 全量 WAL 混合角色 tools/list | 11 ms | 9 ms |
| MCP 计时 | 全量 WAL 混合角色 lucy_query | 404 ms | 375 ms |
| MCP 计时 | 全量 WAL 混合角色 unknown_custom_x 拒绝 | 8 ms | 6 ms |
| MCP 计时 | 全量 WAL 残缺授权拒绝前后 wiki_search | 15 ms | 12 ms |
| MCP 计时 | 专用 WAL 混合角色 tools/list | 8 ms | 8 ms |
| MCP 计时 | 专用 WAL 混合角色 lucy_query | 410 ms | 381 ms |
| MCP 计时 | 专用 WAL 混合角色 unknown_custom_x 拒绝 | 5 ms | 4 ms |

三组均逐项核对查询结果与[主干独立 SQL](2027-01-01-baseline.md#纯-mcp-业务对照)的四个区域订单数一致。每组再读取容器内审计库，混合角色三次 lucy_query 的 outcome 均为 ok，三次 unknown_custom_x 均为 denied 且原因为 tool_unclassified:unknown_custom_x。没有用协议返回 200 推断业务成功。普通热查询较基线增加 16 ms，首次减少 756 ms，混合角色保存后查询在普通增加 10 ms、全量减少 29 ms、专用减少 29 ms，单次结果未呈现一致方向的变慢。

三项目均已执行 Compose down，保留具名卷，关闭前台测试窗口。
