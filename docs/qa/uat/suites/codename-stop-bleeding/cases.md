# REQ-0260 功能用例

| 组与预算 | 用例 | 操作与通过条件 |
|---|---|---|
| A 工程 3–6 分钟 | A01 · SC-01 | 运行 `lint:codename-freeze`。干净基线通过（证明门禁自身零自触发），在临时副本逐项新增工具、未登记调用别名、头、顶层协议键、URI scheme 和可见代号（含 `scripts/` 非受控路径），分别非零退出。验证注释与合法存量（不含业务嵌套 Role/连接 ID）不误伤，对比目标分支基线验证 `candidate - base == ∅`（增项、重命名换项、僵尸项均失败）。在全权限／受限只读／指标开关 0·1 能力矩阵单测中验证受限子集与全集并集对齐，调用别名不得列出。核对门禁登记 |
| A | A03 · SC-03 | Proxy 单测分别触发完整动态、可控时钟越过 1 秒截止、integration 极简、角色加载失败。断言命中预期分支，检查标题、正文和可见描述均无代号自称，保留精确协议标识 |
| A | A08 · SC-08 | `npm run lint:spec-docs`、`npm run lint:terminology`、`npm run lint:ia-boundary` 均退出 0 |
| B Help 4–8 分钟 | B02 · SC-02 | 真实前台 1920×1080，匿名与登录态分别访问 `/help`（覆盖 6 态读取），检查页面及标题无 Project Lucy。逐态请求 /api/help/ 下 llms.txt、llms-full.txt、nav、handbook 和带有效关键词的 search，均 200、内容正确且无泄漏。验证章节、无结果清空与错误返回入口。分列导航至 primaryReady 和各 API 耗时 |
| B | B05 · SC-05 | 复用 B02（对齐 `REQ-0261` §2.1.1 6 态表）。页头与机器导语在 `missing` 与 `valid_empty` 时显示默认占位 `Lucy WebUI`，`valid_override` 时显示自定义品牌，`corrupted` 与 `unreadable` 时禁止沿用上一品牌并仅显示中性标题，修复刷新后立即恢复。正文 H1 始终为「系统使用与运维手册」 |
| C 纯 MCP 3–6 分钟 | C04 · SC-04 | 默认配置经真实 /mcp 覆盖全权限、受限只读及指标开关开／关会话，执行 initialize、tools/list，核对指令引用 100% 属于当次可见集、描述无自称。按 lucy_catalog → lucy_read_source → lucy_query 查数，与独立真值一致。受限身份直查同一禁表须拒绝且无数据，再查合法表成功 |
| C | C06 · SC-06 | 开启且有认证指标时，列表和指引仅列 metric_search、metric_get。对照 lucy_metric_search、lucy_metric_read 直调，比较授权返回、拒绝、元数据预算。关闭或无认证指标时四名均不可见且直调拒绝，不能成功返回空列表。单测核对 ACL 清单、用量分类和未知工具提示 |
| D CLI 3–8 分钟 | D07 · SC-07 | 在中性目录凭 release.json 的 packageKind 与外部 manifestSha256 安装，指定 --server-name 后登记、升级、诊断、精确移除。原目录升级不传参数时保持 `lucy-<profile>` 和既有配置。分别注入错误摘要、错误归属、非所属非空目录，均拒绝，比较文件与无关登记前后摘要 |
