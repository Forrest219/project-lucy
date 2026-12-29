# REQ-0207 升级、凭据、结果与审计补验

2026-12-27 本地 lean 合成部署。仅补 UAT-API-01、02、05、08、12、16 的指定对照。未改产品、未调用外部模型、未操作其他部署。以下按实测结果区分可用入口、未开放入口和未重跑项。

## 样本与版本

一次性项目 `lucy0207recheck` 在启动前无同名卷，回环端口分别为 55347、57347、59347。仅使用 SQLite demo 和两个独立 HTTPS 合成上游。第二个上游使用同一合成 CA 和服务证书，SAN 同时包含两个 DNS 名称，各自独立计数。QA 只读/切换进程在独立网络。试查对照身份的凭据只挂载给主上游与一次性探针，Lucy 只拥有部署批准的服务身份。配置与凭据保留在私有临时路径，不写入证据。完成后已 `down`，保留 `lucy0207recheck_lucy-sqlite-demo-data`，同项目容器数为 0。

| 实测产品 | Git SHA | 本机镜像 ID |
|---|---|---|
| 旧版 main | eb00bfe3b262aa063791fc5d0e478f2e08c71203 | sha256:cc9ae9f2005f602e6da3315c1a2ff664d75126552c03e1033e1168bad4c16e7b |
| C5 | 4ae1484091553691f1517444022fc68aa295809b | sha256:6acf395cd416af42a72f0a9bc84e765d9aff08df207ae6a6c4878e5551e3a566 |
| C6 | 62a1d8f9d790ef6ec7464b8aada05368ab75b8ee | sha256:2534c83a53d2402d6396fe2b20cb9a126ba7676609036a0b868294200e16130e |

## 运行证据

- [升级和恢复](upgrade.jsonl)覆盖真正的旧版配置、普通、停用、重启、拆分 WAL。先在旧镜像创建数据库连接、语义配置和两个独立角色及 Agent，后续沿用原有令牌，旧身份不另发令牌。11 组 MCP 正负对照均为完整身份查看订单 6、受限身份查看订单 `table_forbidden`、同一受限身份查看人员 3，合法结果带 v1 核验信息。每组上游请求增量 0，无直连对象时累计 0。首次启用经过 C5，C6 覆盖其后普通停用再开及同卷拆分迁移，并非两次独立的旧版升级。
- 降级预检读取旧版运行容器的 13 项兼容文件清单，实得 8 项摘要和 5 项缺失，未执行目标代码。候选容器用 `run --rm --no-deps` 调用现有离线预检，项目指向真实同卷数据。无 API 状态时旧版目标允许。C5 启用后、C6 关闭时和 C6 拆分时，旧目标均以 2 退出，同候选目标均为 0。未向已写入新状态的卷启动被拒旧版。拆分停用前授权 revision 12 可查，停用及重新开启均无外发且旧授权不可用。明确重发及授权到 revision 14 后查询恢复。最终 21 项提交全部运行确认，17 项保护均释放。
- [C5 普通](c5.jsonl)、[C6 普通](c6-ordinary.jsonl)与[C6 拆分](c6-split.jsonl)记录每组试查、角色、模式、输出、故障和恢复。试查先用独立探针证明测试身份可在测试区获得 200，再确认正式身份在同一区为 401。真实试查 422、预览 409、业务和写入均 0。恢复正式凭据后预览成功，更改服务地址导致提交 409，未向新址发送，旧证明不能激活。重新试查、发布及授权后在第二地址各增 1 次试查和业务，金额符合真值。切回原址时旧会话拒绝、两端增量 0，再次证明并授权后恢复。第二地址计数跨三组累计，分别为 2、4、6。普通与拆分另跑治理脚本的导入、六类坏输入、试查隔离、TLS、凭据代次、角色变更、停用和回退。未重复等满五分钟、独立跳转接收端和前台手工操作。
- 每组 10 个 East、West、Semantic、Split 组合，6 个合法请求各出站 1 次，错模式或跨分支请求均未发送。另在 Dual 同一会话分别对 A/B 撤销西区，旧选择 `scope_expired` 无外发，东区仍可查，重新授权并选择西区恢复。原 `journey 05 08` 每组 53 次，05 的 8 次负控均未外发，28 次双域调用中 8 次合法出站。未穷举任意角色组合。
- 每组 30 项结果对照。非语义单据允许显式可空列、未知截止和未知完整度。缺列、缺声明的截止/估算、类型错误、2 月 30 日等按声明拒绝。日期序列在两模式都拒绝未知或错误截止、水位早于结果、缺完整度及完整度非布尔。6 项合法含恢复，22 项 `source_contract_changed`、2 项 `incomplete_result` 均无结果行。
- 两个 C6 剖面均验证审计意图失败零发、准备失败无行、末态补记不重发、超限和断连无旧行、恢复后可重查。普通模式及拆分分别扫描 937 和 989 个文件，范围为 `/data/lucy`、`/tmp`（排除镜像编译缓存）、`/dev/shm`。复述前凭据、隐藏值、上游可见值及游标标记均零命中。业务参数仅在 `access_log.args_exec`，原话仅在 `conversation_turns.question_text`。普通关闭原话保留后，1 次抑制、标记 0。拆分明确把响应再作为下一句输入，标记只在该句原话列出现。采样窗口内 Compose 日志未发现所查标记。未复测进程崩溃、外部日志采集器及全部异常链路，既往未决 intent 仍由原跑次说明。

