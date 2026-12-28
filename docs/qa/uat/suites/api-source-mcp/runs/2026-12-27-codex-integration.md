# REQ-0207 · 2026-12-27 多 Agent 集成验收

[Spec](../../../../../specs/lucy-20261227-api-source-mcp-spec.md) · [Plan](../../../../../plans/lucy-20261227-api-source-mcp-plan.md) · [用例](../cases.md) · [合成真值](../fixtures.md) · [复现脚本](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/README.md) · [接入说明](../../../../../runbooks/api-source-mcp.md)

**FAIL**。开发授权和 S2 已确认。功能测试进入 S4.2，原始失败与复验分开保留。单项完成仅表示所列操作在对应候选上通过。以下时刻均为 UTC。未对客户实例、Moz 或 KTX 源码作改动。

## 候选和隔离边界

由集成、控制面、执行器、WebUI 四个工作树交付。合入目标为 main。基线并入 `c452e1520`。C1 `afe182704` 首次联调出现试查 TLS 与拆分前驱代次问题，前者修复测试证书，后者核验 WAL 前驱。C2 `15035f4d32dd322fc3c5fe3ae109e13346a6da02` 使用镜像 `sha256:571f36dba834ef41710d755a251da1745ccb57c2fac4536a8c8cbe8b698afe03`。C3 `75c167cf0` 只完成构建，使用前本机已找不到该镜像，不记为跑次。

| 候选 | 运行代码 SHA | Docker image ID | 实测范围 |
|---|---|---|---|
| C4 | `8bfab388d464d1dcea957bdbe31f7b54bfdef7af` | `sha256:dbaffd2533f16f4bbf0d679545b4a59a81a74cbfbefbeaa7f4e54f980c2f0a28` | 普通与拆分治理、容量、浏览器、CLI、故障和升级预检 |
| C5 | `4ae1484091553691f1517444022fc68aa295809b` | `sha256:cdb93b936e97751492c5c35765de19163394d8bdf108bbd7100f253fb04a2ecc` | 保护阶段续提、Owner 明细隔离、定义分页、B 可映射性、审计附加列修复后的复验 |

- 使用 Docker Compose 项目 `lucy0207` 与 `lucy0207gov`，2 CPU／4 GiB，独立 HTTPS 与 QA 服务无额外配额，Node 22.20.0。MCP 与管理客户端分别连接各自回环端口。上游为测试 CA 签发的合成服务，业务分区和试查分区独立计数。对照库为 SQLite，未使用业务同步表。MIP 使用独立项目 `lucy0207-mip`、原 MySQL 题库与仓库容量配置。
- C4 普通栈和治理栈各自首次 down 保留卷。再次 up 时发现 Docker 创建同名新卷，原身份返回 401，重新建立专属合成身份。无证据指认外部清理来源。第二轮 SIGKILL、重启只比较同一新卷。普通栈 C4 第二轮及 C5 叠加预算配置，仅关闭自动续期。无跨旧卷恢复结论。
- 未收录服务凭据、授权头、签名选择器或上游业务响应正文。截图内仅合成配置与界面状态。仅列授权别名，复验从受控测试目录读取。

## 逐项判定

