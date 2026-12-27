# REQ-0330 工作台隔离实测

2026-12-27 上海时间。**WB-01–06 功能合同 PASS**。基线存在页面成功、并发问数 503 的反例。首候选仍有自动校验卡顿。最终候选在约定负载内，两个前台场景和一次并发问数共 222 次探针全部通过。小夹具另有 24 次。结论限本机，未升级腾讯云，未覆盖所有页面实测、长时间浸泡或生产归因。

## 环境

| 对照 | Git | 本机镜像 ID |
|---|---|---|
| ref，产品与 7dcf0af45 相同 | 3e16bdedc2e281e0f8b0bf57818b3e7428796a85 | sha256:43228b6bd786c7be1cc57ded7f9da57e67075c16de56ccd216f42736202435f5 |
| cand，已隔离 GET | 920840f503be171a3728bd0107eebfced78194d6 | sha256:6fbf24c5147f9ba423e024595525a41b4af8bb0ad211d1ae86c8330637725067 |
| final，追加同页 POST 修复 | af7daa44f16aca05d1d2ddb189afd44331d4994f | sha256:36a9bc33d576010826976c7d520abf0ffbea3f361016477ab720c26f86af6360 |

- 本机 Docker Compose demo 三个独立项目与新卷，逐一运行。Lucy 限 2 CPU / 4 GiB，绑定回环。沿用本机已有依赖层，核对锁文件和 Dockerfile。候选构建拉取镜像遇到 403 后，使用本机 ref 层，清理 WebUI 运行源码和构建目录、脚本后重拷和编译，重写 BUILD_REVISION。每次读 readyz 核对 gitSha 和 KTX。未走正式出包链。三项目均已 down 保卷。
- 专用 owner 登录，匿名读预期 401。先测原始模板，再运行 scripts/uat/req0330-fixture.mjs 的 seedManifests，按消费快照在新卷建立第 1 代可信基线，共 19 文件，含两份各 6,748,186 字节清单。先测并发问数、再测空页，最后 addWikiChange 新增 1 个 Wiki 文件。基线出现替换后仅补测空页。每样本测一次，不能据此推断分位耗时。
- [原始探针](final-large.json)按每轮完成后 250 ms 发下一组三路并发，覆盖响应后末拍。检查 livez、readyz、health 的 HTTP 200 和业务 ok，后两者还要求 status=ok 且 KTX 就绪。每次上限 1800 ms。最终大清单三个场景分别有 27、18、18 组完整落入 GET 执行窗口。最大探针耗时 128.8 ms。心跳 PID、启动时间、运行标识摘要、generation=1 全部一致。

## 前台浏览器与 API 计时

Chrome 有头前台新上下文，页面为 /publish/workbench。检查前台焦点和可见性，以导航到空状态或 Wiki 分组与待同步数可见为页面计时，另测 GET /api/diff 至 JSON 完整读取。持续检查页面异常和可见错误，非空最终样本再核对 POST /api/validate-changed 成功、摘要相同、表结果为空。单位 ms。

| 样本 | 前台 | GET API | 自动校验 | 探针失败 / 总数 |
|---|---:|---:|---:|---:|
| [ref 空](ref-ui.json) | 5541.1 | 5337.7 | — | 6 / 27 |
| [cand 空](cand-empty.json) | 7914.0 | 7610.0 | — | 0 / 102 |
| [cand Wiki](cand-wiki.json) | 6003.2 | 5844.8 | 停顿 2834，非请求总耗时 | 3 / 78 |
| [final 空](final-empty.json) | 4842.1 | 4666.0 | — | 0 / 66 |
| [final Wiki](final-wiki.json) | 4806.2 | 4679.9 | 26.0 | 0 / 66 |

最终 Wiki 样本的标准计时记录，API 列为 GET。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 4806.2 ms | 4679.9 ms |

## 纯 MCP 计时与独立真值

MIP local。同一 demo_agent 经 MCP Proxy 初始化、发现工具后调用一次 data_query_run，demo-mysql 上选择 superstore_orders.order_count，无过滤。同步发起 GET /api/diff 和 GET /api/project。独立 MySQL 执行 SELECT COUNT(DISTINCT order_id) FROM superstore_orders 得到 [1000](final-truth.txt)，断言工具无错误且仅一行，首列匹配。计时从发送至读完，不含登录、签发和初始化。

| 样本 | diff ms | 工具 ms | 结果 | 管理读 ms |
|---|---:|---:|---|---:|
| [ref 小](ref-mcp1.json) | 73.9 | 1841.9 | 1000 | 17 |
| [ref 大](ref-large.json) | 7661.9 | 11855.9 | 503 SERVICE_DRAINING | 11.1 |
| [cand 大](cand-large.json) | 16575.4 | 17289.9 | 1000 | 20.8 |
| [final 小](final-small.json) | 202.8 | 1544.0 | 1000 | 12.5 |
| [final 大](final-large.json) | 7139.1 | 7476.8 | 1000 | 7.0 |

