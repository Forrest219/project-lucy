# REQ-0207 · UAT-API-09 与 UAT-API-15 专项实测

2026-12-27，时间统一为 UTC。范围为真实 Public MCP、独立 HTTPS 合成上游、Owner 管理端与独立 SQLite 对照。各阶段单独验收。原 MIP 与真实 Agent 结论由主测试台登记。

## 环境

客户端使用 Node v22.20.0，在独占 QA 窗口执行。普通模式使用本机 lucy0207，拆分治理使用 lucy0207gov。控制口与产品网络隔离。测试仅保留脱敏身份别名、上游计数与时刻、发送页序、权限拒绝、追踪号、字节和客户端单调耗时。

- 普通首轮为 `15035f4d32dd322fc3c5fe3ae109e13346a6da02`。实测 lucy0207 的三服务基础镜像均为 `sha256:571f36dba834ef41710d755a251da1745ccb57c2fac4536a8c8cbe8b698afe03`。Lucy 限额 2 CPU、4 GiB，HTTPS 与 QA 容器未单设限额。Lucy 启动 04:52:56，HTTPS 04:54:45，QA 04:52:56。
- 候选 C4 对应 `8bfab388d464d1dcea957bdbe31f7b54bfdef7af` 与镜像 `sha256:dbaffd2533f16f4bbf0d679545b4a59a81a74cbfbefbeaa7f4e54f980c2f0a28`。只读核对两个 Compose 项目中六个容器，均使用此镜像。两栈均为 Lucy 2 CPU、4 GiB，独立 HTTPS 与 QA 容器无单独限额。普通栈 Lucy 于 05:10:09 启动，拆分栈于 05:12:20 启动。拆分栈先在普通模式预置 SQLite，启用 split 与 split-WAL 后建立测试身份和授权。拆分栈沿用 API 角色矩阵中的 East 身份，仅加载原凭据。
- C4 探针脚本提交 `880ec98d766bd4b0fba96c9adfad63fd454bccee`，集成提交 `6391349b9`，两棵工作树中的 load.mjs 完全一致，SHA-256 为 `3ebc43307c90c8ca106acac9de5f857ca300b4e26deb2d329ec82db634e432de`。两个栈使用的 client.mjs 摘要均为 `482514d35a8f3fa5bab3d899df32712375f31efdd5eab19933034fde1db0b75a`。

## 结果解读

- 普通首跑 04:59:44 先过 10 臂，05:00:00–05:00:04 遇管理端重载窗口。网关连续三次 HTTP 503，均未出站，校准未完成。清场后独占重跑，行、页、GET／POST、429、断连和输入与输出字节边界通过。结果字节按完整 MCP result 紧凑序列化计数，校准空文本基数为 1845 字节。增加单个 x 贡献 2 字节，换行贡献 5 字节，恰限样本实测 262144 字节，多 1 字节样本由相同固定开销推算，外部只收拒绝。上游解压边界独立计量为 1048576 与 1048577。
- 05:00:51 复跑 19／22 通过。单次超时实际 2999ms 断连，网关整次 3445ms，初版断言混用了单次与整次耗时。另两次累计测程均只到第一页，未达到目标压力。调整探针为单次看独立上游断连，累计须实到第三页，仍保留整次耗时上界。05:02:35 复测 5／5 通过。单次超限在 2971ms 断连，累计超限在 7961ms 断连，网关分别为 3106 与 8058ms。
- 旧候选的第六次本地限流可进入发送前审计。实际 HTTPS 仅收到五次。修复 `74fdbe419` 在配额通过后才登记发送，真正发包后才登记尝试。回归测试确认发包计数不随第六次拒绝增加，200ms 恢复后仅新增一次发送。
- C4 拆分治理 05:13:27–05:14:47 全部 30 臂通过。单次和累计超限分别在 2992ms、7983ms 观测到 HTTPS 断开。每连接两个主体并发翻三页，42ms 内实际发送五页，下一页在本地拒绝，补充后再发一次成功。普通同场景五页用时 41ms。
- C4 满载专项的 8 个慢请求来自四个连接，每连接两个主体。第 5 个连接额外的第 9 人无出站。确认其余 8 个仍在途后取消一个，在 7 个未结束时由原主体合法重新发起，故该混合窗口累计 9 个 HTTPS 请求，峰值仍为 8。SQLite 去重订单数核对为 6，核对块版本为 1。混跑仅单次空载与单次满载的功能计时，不推断统计分位。