| UAT-API | 刺激与独立判据 | 实测与证据 | 剩余必做项 |
|---|---|---|---|
| 01 | 手工、JSON/YAML、禁入写操作及坏文件不外发 | [治理](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/governance-c4-summary.json)中普通、拆分规范化相同，六类拒绝输入零出站。前台首个错误路径更正后草稿保存 | C5 未整套重走 |
| 02 | 试查需独立隔离和有效正式身份，只到测试分区 | [治理](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/governance-c4-summary.json)覆盖离线、未知模式、缺依据、缺指针、回显、错分区、401、TLS、CIDR、跳转、POST、换代。实等 300000 ms，原预览因压测新增角色返回 409，重新预览在确认等待中到期，回执 aborted，版本仍 2，同键一致、新键 409 | [C5 独立下一跳](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/governance-c5/sink.jsonl)无跳转请求。地址变化及仅测试账号可用的独立对照未完成 |
| 03 | 同基版、同键异载、跨主体和持久化后中断 | [治理](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/governance-c4-summary.json)中保护、激活停点与重放均有记录，最终 20 条终态、0 未决、0 审计待办。角色响应丢失及 WAL 等待另见前台 | [C5 前台跨刷新](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser-c5-e7/index.md)与[治理端同号取证](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-e7-summary.json)补齐保护阶段 |
| 04 | 同地址新会话，先鉴权，目录页长 2、混源、旧游标失效 | [C5](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-journey.jsonl)首两组 16 次调用，发现零上游。5 项并集含 2 个数据库、3 个 API 操作，批量混无权拒绝。另见同名补测 | 超大范围定义仅单测 |
| 05 | 参数覆盖、隐藏列及跨角色拼接均拒，按选择恢复 | [C5](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-journey.jsonl)负向 8 次零出站，双域 A／B、持久或无会话 28 次调用中只有 8 次正控出站，金额和范围符合独立真值 | [C5 范围](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/governance-c5/results.jsonl)补测全国汇总、无范围、非法域及合法恢复，未遍历全部角色组合 |
| 06 | 同连接同凭据观察 V1→V2，POST 明确区分可见与不可见 | [C5](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-journey.jsonl)两模式各观察两版，配置修订不变。三个订单正反例均经正式入口，异区与未知均无可见记录，零业务写 | 普通栈所列通过 |
| 07 | 逐键验证三载体和语义映射，非法形状零出站 | [C5](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-journey.jsonl)三处同错被独立判据检出，6 个不支持形状均拒，金额与暂估、缺口、水位一致 | 发送前破坏投影的完整实测尚缺 |
| 08 | 结构错误不能变空集，缺日不得填零 | [C5](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-journey.jsonl)三个单据、14 个故障和恢复样本覆盖 0、空集、非空列 null、重复、错区、业务错误和多余列 | 可空列、日期水位异常补 6 项组件测试，未逐一做部署实测 |
| 09 | 页、行、输入输出字节、时限、重试及取消 | [双栈专项](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/load-evidence/load-report.md)保留 503 与误用时限的首败。C4 两栈各 22 个边界臂通过，1048576／1048577 和 262144／多 1 字节独立计数或校准推算 | [C5 完整负载复验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/load-c5/load-all-1798352099885.json)普通栈 30／30。首败和计时见下，拆分栈仍是 C4 结果 |
| 10 | 被撤东支不得继续，西支仍独立可用 | [C4 配对](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/revocation.jsonl)字段、排序、天数、去支各东／西 8 臂，东受阻，西收齐两页。[拆分实测](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/closure-c4-sc10-sc12.json)撤角色、撤 Token、停用、CIDR、密钥切代均仅一发无结果，同名不复活。C5 首轮见下 | [C5 筛选列](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-filter.jsonl)补齐。准入后发出前、最终写前各有 5 组自动化对照，部署态停点未全覆盖 |
| 11 | 拒月汇总、日序列恢复、重新问数及预算停止 | [Kimi 原始计数](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/agent.jsonl)同一会话 4 轮。[C5 预算](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-budget.jsonl)60 次有效后第 61 次停止，手动续查恢复 | [Kimi 两轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-kimi-budget.jsonl)停止与显式续查通过，使用同一后端会话，范围见下 |
| 12 | 无中间表、原话与业务输入分离、意图失败零发、结果失败零行、补记不重发 | [C4 审计](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/audit.jsonl)、[崩溃注入](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/closure-c4-sc10-sc12.json)、[C5 复验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-audit.jsonl)均限定在合成实例，见下 | 拆分导出 503，外部日志和全部异常链路尚未逐类核实。两次崩溃后各有一条未决 intent |
| 13 | 逐项核对 E1–E18、三档桌面、管理接口重放 | [前台及失败历史](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser/index.md)、[C5 低权复验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser-c5/index.md)，真实角色获授权后返回范围内两行 | [C5 联合复验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser-c5-sc13/index.md)复制、保存、重载及发布至授权链均通过。旁路请求 503 单列 |
| 14 | 默认与 legacy 数据库查询、同名和旁路 | [C5 兼容](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-journey.jsonl)原库 v1 保持，旧名和直调 API 负向均未发出业务请求 | [独立冻结 R1](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/r1-evidence/report.md)六项业务可用。原完整冒烟 13／19，见下文 |
| 15 | 8 个慢请求、第九人无发包、取消与补位、原题 MIP | [压测与逐次证据](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/load-evidence/load-report.md)各栈 30／30，审计共同核对 106 个追踪号、142 次真实 HTTP；主动取消通过上游断开与槽位恢复核对 | [UAT-MIP](../../mcp-inquiry-performance/suite.md) 另判，未取得完整基线与候选归因 |
| 16 | 启停、普通转拆分、撤权不复活、降级阻断 | [治理](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/governance-c4-summary.json)同卷迁移至拆分 WAL，79 已确认，0 待确认，单项停用／回退后需显式重授。13 文件离线预检，同版本允许、模拟不兼容旧版阻断 | 未做老版本真实切换或在 C5 重跑完整升级矩阵 |

