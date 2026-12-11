# 0.41.1 补丁候选 Docker 复验

**PASS（REQ-0244 本机功能路径）**。REQ-0245 的并发写与缓存修复另以定向回归、完整 Required CI 和前台浏览器核验，未混入本报告的通过声明。

| 项目 | 实测 |
|---|---|
| 套件 | UAT-SUITE-HIVE-PARTITION-UPGRADE |
| 日期 | 2026-12-11（Asia/Shanghai） |
| 基线 | 正式 v0.41.0，ddfa1566da49406b8c936659bc7507e63fb44a40；仓库 Dockerfile 原生 arm64 构建 |
| 候选运行源码 | 03b782f7fd857f39682b785d920e71a18d8a2b2f；后续明细、缓存与并发写运行文件未变；另补 PostgreSQL demo 工具声明，数据库冒烟独立验证 |
| 镜像 | project-lucy:uat-0.41.1-expanded；sha256:6cd1d9cb89838479da875d074e48d940cb3fab5131dbc0795bc2696118a9a58e |
| 环境 | OrbStack、linux/arm64、隔离 Compose 项目 lucy-orc-uat；复用持久卷，无重灌 |
| 验证面 | 真实纯 MCP、受保护管理 API、Doris 独立黄金；不声明客户部署或全局性能通过 |

- Day-0 五项和最终 20 题全部通过；六类取全与 Doris 完整多重集、重复次数、NULL、列顺序一致。最大场景 15254×16，首批 10000，后续完整交付。
- 正式 0.41.0 旧镜像重现重复行丢失：Doris 1706 行、Lucy 1705 行；红证保留在 [base-raw.json](evidence/base-raw.json)。
- 同一卷升级前后配置、管理员、私有凭据及任务逻辑摘要一致；旧 Parquet 先取 1000 行，候选再取 706 行，1706 行完整多重集匹配。
- 身份上限、错误配置、宽行、类型、两级分区、权限收窄、文件/发布代变化、跨身份及重放、重启续取全部通过；合法窄投影和普通预览仍可用。
- 重启驱动此前仅等待 HTTP 200，曾过早发 MCP 请求；本次等待 data.ktxRuntime.ready=true 后再验，原失败保留在过程目录，不把驱动失败隐去。
- [候选绑定](evidence/candidate.json) 的七个明细运行文件与宿主一致；[补充指纹](evidence/expanded-runtime-fingerprint.json) 核对本轮新增运行修复。

证据按动作保存在 evidence/；golden-final.json 为最终黄金，state-before/after.json 为升级摘要，upgrade-start/resume.json 为旧任务续传，boundary-*.json 为拒绝与恢复。计时见 boundary-timing.json，为本机小样本，未据此建立规模性能结论。证据摘要在 SHA256SUMS。

REQ-0245 补充的 [真实并发写](evidence/concurrent-token-write.json) 与 [原 MCP 查询恢复](evidence/post-concurrent-query.json) 通过；首轮测试驱动的到期字段/DELETE 请求体不合同已保留红证后修正。前台 Agent 搜索、保存、刷新读回和备注恢复通过，有效页面保存计时 5440/5460ms，独立 API 保存 3459.67ms（不同动作，分列记录）。夹具漏 name 的搜索红证修正后复验通过；详见 foreground-browser.json、foreground-api-final.json 与 fixture-agent-names.json。会话 Compose down 已完成，保留5卷、无会话容器并恢复内核；见 cleanup-final.json。最终 PR 与 main 的15项日常检查、tag 的九项通用门禁均已通过；发布身份与跑次见机器台账。

## 发布闭口

最终 PR #72 的15项日常检查全部通过；整库797文件、9921项通过，保留既有1文件、5项跳过。合并提交 `7597e31a0d62c01178bbbbb567631e3f8c03eaa9` 的 [main 跑次48775124696](https://github.com/Forrest219/project-lucy/actions/runs/48775124696) 15项全部通过；同提交的 [tag 跑次48779053944](https://github.com/Forrest219/project-lucy/actions/runs/48779053944) 九项通用门禁全部通过。annotated tag 与 [正式 Release](https://github.com/Forrest219/project-lucy/releases/tag/v0.41.1) 已发布。Docker、前台计时、数据库冒烟及 CI 证据见测试台跑次与机器台账。客户制品链结果独立登记，不由 scoped Git 发布推导生产就绪。
