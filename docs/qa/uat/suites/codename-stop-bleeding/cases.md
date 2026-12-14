# REQ-0260 功能用例

| 组与预算 | 用例 | 操作与通过条件 |
|---|---|---|
| A 工程 3–6 分钟 | A01 · SC-01 | 运行 `lint:codename-freeze`。干净基线通过，在临时副本逐项新增工具、头、顶层协议键、URI scheme 和可见代号，分别非零退出。验证注释与合法存量不误伤，基线增项、等量换项、僵尸项均失败。按会话可见性比对真实工具集，调用别名不得列出。核对门禁登记 |
| A | A03 · SC-03 | Proxy 单测分别触发完整动态、可控时钟越过 1 秒截止、integration 极简、角色加载失败。断言命中预期分支，检查标题、正文和可见描述均无代号自称，保留精确协议标识 |
| A | A08 · SC-08 | `npm run lint:spec-docs`、`npm run lint:terminology`、`npm run lint:ia-boundary` 均退出 0 |
| B Help 4–8 分钟 | B02 · SC-02 | 真实前台 1920×1080，两种身份分别访问四态 /help，检查页面及标题无 Project Lucy。逐态请求 /api/help/ 下 llms.txt、llms-full.txt、nav、handbook 和带有效关键词的 search，均 200、内容正确且无泄漏。验证章节、无结果清空与错误返回入口。分列导航至 primaryReady 和各 API 耗时 |
| B | B05 · SC-05 | 复用 B02。页头与机器导语在有效无覆盖时显示 Lucy WebUI，自定义时显示配置值，缺失、损坏及读取失败时仅显示中性标题。正文 H1 始终为「系统使用与运维手册」，不残留上一品牌 |
| C 纯 MCP 3–6 分钟 | C04 · SC-04 | 默认配置经真实 /mcp 执行 initialize、tools/list，核对指令引用均可见、描述无自称。按 lucy_catalog → lucy_read_source → lucy_query 查数，与独立真值一致。受限身份直查同一禁表须拒绝且无数据，再查合法表成功 |
| C | C06 · SC-06 | 开启且有认证指标时，列表和指引仅列 metric_search、metric_get。对照 lucy_metric_search、lucy_metric_read 直调，比较授权返回、拒绝、元数据预算。关闭或无认证指标时四名均不可见且直调拒绝，不能成功返回空列表。单测核对 ACL 清单、用量分类和未知工具提示 |
| D CLI 3–8 分钟 | D07 · SC-07 | 在中性目录凭 release.json 的 packageKind 与外部 manifestSha256 安装，指定 --server-name 后登记、升级、诊断、精确移除。原目录升级不传参数时保持 `lucy-<profile>` 和既有配置。分别注入错误摘要、错误归属、非所属非空目录，均拒绝，比较文件与无关登记前后摘要 |