## 浏览器和管理面

[Chrome 159.0.8154.113 逐项观测、73 张截图、同窗请求及首败](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser/index.md)含 E1–E18。主视口 1920×1080，另查 1440×900 和 1280×800。下表顺序为连接空态可见、角色无授权可见、新建数据库到双层确认、拆分保存到待确认、C5 所有者概览、C5 运维方概览。导航到关键内容可见计时，操作到表中终态计时。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 307 ms | 25 ms |
| WebUI 证据 | 前台 | 244 ms | 34 ms |
| WebUI 证据 | 前台 | 2832 ms | 2730 ms |
| WebUI 证据 | 前台 | 3250 ms | 3179 ms |
| WebUI 证据 | 前台 | 274 ms | 39 ms |
| WebUI 证据 | 前台 | 235 ms | 55 ms |

C2 试查因 CA 与服务端名称相同失败，重签后通过。早期旧库创建 503 和 C4 首次运行状态 unknown 均保留。发现旧进程 drain 回执残留，修复仅清理已回收的同 PID 回执。C4 重新创建并从新会话读回两库均正常。拆分回执断开时写入一次，按同一操作号恢复。暂停代理时版本 79 等待，五次读回共 5346 ms 确认，另有两次 branding 503。C5 补建专属运维身份，概览和工具页各两次 GET，所有者见 3 项授权，运维响应不含授权明细，原数据库选择器均保留。时间线与首轮定位偏移见[C5 浏览器记录](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser-c5/index.md)。

[C5 拆分前台 E7](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser-c5-e7/index.md)与[独立治理观测](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-e7-summary.json)在原合成身份下只对无授权的独立草稿执行。以下四行依次为发布待确认、完整重载、核对原操作、显式继续。保护期暂停时 ACK=0，恢复后 ACK=1 且未自动发布。五个检查点操作号摘要相同，显式确认后版本从 1 到 2，修订 1，上游试查 1、业务 0、写入 0。管理请求均 200。在拆分测试剖面中另有 45 次其他路径 503，其中 27 次早于暂停信号，未全部归因为暂停。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 2238 ms | 2032 ms |
| WebUI 证据 | 前台 | 3170 ms | 590 ms |
| WebUI 证据 | 前台 | 174 ms | 125 ms |
| WebUI 证据 | 前台 | 2467 ms | 2392 ms |