| 证据项 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---:|---:|
| MCP 计时 | 大清单并发订单计数，对照 503 失败，候选成功 | 11855.9 ms | 7476.8 ms |
| MCP 计时 | 小夹具同输入，双方成功 | 1841.9 ms | 1544.0 ms |

大清单 final 的问数与 diff 重叠约 7.1 秒，三请求共同重叠 7 ms。签发测试凭据另耗 4631.8 ms。小夹具 GET 比基线慢 128.9 ms。隔离有启动开销，问数与页面仍需数秒。可用性通过不能推出所有负载下已足够快。

## 保留失败与日志核对

- [ref](ref-final.txt) 同时有两请求在途时停顿 3530 ms，最久在途为 /mcp，随后 WebUI 退出换代。26/66 探针失败，关闭会话、撤销、登出均首败。重登后[补撤销](ref-clean.json)本次令牌 1 项，剩余 0，原会话登出未证实。新进程单独测空页仍有 /api/diff 停顿 2173 ms。并发样本不能单独判明每一毫秒由谁消耗。
- [cand](cand-post.txt) 在 03:53:30.479 UTC 仅 /api/validate-changed 在途，停顿 2834 ms。故增加同页自动校验修复及负控。
- [final](final-status.txt) 无 confirmed_stall 和进程替换。[唯一 503](final-http5xx.txt) 为启动轮询 GET /api/readyz，04:01:38.169 UTC，早于 [04:01:40.304 的初始化](final-init.json)。业务验收期间无 5xx，问数会话和临时令牌已回收。

## WB-01–06 判定与可复核入口

| 用例 | 实测与判据 | 结果 |
|---|---|---|
| WB-01 | final-init、后续样本匿名 401，合法 owner 读成功。publish-impact-client.test.ts 验准入早于占槽。 | PASS |
| WB-02 | 前台 0/1 变更、基线代次与摘要、非默认根、表身份、证据、域、坏清单及真实 overlay 校验。额外在第一份大清单把首列 int 改为 float，[隔离 HTTP](manifest.json) 返回 1 个文件、1 表 req0330a.s.a0、差异字符串长 7,066,840，5086.4 ms，最大额外延迟 67.3 ms。 | PASS |
| WB-03 | 测试覆盖 429、409、422、503、504，断开和排空，子进程异常、迟到回复、槽位归还与重试。未模拟内核永久挂起或真实内存耗尽。 | PASS |
| WB-04 | 上述纯 MCP、管理读并发及进程连续性，最终三种大清单场景 222/222 探针。 | PASS |
| WB-05 | 两个真实前台均小于 60 s。CI 等价本地实跑、负控与末拍见下。 | PASS |
| WB-06 | [静态盘点](../../../../../../reviews/2026-12-27-req0330-blocking-audit.md)、[主审复核](../../../../../../reviews/2026-12-27-req0330-cr.md)和最终重扫。 | PASS |

开发模式 HTTP 使用临时项目，未启用生产鉴权和 KTX。执行 webui/node_modules/.bin/tsx scripts/uat/req0330-workbench.mjs。[旧 GET 负控](ci-before.json) 两次 200，额外延迟 1820.7、2183.8 ms。[只修 GET 的负控](ci-auto-before.json) 自动校验 200，额外延迟 2432.0 ms。均不符合 <500 ms 门槛。[最终实跑](req0330-workbench.json) 空、Wiki、自动校验耗时 3532.3、3371.3、4.3 ms，最大额外延迟分别 4.2、2.6、0.3 ms。短 POST 不足一轮时检查前后包围和并发尝试。运行标识未变化。[原门禁](event-loop-relief-perf.json) SC-13/14 通过，livez 7468 次，p99 13 ms，最大 19 ms。

工作流合同首跑 99/100，两项新增测试未登记。补齐 registry 和 CI 后 100/100，审计及门禁负控 9/9。WebUI typecheck 通过，16 组 Vitest 185/185。开发中独跑一次首个冷请求超过 Vitest 5 s，未放宽超时，后续分组与最终回归通过。运行代码为 af7daa44f，后续 17a15b65d 只改测试、注册和接线。未运行远端 Actions 或全仓全部用例。

本次复核使用 [校验和](SHA256SUMS) 固定脱敏样本，不含口令、会话、SQL 正文或生产清单。原始计时 start/end 为各脚本进程内相对时间，不能跨文件相减。