| C4 模式 | SQLite 空载／满载 | 无权拒绝空载／满载 | Owner 读取空载／满载 | 满载第九人拒绝 | 取消至断连 | 替补 | 全释放后正控 |
|---|---|---|---|---|---|---|---|
| 拆分 | 749／806 | 44／27 | 38／17 | 26 | 47 | 71 | 45 |
| 普通 | 746／450 | 25／21 | 21／14 | 18 | 22 | 36 | 48 |

- C4 普通 05:15:54–05:16:58 全部 30 臂通过。单次和累计超限分别在 2991ms、7956ms 观测到 HTTPS 断开。两栈每套 30 臂含建号 1、行页字节及重试时限 22、容量 3、突发 1、取消 1 和混跑 2。功能探针完成后 QA 恢复 V1，清场由各栈负责人统一处理。

## 追踪号交叉核对

使用 `audit-load.mjs` 按探针采集的 C4 追踪号只读查询 `api_source_delivery` 和 `api_source_attempt`。每个追踪号恰有一条交付记录，校验终态、发送次数、实际尝试记录数以及两表字节累计值。次数以独立上游记录和分臂预期核对。HTTP 失败响应体未解码时，计数仅含实际解码字节。客户端主动取消的请求不会收到终态追踪号，取消本身只凭上游断开与槽位回收核对。没有把这些样本计入审计通过数。

| C4 模式 | 实测 | 交付追踪号 | 发包次数 | 审计原件 |
|---|---|---|---|---|
| 拆分 | 05:15:46 | 53／53 | 71 | audit-load-split-1798348546732.json |
| 普通 | 05:17:06 | 53／53 | 71 | audit-load-default-1798348626688.json |

突发臂每套两张交付记录共 5 次发送，完整的一方 3 次，本地限流的一方 2 次，第六次没有误记为出站。额外的第九人被拒时，两表发包次数均为 0。

## 跑次与首败

