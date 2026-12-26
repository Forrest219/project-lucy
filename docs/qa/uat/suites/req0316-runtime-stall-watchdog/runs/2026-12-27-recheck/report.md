# REQ-0316 · 运行时止血复验

2026-12-27 · S4.1 / **BLOCKED**。SC-04 真实目录证明仍缺，普通查询走严格校验。运行代码冻结在 `7b77db53f407f046a04ec12ec0b91cf9d77f8e64`。本地 arm64 镜像 ID 为 `sha256:2a573a40601396dd66b37f588f1f2d7ae58fb8c44c0d739ce64ca1163932cf3d`，接口报告 gitDirty=false，版本字段沿用 0.44.2。独立构建只用于开发验收。目标补丁版本为 v0.44.3，未出包、部署或放行。

## 复验设计

- #254 原头 `a8d1e3869` 与 #221 合入后的 main 在 MCP 响应清理处有冲突。保留较晚的治理快照绑定，使用统一析构。本地最初合并 `662118d79` 与后来合入 #254 的主干 `efbd44c94` 文件树均为 `4ea87b1a3ec50380805899755e199732c2f776fd`。最终接入该主干前后 tree 不变。
- 使用 `deploy/compose/docker-compose.sqlite-demo.yml`，每栈单独项目与数据卷，2 CPU、4 GiB、回环端口，`LUCY_OPS_STEP_UAT=1`，`LUCY_TRACE_PURGE_SAMPLE_RATE=1`。先核镜像和 BUILD_REVISION，按 SQLite smoke 步骤以合成 owner 初始化连接、Manifest、orders/people overlay 和 OPEN 代次。MCP 使用合成 demo_agent。旧库首次启动前写入 513 个 1 MiB 的 zeroblob，模式 0。对照卷从空库启动。
- 按顺序运行 `scripts/uat/run-req0316-circuit-breaker.mjs` 和 `scripts/uat/run-req0316-runtime-stall.mjs`，熔断、冻结和正向混部分栈。以每个容器的真实进程代际核对连续性，未向共享实例注入故障。证据时间为 UTC，文件夹按上海日期。部分窗口开始时宿主负载超过 10 核，见原始计时，不能外推容量。
- [Day-0 数据](day0.json) · [熔断负控](cb3.json) · [强制升级观测](extra3.json) · [对照卷](control.json) · [镜像 ID](images.json)

## Day-0

| 用例 | 结论 | 实测 |
|---|---|---|
| R0 | PASS | 三探针与版本核验、纯 MCP、前后进程与未清洁退出核验通过 |
| 01 | PASS | 进入冷却，注入冻结 7,640 ms，恢复额外 31 ms。观测不可用共 7,671 ms，未发生 TERM 或 KILL。PID 336 和 processRunId 不变，恢复后管理读、合法 MCP 均成功 |
| 02 | PASS | 首次启动单列，替换代次 2、3、4 独立失败，计数 1、2、3，单次熔断。首次故障到熔断 6,062 ms，6,266 ms 后以 78 退出，保卷清场 |
| 03 | PASS | 存量库 539,353,088 字节，50,000 条旧 trace，实际清理 200 条，剩余 49,800 条由夹具回收，残留 0。90 个探针均 200，P99 19 ms，服务端事件循环最大 30.278 ms，无 dbstat 热路径全扫迹象。从启动至采样结束仅一次告警，24 小时边界由单测覆盖 |
| 04 | BLOCKED | 新增 500 角色，真实提交共 501 条策略，ACK、版本与清场通过。编译最大同步切片 8.1 ms，livez P99 6.043 ms，代次一致。普通查询正确，verifierAvailable=false，缓存命中率 null。独占托管、真实 100 req/s 命中率、恢复后失效与撤权链路仍缺证 |
| 05 | PASS | 两轮各 100 路同时打开 SSE，200 次主动断连均有独立操作号匹配服务端记录，无早退，100 个临时会话全部删除。5.62 ms 内 5 次触发，1 个采集子进程、4 个有效忙响应。协作超时子进程 8801 收 TERM 后退出。另暂停诊断子进程 12832，读 /proc 的待处理 TERM 位，2,992 ms 时仍挂起，3,000 ms 时已退出，同 PID 有 KILL 升级及退出日志，恢复采集与探活均 200。逐响应监听器峰值 1 由真实 HTTP 集成测试验证 |
| 06 | PASS | 内置兜底长度 291，20 次 GET 404 计数增量 20，10 次正常调用计入业务 10。相同身份及目录查询各 5 次，基线中位/P95 为 18.2/23.1 ms，候选为 14.4/24.2 ms。仅作局部对照 |
| 07 | PASS | 给角色加表、加工具均 200，回读确认，写入前后纯 MCP 正确，KTX 存活且 WebUI 同代，测试角色清理成功 |