[C5 连接到授权与角色复制](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser-c5-sc13/index.md)在拆分栈由前台所有者完成。前两轮分别出现脚本页面状态、PATCH 负载读取错误。第三轮从独立草稿起步。发布后未授权请求 14 ms 被拒绝，出站零。显式授权并得到运行确认后，原会话列表、目录、定义、调用分别为 53、25、27、99 ms，业务两行，范围与投影正确。整体试查 1、业务 1、写 0。复制确认并刷新后副本只有 wiki_search，0 绑定，原角色仍有 1 项 API 授权。另有 26 次旁路 503，未计入下表。以下依次为发布、提交角色、提交副本、刷新回读。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 514 ms | 473 ms |
| WebUI 证据 | 前台 | 527 ms | 352 ms |
| WebUI 证据 | 前台 | 243 ms | 151 ms |
| WebUI 证据 | 前台 | 431 ms | 7 ms |

## 调用、审计与首败

- [C2 MCP](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mcp-initial.jsonl)连续用例消耗同一令牌桶，订单样本出现 source_busy，旧库复查未就绪。隔离补充间隔后，[C4](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mcp.jsonl)与 [C5](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-journey.jsonl)各 9 组全过，各组脚本累计计数均为 84 次（不含协议交互及计数器外的独立调用）、29 次真实业务出站、0 写。两次分组计时之和 11955／19089 ms，不含组间恢复和初始化以外的空档。两个候选与并行负载均有区别，不据此声称性能改善或归因。
- [C2 真实宿主首败](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/agent-timeout.jsonl)混合角色暴露矛盾的必填键，Kimi CLI 超时，修正统一声明。另一次 QA 计数读取连接中断未形成完整证据。C4 首次[计数跨代](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/agent-counter-reset.jsonl)，重置窗口后用 Kimi CLI 2.11.0 默认模型（未提供具体模型指纹）执行。首问、月汇总拒绝、改问日序列、V2 重问依次为 15203、7917、9444、6872 ms，各触发 1、0、1、1 次业务请求。首问和改问日序列均保留缺口及暂估，更新后看到变动。记录中 connected 为 Claude 专有事件探测，Kimi 无该事件。真实调用由工具事件、同会话标识、答案真值断言和独立上游计数核对。
- [预算初测](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/budget-4.jsonl)错误地要求停止信封含 isError。依据 REQ-0259 按 partial、reason、无业务行识别，[第二轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/budget-4b.jsonl)在 51 次成功后请求中断。C5 上两种模式共用一次真实 60 次预算，显式续查对照通过，用时 21153 ms。未输出续查凭据。
- C4 审计故障触发器作用于独立日志库。意图被阻断时没有业务请求，发送前受理失败时有 1 次请求且未写业务行，终态补记只发生 1 次业务请求。C4 扫描 164 文件共 22341906 字节，C5 扫描 159 文件共 23618211 字节，三类标记均 0。拆分组另在原话预览开关两态核对。崩溃前扫描 923 文件，受限标记全 0，合成参数只在获准输入列。关闭预览首调用 20 秒超时，重试成功，2 条抑制原话均不含标记。用户明确把旧结果作为新输入后，仅原话列有 1 次。SIGKILL 时上游 1 次，客户端未取得业务行，同卷重启旧凭据仍拒绝，未决交付不能自动判成功或重发。
- 原始压测另存[校验清单](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/load-evidence/load-sums.txt)。C4 普通与拆分模式第九人分别在 18／26 ms 内拒绝，取消至断开 22／47 ms，替补 36／71 ms。空载与满载 SQLite 分别 746／450 ms、749／806 ms，均返回原 v1 核对块。原版第六次限流误计一次出站，已在 C4 修复。

## C5 增补与性能对照

[同名目录与范围重放](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/compatibility-evidence/report.md)保留同名卷重建 401、首次初始化失败、第一次工具清单漏列 begin、过期窗口服务不可用和首次上游计数回落。05:30 左右 C4 发生进程退出 137，容器 cgroup 没记录 OOM，不能据此归因为内存故障。C5 再跑同名资产 7／7、过期 26／26、兼容 40 项通过。受不同工作负载影响，不做跨轮延时归因。A／B、东／西、有／无会话共 8 组，实际等待 300981–306091 ms，旧选择全部拒绝，出站零，重新读定义后各成功一次。临时增加的 apicatalog 授权已按原值恢复。