| 模式 | 产品候选 | 阶段 | 开始–结束 | PASS／执行 | 失败或阻断 | 复原 | 脱敏原件 |
|---|---|---|---|---|---|---|---|
| default | 15035f4d3 | prepare | 04:56:10.043–04:56:31.130 | 1／1 | — | 未改模式 | load-prepare-1798347370042.json |
| default | 15035f4d3 | limits | 04:59:44.071–05:00:04.089 | 10／13 | throttle_no_retry、disconnect、calibrate_bytes、check:missing_calibration | V1 | load-limits-1798347584071.json |
| default | 15035f4d3 | limits | 05:00:51.417–05:01:49.003 | 19／22 | single_over_3s、cumulative_inside_8s、cumulative_over_8s | V1 | load-limits-1798347651417.json |
| default | 15035f4d3 | capacity | 05:01:55.382–05:02:05.666 | 3／3 | — | V1 | load-capacity-1798347715382.json |
| default | 15035f4d3 | rate | 05:02:32.536–05:02:34.506 | 1／1 | — | V1 | load-rate-1798347752536.json |
| default | 15035f4d3 | cancel | 05:02:34.549–05:02:35.932 | 1／1 | — | V1 | load-cancel-1798347754549.json |
| default | 15035f4d3 | deadlines | 05:02:35.975–05:03:03.033 | 5／5 | — | V1 | load-deadlines-1798347755975.json |
| split | 8bfab388d | prepare | 05:13:27.973–05:13:45.025 | 1／1 | — | 未改模式 | load-prepare-1798348407973.json |
| split | 8bfab388d | mixed | 05:13:45.061–05:13:49.575 | 2／2 | — | V1 | load-mixed-1798348425061.json |
| split | 8bfab388d | capacity | 05:13:49.608–05:13:59.354 | 3／3 | — | V1 | load-capacity-1798348429608.json |
| split | 8bfab388d | rate | 05:13:59.404–05:14:01.005 | 1／1 | — | V1 | load-rate-1798348439404.json |
| split | 8bfab388d | cancel | 05:14:01.035–05:14:02.314 | 1／1 | — | V1 | load-cancel-1798348441035.json |
| split | 8bfab388d | limits | 05:14:02.343–05:14:47.405 | 22／22 | — | V1 | load-limits-1798348442343.json |
| default | 8bfab388d | prepare | 05:15:54.001–05:15:56.066 | 1／1 | — | 未改模式 | load-prepare-1798348554001.json |
| default | 8bfab388d | mixed | 05:15:56.096–05:16:00.271 | 2／2 | — | V1 | load-mixed-1798348556096.json |
| default | 8bfab388d | capacity | 05:16:00.308–05:16:10.171 | 3／3 | — | V1 | load-capacity-1798348560308.json |
| default | 8bfab388d | rate | 05:16:10.205–05:16:11.774 | 1／1 | — | V1 | load-rate-1798348570205.json |
| default | 8bfab388d | cancel | 05:16:11.814–05:16:13.101 | 1／1 | — | V1 | load-cancel-1798348571814.json |
| default | 8bfab388d | limits | 05:16:13.139–05:16:58.662 | 22／22 | — | V1 | load-limits-1798348573139.json |

## 复现条件

从各候选对应的集成工作树准备专用 Compose 服务，按 scripts/uat/api-source-mcp/README.md 建好原有 SQLite 对照和权限。需先验证订单去重计数为 6、核对块版本为 1。同一 QA 环境不得交叉改模式。轻量档下每套开一条隔离窗口，阶段间等待令牌恢复。

在执行器工作树运行以下命令，环境变量 LUCY_0207_UAT_ROOT 指向实际栈对应工作树。设置 LUCY_0207_CANDIDATE 为实际候选，LUCY_0207_DEPLOYMENT 为 default 或 split。拆分栈另设 LUCY_API_UAT_GOVERNANCE=1。所有凭据由栈自带 client.mjs 直接读取原位置。

```sh
node scripts/uat/api-source-mcp/load.mjs prepare
node scripts/uat/api-source-mcp/load.mjs capacity
node scripts/uat/api-source-mcp/load.mjs rate
node scripts/uat/api-source-mcp/load.mjs cancel
node scripts/uat/api-source-mcp/load.mjs limits
node scripts/uat/api-source-mcp/load.mjs mixed
```

单项重测使用 deadlines。首轮 prepare 建 16 个主体，限流对照另用已授同权的 apicatalog。后续 prepare 新增专用 apirateload，共 17 个主体。五个压力连接各三个主体。

## 逐臂观测

时间单位为 ms。出站顺序按合成上游观察，受控拒绝除匹配错误码外，还须无业务行与核对块。满载恢复后额外正控需单独成交。