[独立模式 2 对照](control.json) 的分臂判定 modeVerdict=PASS。探活 P99 30 ms，事件循环最大 30.9 ms，告警 0。该文件的整体 BLOCKED 用于防止对照单独替代存量模式 0。

## 混部

**PASS，保留 28 次策略降级告警**。[混部报告](soak.json) · [哨兵](sentinel.json) · [逐次采样](sentinel-events.json) · [补采与恢复](health-window.json)

以 `scripts/uat/run-req0316-soak.mjs` 运行 900,680 ms 有效负载。50 个独立 worker 按 4 秒周期、80 ms 间隔错峰，5 路查询、15 路目录、30 路 Wiki。30 轮每轮写入 3,000 条旧 trace，初始 500 角色编译后每 90 秒切换启用表，共 9 轮。11,250 次 MCP 均成功，4,412 次 liveness-progress 全部 200，P99 31 ms，最长 209 ms。450 次健康读均 200，无 confirmed_stall、监听告警、Watchdog 终止、换代或异常退出。清场后角色、用户与 trace 残留均为 0，恢复文件摘要、策略版本与运行 ACK 均核对通过。

哨兵共 61 次，33 次正常、28 次 status_degraded，无其他告警。最大事件循环延迟 320.602 ms，适用混部阈值 1,000 ms，独立清理用例另按 50 ms 判定。按脚本 `stability-sentinel.mjs` 的既有规则，降级计数保留，未单独判失败。另按 15 秒间隔补采 14 笔，策略 5f8775d9（仅 orders）9/9 次出现单个降级身份，策略 c7ce7e5b（orders、people）5/5 次正常，均为 KTX ready、execution ok。一次白名单复核定位到合成 east_agent，其角色引用了 people。承载负载的是 demo_agent。恢复后再次核对，策略健康、降级身份 0。此记录不能证明 east_agent 在缺表期间仍有完整访问能力。


## 追溯与缺口

- [旧跑次](../2026-12-26-req0316-lean-2c4g/report.md) 的 SC-02 实际两次替换就熔断，SC-03 仅模式 2，SC-04 真实诊断缺失。复核已撤回旧收口。保留 [初测熔断](cb0.json)、[二测熔断](cb1.json)、[中间候选](earlier-day0.json) 和 [首次升级实测](extra1.json)。中间候选 05 的无告警判据漏检多监听，真实 POST 峰值 6、SSE 峰值 5、无会话 GET 峰值 2。修复覆盖共享清理、背压、撤权、重复停止信号与首次截止时间。
- Claude Code 和 Kimi CLI 分别复核脱敏指标。另用 Claude Code 通过本地限定单一只读查询的适配器实调 Lucy `lucy_query`，合成订单共 6 条，HTTP 200、耗时 505 ms。[实测回执](client.json) 不含模型往返时间。客户端复核不单独作为验收结论。
- `webui/server/admin/row-policy-authority-generation.ts` 及 `publish-authority.ts` 需要有资格的托管证明。保留严格读取。不能把 TTL、进程内锁、模拟校验器或完成态目录命中用作真实发布证明。解除阻塞需提供覆盖有效期的可信来源，验证普通与恢复后调用、变代、撤权、不可决回退及 ≥95% 命中率。新增证明生产机制或拆分合同需另行决策。
- [独立复核](../../../../../../reviews/2026-12-27-req0316-recheck.md) · [校验和](SHA256SUMS)

## 本地验证与清场

- 冻结候选的 Node 定向用例 99/99，WebUI Server 定向用例 291/291（22 文件），TypeScript 检查通过。覆盖监管及退出、真实代理与响应提交、撤权和授权截止、诊断子进程、熔断及采集判据、策略编译、trace、发布权威和 SQLite/MySQL 明细。早期一次沙箱回环测试超时中止，允许回环的重跑 51/51 通过，最终组合重新执行。
- [清场记录](cleanup.json) 核对两套件 10 个项目均为 0 容器、0 网络，保留各自 named volume。已删除本次生成的本地登录及初始化明文文件。合成卷只供本地复核。
- [#254](https://github.com/Forrest219/project-lucy/pull/254) 原合并头 `83e3d3c5a` 的 spec-and-webui、docker-smoke、k8s-static、k8s-upgrade-gate、ci-required 均成功。本地候选的远端 CI 为 NOT RUN。