[第一轮翻页交错](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-fence.jsonl) 4／8 通过。其余四臂在管理更新返回前上游已收到第二页，其中华东参数窗口臂虽最终 HTTP 403，仍未证明收窄发生在翻页之前。不能从客户端时间推断越权或断言已保护。[独占窗口复验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-fence-2.jsonl) 8／8，管理操作确认时各仅一发，华东无后续发包、无行，华西均继续至两页，随后请求也与最新权限一致。

[真实 Agent](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-kimi.jsonl)使用同一 Kimi Code 2.11.0 默认配置与四轮合成题，分别耗时 17386／16751／14477／7020 ms。宿主工具事件 7／4／2／2（包括首轮选工具），业务出站 1／0／1／1。按真值核对通过。C4 同顺序事件 7／2／3／2。月汇总拒绝有日序列改问建议，未代为加总。

[C5 真实宿主预算续查](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-kimi-budget.jsonl)使用 Kimi CLI 2.11.0，经授权额外执行两轮。06:03:02 起，独立请求先在新会话验证并耗用真实 60 次，HTTPS 60 次。两次 CLI 进程使用同一 Kimi 会话，本机测试转发器把请求交给同一已计费的 Lucy 会话，将续查凭据替换成临时占位符，收到原占位符后仅在本机还原。没有修改服务端预算或预置工具结果。[本地转发校验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-kimi-local.jsonl)单独记录。首轮 20483 ms，5 次工具调用，命中预算停止，说明可以续查，无行、无业务出站。第二轮 12634 ms，先续查再读，1 次业务出站，日期、金额、暂估和缺口断言通过。该实验只证明同一预算范围内的停止与恢复，不推断新建独立 MCP 会话可继承此预算。

[C5 拆分治理补测](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/governance-c5/results.jsonl)覆盖 6 种不具备隔离条件的声明（422）和 11 种非法授权（409）。无有效权限、超范围、排除日均未出站，恢复后 1 行。试查与正式业务分别收到 302，均停止。[独立 HTTPS 计数](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/governance-c5/sink.jsonl)仅见[前后两次连通对照](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/governance-c5/sinkprobe.jsonl)，均为 204。恢复后试查与业务各成功一次。C5 第二次进程中断时 1 次在途、客户端无结果。重启和初始化后请求数仍为 1，重新发问后两页成交。06:06:20 在同卷只读聚合查到 2 条 intent，各尝试一次、行数未知，无 prepared。保留未决状态，没有把未决交付记成功。拆分栈三种导出均为 503，未取得该栈有效导出数据。[普通栈同接口](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-export.jsonl) 06:14:06 实测均为 200，三个 CSV 分别 689787、45966、410953 字节，均含直连工具名。测试服务凭据、测试客户端凭据、可见与隐藏响应标记均未命中。只记大小与命中布尔值。容器日志 34564 字节检查只覆盖本轮中断前，后续异常标记未完成全部扫描。

[C5 筛选列](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/c5-filter.jsonl)仅移除东支的可选订单筛选权，保留日维度和西支。东 1725 ms 时确认一发，HTTP 403，无第二次请求。西 1034 ms 时确认一发，随后正常收齐两页。新调用也与当前权限相符。另以 [10 项检查](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/webui/server/__tests__/api-source-cutoff.test.ts)在实际 SQLite 交付记录变更时分别提交收窄屏障。验证输出、筛选、排序、窗口、只撤 B 对东支生效且西支仍能交付。该组使用受控执行器和内存库，未替代部署环境的实网交错。

### UAT-MIP 真实跑次