### default · 15035f4d3 · limits · 04:59:44.071

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| rows_500 | PASS | 500 行，结果 14560 B | 3／1 | 1/2/3 | 200/200/200 | 8191/8299/4199 | 1220 |
| rows_501 | PASS | incomplete_result | 3／1 | 1/2/3 | 200/200/200 | 8191/8299/4240 | 407 |
| pages_3 | PASS | 3 行，结果 1842 B | 3／1 | 1/2/3 | 200/200/200 | 138/138/138 | 230 |
| pages_4 | PASS | incomplete_result | 3／1 | 1/2/3 | 200/200/200 | 138/138/138 | 208 |
| cursor_loop | PASS | incomplete_result | 2／1 | 1/2 | 200/200 | 138/138 | 385 |
| snapshot_changed | PASS | incomplete_result | 2／1 | 1/2 | 200/200 | 138/143 | 345 |
| missing_page | PASS | incomplete_result | 1／1 | 1 | 200 | 126 | 224 |
| late_failure | PASS | source_error | 3／1 | 1/2/2 | 200/503/503 | 138/—/— | 267 |
| get_503_retries_once | PASS | 3 行，结果 1842 B | 4／1 | 1/1/2/3 | 503/200/200/200 | —/138/138/138 | 1271 |
| post_no_retry | PASS | source_error | 1／1 | 1 | 503 | — | 1274 |
| throttle_no_retry | FAIL | tools/call http 503 check:request_accounting | 0／0 | — | — | — | 37 |
| disconnect | FAIL | tools/call http 503 check:request_accounting | 0／0 | — | — | — | 7 |
| calibrate_bytes | FAIL | tools/call http 503 check:request_accounting | 0／0 | — | — | — | 14 |

### default · 15035f4d3 · limits · 05:00:51.417

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| rows_500 | PASS | 500 行，结果 14560 B | 3／1 | 1/2/3 | 200/200/200 | 8191/8299/4199 | 1402 |
| rows_501 | PASS | incomplete_result | 3／1 | 1/2/3 | 200/200/200 | 8191/8299/4240 | 1162 |
| pages_3 | PASS | 3 行，结果 1842 B | 3／1 | 1/2/3 | 200/200/200 | 138/138/138 | 1388 |
| pages_4 | PASS | incomplete_result | 3／1 | 1/2/3 | 200/200/200 | 138/138/138 | 346 |
| cursor_loop | PASS | incomplete_result | 2／1 | 1/2 | 200/200 | 138/138 | 268 |
| snapshot_changed | PASS | incomplete_result | 2／1 | 1/2 | 200/200 | 138/143 | 283 |
| missing_page | PASS | incomplete_result | 1／1 | 1 | 200 | 126 | 187 |
| late_failure | PASS | source_error | 3／1 | 1/2/2 | 200/503/503 | 138/—/— | 671 |
| get_503_retries_once | PASS | 3 行，结果 1842 B | 4／1 | 1/1/2/3 | 503/200/200/200 | —/138/138/138 | 474 |
| post_no_retry | PASS | source_error | 1／1 | 1 | 503 | — | 254 |
| throttle_no_retry | PASS | source_busy | 1／1 | 1 | 429 | — | 259 |
| disconnect | PASS | source_error | 1／1 | 1 | disconnected | — | 240 |
| calibrate_bytes | PASS | 1 行，结果 1845 B | 1／1 | 1 | 200 | 151 | 1775 |
| decoded_1048576 | PASS | 1 行，结果 1845 B | 1／1 | 1 | 200 | 1048576 | 251 |
| result_262144 | PASS | 1 行，结果 262144 B | 1／1 | 1 | 200 | 130286 | 256 |
| decoded_1048577 | PASS | incomplete_result | 1／1 | 1 | 200 | 1048577 | 594 |
| result_262145 | PASS | incomplete_result | 1／1 | 1 | 200 | 130287 | 1453 |
| single_inside_3s | PASS | 1 行，结果 1798 B | 1／1 | 1 | 200 | 138 | 2984 |
| single_over_3s | FAIL | source_timeout check:attempt_timeout | 1／1 | 1 | disconnected | — | 3445 |
| cumulative_inside_8s | FAIL | source_timeout check:request_accounting | 1／1 | 1 | 200 | 138 | 9255 |
| cumulative_over_8s | FAIL | source_timeout check:request_accounting | 1／1 | 1 | 200 | 138 | 3997 |
| recover | PASS | 1 行，结果 1798 B | 1／1 | 1 | 200 | 138 | 334 |

