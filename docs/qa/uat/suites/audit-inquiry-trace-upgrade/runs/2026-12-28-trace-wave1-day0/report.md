# Trace 与访问日志 Wave 1 联合复核 · 2026-12-28

**Day-0 发现前台翻页失败，暂不进入长周期验证。** 本轮为工程子集，沿用 IQC-v043 和 ATU-v043 的全套 BLOCKED、IOR-v043 的 NOT RUN。REQ-0219 既有 S5 仅覆盖 0.41 限定范围。未更新阶段、冻结合同或发布结论。

依据 [Q3、Q5 裁决](../../../../../../reviews/2026-12-18-req0218-req0220-closure-decisions.md)、[ATU 驱动计划](../../../../../../plans/lucy-20261218-atu-case-level-drivers-and-live-capture-plan.md) 与 [IOR 计划](../../../../../../plans/lucy-20261209-lucy-io-full-record-plan.md)。本次仅改宿主侧夹具、断言及报告。未启用故障注入，未修改产品、KTX 或重打冻结镜像。

## 环境与证据

- 开工基点 `49d6c1e66`，提交前已同步主干 `9af9b7351`，被测版本 0.43.0，候选提交 `f55b9b68d73bdbdc9fa166d2360e2c946cb6f05e`。隔离 Compose 项目 `lucy-trace-w1-1228`，2 CPU / 4 GiB。镜像 ID、容器、探针、各次读数和初次失败见 [day0.json](day0.json)。跑次 `trace-wave1-1228-r6` 的 72 个场景对应 185 行，见 [行级绑定](object-bindings.json)。
- 规模卷只读复制历史夹具后，在独立副本把 13,367 条合成推断问询及 21,064 条关联调用移后 13 天。最终 7 天合成推断问询 13,367，审计调用总数 1,010,755，MySQL 1,201 张表。scale 检查退出 0，30 天调用 164,079 低于 200,000，保留 WARN。Hive 两项跳过。未升到 target-10k。
- 规模卷以同一小时的已上报问询复核分类、分页与前台交互，单独的新卷以默认 30 天分布复跑两次。两类结果分列。规模卷的审计与安全库来源不同，不能用于交付终态验收。
- 清理按跑次执行。最终删除 192 行（含派生关联），复清 0，ATU 调用剩余 0。两次切卷和结束时均执行 Compose down，项目残留容器 0，两个 named volume 保留。未对原卷做写操作。

## REQ-0218 × REQ-0220

11 个隔离身份完成初始化和工具发现。未鉴权 ping 401 说明端点响应，另用隔离身份实测 initialize 和 tools/list 均 200。故障钩子关闭。播种阶段 45 个 live 场景逐项记录，42 项 live_driver_not_run、3 项 fault_hooks_disabled，其中 PERF 4 项只作调试。独立执行的联合检查不回填播种阶段的状态。

**14 项子断言通过**。核对集成与探针身份、自报名称负控、旧行 NULL、不可变 base、调用与问询分类、6 页无重漏、facets 和三类结果形态。先失败后成功 2 条，全部失败 9 条，预算终止 2 条。首次预期漏计 STEP-DIRECT、STEP-DENIED 和 STEP-DBFAIL，按夹具声明的两次拒绝与一次执行失败补齐，再比对确切 ID 集合。

真实 ID-P 执行 begin，列表返回后向同一问询发出 lucy_query，再取旧令牌的 facets、重读并刷新。旧轮最大调用 ID 保持 3013878，刷新到 3013879，交互类变为探针类，base 仍为交互类。未保留原始读令牌。空库首次复跑出现 conversation_turn_write_failed，旧行夹具误填序号 0 触发回填保护。改为空序号后产品分配 1，再播种仍为 1，两次各 14 项通过。

### 前台 Chrome 159.0.8154.113，1920×1080

每步前后都确认页面可见且聚焦，另发真实纯 MCP 查询，5 次均成功。浏览器从动作起计到目标行集合完成渲染，API 读取浏览器请求计时。下表为最后一轮单次观察，不作分位数结论。

| 动作 | 问询总数 | 浏览器 ms | API ms | 实测 |
|---|---:|---:|---:|---|
| 打开交互类 | 52 | 349 | 207 | 首屏 50 行 |
| 探针 | 2 | 143 | 74 | 2 行 |
| 集成 | 5 | 108 | 76 | 5 行 |
| 全部 | 60 | 122 | 59 | 首屏 50 行 |
| 下一页 | — | 37 至失败 | 2 | HTTP 400，AUDIT_TRACE_QUERY_INVALID |

初测浏览器误用 source，混入推断问询。改为 turnSource=reported 后分类一致，第二页仍失败。冻结版 offset=50 请求缺少 readToken，同样筛选下 API 显式携带令牌可翻页。主干提交 `9a1a3efaa` 已加入分页令牌逻辑，仅核对源码，未在主干镜像上复验。保留冻结版失败，须另行裁决候选版本或例外，不在脚本中替浏览器注入令牌。

## REQ-0219

[执行前授权与范围](ior-input.json) 限普通 MCP 查询及只读核账。原 SC-01–12 与 12 月 11 日增补 SC-13–22 的隔离验证沿用原授权，12 月 12 日文档授权不扩展运行权限。未实施 SC-23–26、新注入桥或客户侧采集。

首个副本投影游标 40480 超出安全账本最大序号 280，虽有客户端结果及 response_delivered，缺投影，拒绝认定成功。独立同源新卷三次查询均获得客户端结果、唯一调用行、参数和 SQL 摘要匹配、账本终态与 delivered 投影。逐次投影和账本序号分别对齐于 147、159、379，17 个必需列齐备。未把 HTTP 200 或 sent 当成交付证明。宽表、故障、峰值、Base 与完整 23 项矩阵仍待验证。

## 复跑与后续

1. 在隔离 Compose 栈使用 atu-fixtures.mjs seed 生成真实播种目录。通过 ATU_SECRETS_DIR 指定仓外私有目录，身份文件 identity-tokens.json 权限 0600。与 IQC 共用项目，WebUI 映射至 127.0.0.1。IQC 既有严格入口选择 IQC-10 时增加 `--atu-seed-dir <目录> --atu-admin-file <私有登录文件>`。本轮直接调用 createJointTrace 和 runLiveCase，浏览器调用 checkJointPagination，未签发完整套件回执。
2. 先裁决冻结版翻页，补齐 IQC-10 身份变更与五种序列、ATU 其余形态与 Wm 竞态。IQC-05 预算边界另行核对，不调阈值。ATU-10 维持延期。后续再按 prepare → seed → oracle → audit → runner → cleanup 重冻，保留此前完整跑次。
3. 宿主侧回归执行 `node --test scripts/uat/__tests__/{iqc-*,atu-*,ior-*,qcf-harness}.test.mjs`。本轮 89 项通过，无跳过。