`mip linked`。触及共享权限检查、执行和并发。按 [UAT-MIP](../../mcp-inquiry-performance/suite.md) 的 PR 场景运行原脚本 `seed --trigger pr --lite`，原始判定按每个候选独立保留。受限原件包括完整 attempts.ndjson，仓内保存去本机路径的 runner、哨兵、逐次白名单计时及原件摘要。attempts 原件在本开发树本地 `inbox/0207-mip/archive/<runId>`（C2、C4）或 `inbox/0207-mip/source/docs/qa/uat/suites/mcp-inquiry-performance/evidence/<runId>`（C5）。

| 运行 | PR 结果 | 正确／总尝试 | MCP 调用记录数 | 哨兵 | 最大事件循环停顿 |
|---|---|---|---|---|---|
| [C2 mip-my5dla70-5pb5zg](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mip/mip-my5dla70-5pb5zg/runner.json) | FAIL | 240／340 | 1926 | [FAIL](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mip/mip-my5dla70-5pb5zg/sentinel.json) | 3303.014 ms |
| [C4 mip-my5ef584-mnarqh](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mip/mip-my5ef584-mnarqh/runner.json) | SEED_ONLY | 340／340 | 2240 | [FAIL](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mip/mip-my5ef584-mnarqh/sentinel.json) | 1867.514 ms |
| [C5 mip-my5f0y3j-bo73t7](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mip/mip-my5f0y3j-bo73t7/runner.json) | SEED_ONLY | 340／340 | 2240 | [PASS](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mip/mip-my5f0y3j-bo73t7/sentinel.json) | 894.435 ms |

C2 在拒绝及对照阶段出现连接失败和 WebUI 进程换代。C4 无重启但超 1000 ms，验收树因上轮未跟踪证据带 +dirty，保留原指纹。C5 从独立干净树构建，05:36:18–05:42:02，23 次哨兵采样无 HTTP／登录错误、无进程换代，健康快照均有 degraded 标签。17 组各 20 次绝对判据通过。[17 组计时复算](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mip/comparison.md)分列中位数、P95 和调用次数。各组原始数据可查 [C2](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mip/mip-my5dla70-5pb5zg/observed.jsonl)、[C4](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mip/mip-my5ef584-mnarqh/observed.jsonl)、[C5](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mip/mip-my5f0y3j-bo73t7/observed.jsonl)。例如冻结 W0 拒绝的中位数从 C4 的 151.3 ms 变为 C5 的 288.2 ms，合法对照从 507.4 ms 变为 1013.0 ms。并行负载、版本与指纹不同，需受控复验，不能把 C4 当作正式基线。未完成独立同环境主干配对、基线接受、原 MIP 并发扩展与完整负控。PR 样本不提前判发布。

[第一批 Claude Code 2.1.346](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mip/agent5.jsonl)于 05:42–05:56 执行，5 场景各 3 个样本。**原脚本 FAIL，15 个正确性均 unknown**。启动器漏设 `LUCY_E2E_CLAUDE_MODEL`，探测值为 `model:default`，实测全部触发 `model_fingerprint_switched`。仅核对本批 15 个宿主工作目录内助手消息的模型字段，418 条有效观测均为同一个 DeepSeek-Flash，未见不同实际模型。D9 缺少预先绑定，不追认。另有一次 JOIN_WARM 最慢单轮 126801.8 ms，越过 120 秒。修复仅涉及[本套件启动器](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/mip-agent.mjs)，缺省、默认及空白输入在读取凭据前退出。原始五组最慢单轮计时的组内中位数依次为 8847.3、30481.1、20599.5、58341.7、61061.0 ms，顺序见原件。未作为正确答复的性能样本。

[第二批 Claude Code 原始跑次](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/mip/agent5b.jsonl)单独取得追加 15 个合成样本的授权后执行，06:00:51–06:14:31，**BLOCKED**。同一候选、题组与客户端，固定为第一批实际模型 DeepSeek-Flash。33／33 轮指纹匹配，15 个计划样本、无追加替代样本，记录 179 个工具调用事件。3 个可核对，12 个为 `oracle_unverified`，不是错误答案计数。下表按原顺序列出每个旅程墙钟耗时和该组最长单轮，单位均为 ms。未验证的样本不计入成功延时分位。