### default · 15035f4d3 · capacity · 05:01:55.382

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| subject_1 | PASS | 额外 source_busy 26，恢复 81 | 1／1 | 1 | 200 | 306 | 2076 |
| connection_2 | PASS | 额外 source_busy 22，恢复 76 | 2／2 | 1/1 | 200/200 | 306/306 | 2125、2078 |
| global_8 | PASS | 额外 source_busy 28，恢复 157 | 8／8 | 1/1/1/1/1/1/1/1 | 200/200/200/200/200/200/200/200 | 306/306/306/306/306/306/306/306 | 2273、2184、2256、2290、2357、2357、2383、2314 |

### default · 15035f4d3 · rate · 05:02:32.536

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| connection_token_bucket | PASS | 5 次突发窗口 105，success / source_busy，恢复 51 | 5／1 | 1/1/2/2/3 | 200/200/200/200/200 | 234/234/232/232/231 | 411 |

### default · 15035f4d3 · cancel · 05:02:34.549

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| disconnect_releases_slot | PASS | 取消至断开 45，恢复 86 | 1／1 | 1 | disconnected | — | 45 |

### default · 15035f4d3 · deadlines · 05:02:35.975

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| single_inside_3s | PASS | 1 行，结果 1798 B | 1／1 | 1 | 200 | 138 | 2861 |
| single_over_3s | PASS | source_timeout | 1／1 | 1 | disconnected | — | 3106 |
| cumulative_inside_8s | PASS | 3 行，结果 1842 B | 3／1 | 1/2/3 | 200/200/200 | 138/138/138 | 7685 |
| cumulative_over_8s | PASS | source_timeout | 3／1 | 1/2/3 | 200/200/disconnected | 138/138/— | 8058 |
| recover | PASS | 1 行，结果 1798 B | 1／1 | 1 | 200 | 138 | 84 |

### split · 8bfab388d · mixed · 05:13:45.061

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| mixed_unloaded | PASS |  SQLite 通过 749，无权拒绝通过 44，Owner 读取通过 38 | — | — | — | — | — |
| global_8_mixed | PASS | 额外 source_busy 26，恢复 45，取消至断开 47，替补 71，仍在途 7，SQLite 通过 806，无权拒绝通过 27，Owner 读取通过 17 | 9／8 | 1/1/1/1/1/1/1/1/1 | disconnected/200/200/200/200/200/200/200/200 | —/306/306/306/306/306/306/306/306 | 2373、2373、2356、2293、2325、2323、2338 |

### split · 8bfab388d · capacity · 05:13:49.608

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| subject_1 | PASS | 额外 source_busy 13，恢复 42 | 1／1 | 1 | 200 | 306 | 2055 |
| connection_2 | PASS | 额外 source_busy 22，恢复 32 | 2／2 | 1/1 | 200/200 | 306/306 | 2098、2090 |
| global_8 | PASS | 额外 source_busy 10，恢复 33 | 8／8 | 1/1/1/1/1/1/1/1 | 200/200/200/200/200/200/200/200 | 306/306/306/306/306/306/306/306 | 2127、2175、2175、2172、2145、2173、2143、2173 |

### split · 8bfab388d · rate · 05:13:59.404

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| connection_token_bucket | PASS | 5 次突发窗口 42，source_busy / success，恢复 35 | 5／1 | 1/1/2/2/3 | 200/200/200/200/200 | 234/234/232/232/231 | 140 |

### split · 8bfab388d · cancel · 05:14:01.035

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| disconnect_releases_slot | PASS | 取消至断开 23，恢复 41 | 1／1 | 1 | disconnected | — | 64 |

