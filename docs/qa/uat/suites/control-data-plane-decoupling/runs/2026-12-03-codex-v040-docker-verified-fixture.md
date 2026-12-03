# 2026-12-03 0.40 Docker 宽角色与经校验夹具复验

候选 `bd4d4fd371f4edb210e62397d36f81aa72b00bf3`，ARM64 镜像 `sha256:31b7f33e776478006974f6da8ac9df6a4c8c862f0728d5dbc4fe1f8faf7a175a`。两个隔离项目使用同一镜像和 2C/2Gi。环境核身返回完整提交与 `gitDirty=false`。 [前一轮及 WAL 补丁诊断](2026-12-03-codex-v040-docker-day0-retest.md)

| 证据 | 实测观察 |
|---|---|
| 原种子复验 | 规模预检通过。合法纯 MCP 端到端 3,775 ms，精确值 1,000，非法凭据 HTTP 401。宽 Role 预览 HTTP 200、业务结果失败，无确认。单独复跑返回 `ROW_POLICY_PREVIEW_FAILED`，原因 `role_resolution_failed:uat_role_217`。全卷只读检查发现两个已启用 Agent 引用不存在的 `uat_role_217`，其他引用均可解。 |
| 夹具修正 | 原卷保留。新克隆仅补充一个合成角色，范围限 `demo-mysql/dataforai/superstore_orders`，既有 Role、Agent 绑定及凭据保持一致。重新导入 WAL 核验 225 Role、560 Agent、1,680 Token，事务 6.754 ms，未解析引用为 0。修正卷规模预检通过。 |
| 宽 Role CDP-08 | 修正卷中，Chrome `158.0.8127.89`、1920×1080 首次可编辑 8,395 ms。初始预览与编辑预览均进入控制面。进程树达到 663 MiB，超过 640 MiB 门限，控制面 PID 257 → 1243。KTX PID 244、Proxy PID 250 持续。90 秒内未获得正式编辑预览回包，最终保存未发出。**FAIL**。 |
| 普通 Role | 修正卷中，20 表 Role 页面可用 2,248 ms，确认抽屉 1,162 ms，预览 API 1,088 ms，最终保存 API HTTP 200、9,699 ms，页面保存 9,889 ms。操作 `5f6152aa-3cc5-4d0d-9c4c-a556dfc41cc3` 返回 `runtimeAck:true`、`policyRev:2`。前台重新打开工具页确认选中，读取 20 张授权表。保存窗口启动的合法纯 MCP 在 1,778 ms 返回正确 1,000。 |
| 配置授权与 Ops | 专用配置 Agent 只列两项登记工具。普通 Agent 的两个配置调用均拒绝。对同一张表，配置 Agent 的问数调用按预期拒绝，普通 Agent 得到 1,000。连接表的合法预览返回 `ACCESS_CONTROL_WRITER_UNAVAILABLE`。来源探针遇到本地控制面断连，本轮未获得收敛回执。 |
| 回归 | 接线前代表性组合 63/63，控制通道和授权屏障组合 44/44。冻结候选并行构建时一次测试超时，单独复跑锁内与屏障 9/9。测试注解随后修正，类型检查通过。 `ca4b5ea5` 仅测试文件差异，复用原运行镜像。 |

正式 4 核分档压测仍等待宽 Role 快验。原始脱敏记录位于本机 `inbox/v040-simulation/gate3-bd4d4fd3`、`inbox/v040-simulation/gate4-bd4d4fd3` 及 `fixture-role217-{repair.json,wal-stage.log}`。

### 补齐列目录后的冷启动诊断

完整 MySQL 实例有 3,200 张规模表，每表 10 列。数据库列元数据证明旧种子只为前 500 张表写了 Schema Manifest。`t_00501` 的预览被明确拒绝。隔离卷补齐实际列目录后，离线 WAL 导入 225 Role、560 Agent、1,680 Token，事务 8.226 ms。旧镜像的单次角色编译诊断为 268,131 ms。相同修正种子用旧镜像正常启动时，控制面超过 60 秒就绪时限，Proxy 未取得已确认的策略准备工件。

复用同一镜像挂载本次编译阶段内的 Schema Manifest 解析复用代码，首次策略编译 3,296 ms，三个进程达到就绪，首轮控制面进程树峰值 704 MiB 后由监督器替换。新控制面策略编译 3,898 ms，KTX 与 Proxy 仍为原 PID 271／277。替换后健康、登录与角色读取均 HTTP 200，合法纯 MCP 在 5,129 ms 返回 1,000，非法凭据 HTTP 401。该轮为只读代码挂载诊断，正式 Day-0 判定沿用 **FAIL**。原始记录见本机 `inbox/v040-simulation/gate5-bd4d4fd3`、`prepare-diagnostic` 与 `fixture-full-manifest-wal-stage.log`。

同一诊断容器追加加载宽预览内存改动后，控制面在普通 `GET /api/admin/roles/uat_role_wide_3k` 达到 655 MiB 并被替换，请求断开，实际预览尚未提交。直接从同一隔离种子取这条合成 Role，登录后调用同一正式预览接口，2,800 张授权表与 200 个 scoped 选择器得到 HTTP 200、`ok:true` 和有效确认，API 耗时 9,097 ms。此轮已验证真实宽预览接口，正常详情入口和宽 Role 最终保存仍待证。记录见本机 `inbox/v040-simulation/prepare-diagnostic/wide-preview-isolated-seed.json` 与 `preview-runtime.log`。

真实 Chrome 158、1920×1080 挂载新前台与详情路径后，已可打开宽 Role。页面 8,626 ms 可编辑，详情 API HTTP 200、5,121 ms。编辑预览已实际到达服务端，控制面在 680 MiB 被监督器替换，90 秒内浏览器没有收到预览回包，最终保存未发出。该次浏览器、页面与 API 证据位于 `prepare-diagnostic/browser-wide-role.json`、`browser-runtime.log`。正常详情读取关联回归独立 43/43，类型检查通过。

分进程剖面将第一次后台诊断安排到原有首个周期后，又重复挂载诊断。控制面策略编译 3,227 ms，控制面／Proxy／KTX PID 分别为 252／246／245。该次健康核对前，进程树到 633 MiB 并暂停重治理准入，日志未见硬替换。健康、登录、角色列表均 HTTP 200，非法凭据 HTTP 401，合法纯 MCP 在 4,749 ms 返回 1,000。诊断用例组合 14/14。该次未执行正式宽 Role 保存或容量压测。证据见本机 `prepare-diagnostic/cold-delay-runtime.log` 与 `cold-delay-smoke.json`。