| 场景／原题 | 正确／未知 | 工具调用事件 | 3 个旅程 | 最长单轮 |
|---|---|---|---|---|
| SIMPLE_WARM／QB-BIZ-01 | 3／0 | 22 | 26712.2、28003.7、9844.7 | 28003.7 |
| FOLLOW_WARM／QB-FOLLOW-01 | 0／3 | 30 | 25671.4、68644.9、31487.5 | 53409.6 |
| FOLLOW_REGION_WARM／QB-FOLLOW-02 | 0／3 | 25 | 44092.5、65910.5、44388.4 | 38027.5 |
| FOLLOW_JOIN_WARM／QB-FOLLOW-03 | 0／3 | 68 | 104653.4、100857.1、172274.1 | 119030.4 |
| JOIN_WARM／QB-JOIN-01 | 0／3 | 34 | 42988.5、27066.6、27666.8 | 42988.5 |

复核[原判定器](../../../../../../scripts/e2e/lib/mcp-inquiry-performance-chain-executor.mjs#L407)及[正式入口](../../../../../../scripts/e2e/run-mcp-inquiry-performance-formal.mjs#L181)。简单题有订单数和销售额两个明确真值。四道其余题均标注 independent-query。前两道需独立核对跨轮指标、月份及公式，第三道只有关联路径和会话约束，第四道没有提供期望标量。现有逐轮文本判定不能产生这些独立证据。不得通过替换问题、把工具成功当成正确答复或修改分母消除未知。再次外发同题前应先完成独立核对链，当前授权额度已用完。

### 冻结 R1 与完整冒烟

[原始两轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/r1-evidence/report.md)在单独身份和临时绑定目录运行，合法调用只访问 SQLite。05:45:55 首轮原脚本外层 90 秒超时，空集摘要断言有误。05:49:56 纠正后，六个冻结工具逐项成功，activeBindingId 正确，订单总数为 6，核对块 v1。三种访问 API 的尝试均被拒，业务出站为零。完整冒烟通过 13／19，7 个清单必需项均过。原始查询拒绝检查未通过，脚本 fatal，后 5 项缺少有效判定。首次撤回未完成，核对唯一差异并完成正式撤回。05:56:11 恢复原绑定摘要和预算，待发布清零。

[完整复跑与独立对照](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/r1-diagnosis/report.md)保留相同脚本与 gold。使用不同会话，仅令并发请求标识各异的诊断组耗时 9293 ms，通过 17／19。原始标识组耗时 130004 ms，**13／19 FAIL**，本轮没有 fatal。两组写形 SQL 均被 SQLite 只读模式拒绝，四种缺参均返回公开短码，和脚本的两项枚举要求不同。原组 9 个并发中有 7 个在约 122 秒后返回 RPC 错误，其后限额、元数据、归一化和读取源定义四项分别收到 `source_circuit_open`。标识对照中这四项通过。该对照不能单独确认问题归属或证明原脚本通过。06:07:30 复原，发布回执与空绑定清单已核对。

### 集成回归和测试时限

- C5 初轮 16 文件 220／222。admin-roles 的 P0 覆盖用例收到 401，预算重启 SC-04 超时。两文件复跑 80／81，前者未改动即恢复，后者再现。按默认时限分别单跑 `c452e1520` 与 C5，两者均为 7／8。仅诊断时放至 30 秒、逆序执行，C5 与基线均 8／8，SC-04 分别约 5.65 和 11.33 秒。本次结果不计默认时限通过。
- 增加大范围分页测试后 54／55，仍为同一预算用例。将测试代理模块加载、上游搭建及原绑定发布置于夹具准备阶段，保留两次代理启动、18 次调用、模块重置、全部重启归因断言与原测试 5 秒限额。并行负载期间首次 220／223，准备钩子超 10 秒，admin-roles、REQ-0294 各一条测试超 5 秒。无直接证据把全部超时归为同一原因。
- 05:58:39 原时限、单 worker 复跑通过 16 文件 223／223，40.34 秒。再加入撤权时点、可空列与未知水位 16 项，06:10:17 单 worker 通过 17 文件 239／239，63.66 秒。R1 观测器独立测试 4／4。复现命令在 `webui` 下运行，监听隔离测试端口。

```sh
node_modules/.bin/vitest run --maxWorkers=1 server/__tests__/api-source server/__tests__/{acl-preparation-port,req0252-tool-registry-step-a,req0252-canonical-cutover-step-b,req0200-auth-guard-order,admin-roles,role-save-resilience,agent-constraints-ac-p15,question-budget-scope-identity,req0294-role-save-and-reenable,ensure-system-formal-roles}.test.ts src/__tests__/api-source-ui.test.tsx
npm run typecheck
```

完整 TypeScript 检查通过。各轮均记录原有上限，未改产品执行时限。

### C5 普通模式负载与审计扩列复核

- 06:08:04 [首次全量](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/load-c5/load-all-1798351684447.json) 29／30。上游单次 2800 ms 正控在 2804 ms 返回 200，客户端在 3203 ms 收到 source_timeout。总时长包含上游接收以前的准备与读取后处理。其余边界、拒绝和恢复通过。
- 06:09:27 [时限复测](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/load-c5/load-deadlines-1798351767771.json) 4／5。单次正控恢复，累计阈内样本 8149 ms 超时，3 页各设置 2500 ms，上游在 0、2915、5572 ms 收到，第三页于 7826 ms 断开。
- 06:14:59–06:16:06 在本任务的宿主、MIP、拆分栈、编译与测试套件结束后[独立全量](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/load-c5/load-all-1798352099885.json) 30／30，同镜像、同参数、原上限。单次阈内与超限分别 2834、3039 ms，累计阈内与超限分别 7647、8131 ms。混跑时第九人 103 ms 被拒，取消后替补 94 ms，原库空载和混跑 1834／710 ms。未控制整机其他工作负载，不能将首败归咎于单一因素。
- [三轮交付记录](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/load-c5/audit-load-ordinary-1798352183582.json)共 111 个可观察追踪号，111 个发送次数、终态与两表记录相符，实际发送 151 次。校验只针对取得追踪号的响应，取消由上游测量和后续补位单独确认。未用审计通过覆盖两次功能超时。

### 复原与清场

06:16:44 前已按原项目和文件执行 Compose down，核对 `lucy0207`、`lucy0207gov`、`lucy0207-mip` 均无残留容器，三个命名卷仍存在。保留独立测试身份、脱敏原件与受限的本机测试资料。未使用客户实例。归档 E7 前台记录时只清理文末多余空行并更新该文件校验值，校验前摘要为 `52606f607fc39c95c4ea77377960034dd019525c095d7b05bb58d01d2ced3dd4`。归档的截图和逐次计时未变。

### 剩余工作和出口

1. 集成与性能负责人须先补齐原题独立查询及跨轮证据，再对齐可比较的主干与候选、基线、并发和负控，定位耗时变化。禁止继续依靠重复外发同一批题目消除无法判定项。
2. 兼容性负责人须在原 R1 条件下定位 RPC 延时与熔断，核实冻结测试与公共错误码的合同差异。保留两组请求编号的对照和数据库正控。
3. 执行与治理负责人按逐项表补齐剩余部署态子臂，包括投影损坏、授权生效边界、试查凭据对照、拆分导出及实际升级回退。普通模式与组件证据不能覆盖拆分模式。对交付未知记录保留人工核对路径，不恢复执行上游调用。
4. 全部必要子臂和关联判据有效后，修复项回到 S4.1 实测，按测试台结果判定 S5。本轮仍为 S4.2。没有发起发布或客户侧变更。