### split · 8bfab388d · limits · 05:14:02.343

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| rows_500 | PASS | 500 行，结果 14560 B | 3／1 | 1/2/3 | 200/200/200 | 8191/8299/4199 | 60 |
| rows_501 | PASS | incomplete_result | 3／1 | 1/2/3 | 200/200/200 | 8191/8299/4240 | 52 |
| pages_3 | PASS | 3 行，结果 1842 B | 3／1 | 1/2/3 | 200/200/200 | 138/138/138 | 62 |
| pages_4 | PASS | incomplete_result | 3／1 | 1/2/3 | 200/200/200 | 138/138/138 | 72 |
| cursor_loop | PASS | incomplete_result | 2／1 | 1/2 | 200/200 | 138/138 | 57 |
| snapshot_changed | PASS | incomplete_result | 2／1 | 1/2 | 200/200 | 138/143 | 59 |
| missing_page | PASS | incomplete_result | 1／1 | 1 | 200 | 126 | 36 |
| late_failure | PASS | source_error | 3／1 | 1/2/2 | 200/503/503 | 138/—/— | 134 |
| get_503_retries_once | PASS | 3 行，结果 1842 B | 4／1 | 1/1/2/3 | 503/200/200/200 | —/138/138/138 | 131 |
| post_no_retry | PASS | source_error | 1／1 | 1 | 503 | — | 36 |
| throttle_no_retry | PASS | source_busy | 1／1 | 1 | 429 | — | 46 |
| disconnect | PASS | source_error | 1／1 | 1 | disconnected | — | 42 |
| calibrate_bytes | PASS | 1 行，结果 1845 B | 1／1 | 1 | 200 | 151 | 39 |
| decoded_1048576 | PASS | 1 行，结果 1845 B | 1／1 | 1 | 200 | 1048576 | 43 |
| result_262144 | PASS | 1 行，结果 262144 B | 1／1 | 1 | 200 | 130286 | 50 |
| decoded_1048577 | PASS | incomplete_result | 1／1 | 1 | 200 | 1048577 | 50 |
| result_262145 | PASS | incomplete_result | 1／1 | 1 | 200 | 130287 | 39 |
| single_inside_3s | PASS | 1 行，结果 1798 B | 1／1 | 1 | 200 | 138 | 2844 |
| single_over_3s | PASS | source_timeout | 1／1 | 1 | disconnected | — | 3023 |
| cumulative_inside_8s | PASS | 3 行，结果 1842 B | 3／1 | 1/2/3 | 200/200/200 | 138/138/138 | 7610 |
| cumulative_over_8s | PASS | source_timeout | 3／1 | 1/2/3 | 200/200/disconnected | 138/138/— | 8024 |
| recover | PASS | 1 行，结果 1798 B | 1／1 | 1 | 200 | 138 | 51 |

### default · 8bfab388d · mixed · 05:15:56.096

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| mixed_unloaded | PASS |  SQLite 通过 746，无权拒绝通过 25，Owner 读取通过 21 | — | — | — | — | — |
| global_8_mixed | PASS | 额外 source_busy 18，恢复 48，取消至断开 22，替补 36，仍在途 7，SQLite 通过 450，无权拒绝通过 21，Owner 读取通过 14 | 9／8 | 1/1/1/1/1/1/1/1/1 | 200/200/200/disconnected/200/200/200/200/200 | 306/306/306/—/306/306/306/306/306 | 2181、2159、2158、2210、2133、2209、2210 |

### default · 8bfab388d · capacity · 05:16:00.308

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| subject_1 | PASS | 额外 source_busy 20，恢复 37 | 1／1 | 1 | 200 | 306 | 2044 |
| connection_2 | PASS | 额外 source_busy 23，恢复 61 | 2／2 | 1/1 | 200/200 | 306/306 | 2083、2067 |
| global_8 | PASS | 额外 source_busy 24，恢复 44 | 8／8 | 1/1/1/1/1/1/1/1 | 200/200/200/200/200/200/200/200 | 306/306/306/306/306/306/306/306 | 2207、2298、2248、2249、2296、2263、2297、2216 |