## 导出支持范围

C6 普通原话开关两态，Owner 的三路审计导出均返回非空 CSV，均有工具名且所查 8 项敏感标记为零。拆分前后同一 Owner 的 `roles` 和 `policy-runtime` 可读。拆分两轮 `audit/export`、`audit/turns/export`、`audit/export-v2` 均为 HTTP 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`，无 CSV。证据中 `supported:false,verified:true` 仅表示观测符合当前路由拒绝行为，**拆分 CSV 内容未验**。

旧版与 C6 的 `webui/server/runtime/start-split-test-plane.ts` 将 `splitReadOnlyTest` 设为真。C6 `webui/server/index.ts` 约 1120–1148、1195、1229–1246 行在执行路由前对未注册读面默认拒绝，旧版也有此规则。参见 [REQ-0171](../../../../../../specs/lucy-20261202-control-data-plane-decoupling-spec.md) 的拆分读路由登记和[统一架构合同](../../../../../../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2.2，三页轻读及依赖清单不含审计导出，审计导出另列为重任务。本结论只描述当前拆分测试剖面，未推断其余部署的支持承诺。

## 首败和重试

1. 旧版第一次探测把 WebUI 的 `/healthz` 用在 MCP 端口，404，探针超时。改回 WebUI 端点并以实际 MCP 查询判断数据面。独立试查探针首次未解压 gzip，JSON 解码失败，补解压后重试。
2. [C5 首轮断言](first-assertion.jsonl)把合同变化误写为其他错误码，22 项拒绝均符合 `source_contract_changed`。核对服务端约定后修正断言，完整重跑 30 项。
3. C6 普通第一次 seed 在第 8 个身份 `PATCH /api/admin/roles/apicatalog` 返回 500 `ENOSPC`。事后容器文件系统余 7.7 GiB、主机 8.4 GiB，采样 inotify 14、上限 1048576，日志未找到具体原因。未清理资源，原样重跑 9 个身份全部成功。根因未定。
4. 拆分连续登录在 nullable 组前两次失败，日志见 `/api/auth/login` 429。依照既有认证窗口等待后重跑，未绕过限流。

## 复跑

从仓库根目录使用已有本地镜像和已安装的 WebUI 依赖。执行前确保上述三个端口未占用，每轮用未占用的新项目名。脚本在受限临时目录建立合成环境。实际跑次按组执行，以下为整理后的顺序入口，已检查语法与两种 Compose 配置，未再用整合入口从空卷重复全套。

```bash
export LEGACY=project-lucy:req0207-eb00bfe3b C5=project-lucy:req0207-4ae148409 C6=project-lucy:req0207-62a1d8f9d
export NODE_PATH="$PWD/webui/node_modules"
export RECHECK_PROJECT="lucy0207recheck$(date +%s)"
work="$(mktemp -d /private/tmp/lucy0207-recheck.XXXXXX)"
export EVIDENCE="$work/evidence"
node scripts/uat/api-source-mcp/prepare.mjs "$work/run"
(cd "$work/run" && bash run-recheck.sh)
```