### default · 8bfab388d · rate · 05:16:10.205

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| connection_token_bucket | PASS | 5 次突发窗口 41，source_busy / success，恢复 58 | 5／1 | 1/1/2/2/3 | 200/200/200/200/200 | 234/234/232/232/231 | 119 |

### default · 8bfab388d · cancel · 05:16:11.814

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| disconnect_releases_slot | PASS | 取消至断开 5，恢复 48 | 1／1 | 1 | disconnected | — | 49 |

### default · 8bfab388d · limits · 05:16:13.139

| 臂 | 判定 | 结果与恢复 | 上游实发／峰值 | 页序 | HTTP | 上游解压字节 | 端到端 |
|---|---|---|---|---|---|---|---|
| rows_500 | PASS | 500 行，结果 14560 B | 3／1 | 1/2/3 | 200/200/200 | 8191/8299/4199 | 90 |
| rows_501 | PASS | incomplete_result | 3／1 | 1/2/3 | 200/200/200 | 8191/8299/4240 | 61 |
| pages_3 | PASS | 3 行，结果 1842 B | 3／1 | 1/2/3 | 200/200/200 | 138/138/138 | 118 |
| pages_4 | PASS | incomplete_result | 3／1 | 1/2/3 | 200/200/200 | 138/138/138 | 53 |
| cursor_loop | PASS | incomplete_result | 2／1 | 1/2 | 200/200 | 138/138 | 74 |
| snapshot_changed | PASS | incomplete_result | 2／1 | 1/2 | 200/200 | 138/143 | 94 |
| missing_page | PASS | incomplete_result | 1／1 | 1 | 200 | 126 | 69 |
| late_failure | PASS | source_error | 3／1 | 1/2/2 | 200/503/503 | 138/—/— | 139 |
| get_503_retries_once | PASS | 3 行，结果 1842 B | 4／1 | 1/1/2/3 | 503/200/200/200 | —/138/138/138 | 142 |
| post_no_retry | PASS | source_error | 1／1 | 1 | 503 | — | 51 |
| throttle_no_retry | PASS | source_busy | 1／1 | 1 | 429 | — | 44 |
| disconnect | PASS | source_error | 1／1 | 1 | disconnected | — | 57 |
| calibrate_bytes | PASS | 1 行，结果 1845 B | 1／1 | 1 | 200 | 151 | 55 |
| decoded_1048576 | PASS | 1 行，结果 1845 B | 1／1 | 1 | 200 | 1048576 | 80 |
| result_262144 | PASS | 1 行，结果 262144 B | 1／1 | 1 | 200 | 130286 | 72 |
| decoded_1048577 | PASS | incomplete_result | 1／1 | 1 | 200 | 1048577 | 58 |
| result_262145 | PASS | incomplete_result | 1／1 | 1 | 200 | 130287 | 63 |
| single_inside_3s | PASS | 1 行，结果 1798 B | 1／1 | 1 | 200 | 138 | 2867 |
| single_over_3s | PASS | source_timeout | 1／1 | 1 | disconnected | — | 3073 |
| cumulative_inside_8s | PASS | 3 行，结果 1842 B | 3／1 | 1/2/3 | 200/200/200 | 138/138/138 | 7640 |
| cumulative_over_8s | PASS | source_timeout | 3／1 | 1/2/3 | 200/200/disconnected | 138/138/— | 8031 |
| recover | PASS | 1 行，结果 1798 B | 1／1 | 1 | 200 | 138 | 46 |

## 复核

各 JSON 文件、汇总和审计查询脚本的 SHA-256 清单见 load-sums.txt。脚本提交与集成客户端提交分列，候选字段记录运行版本。

在对应候选仍在运行且原审计库可用时，可将 audit-load.mjs 置于脱敏 JSON 文件同一目录，从仓库根目录运行。参数依次为 default 或 split、候选短提交号 8bfab388d。仅复核已采集的追踪号，不会重新向上游发请求。
