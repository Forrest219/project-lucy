# Wave 1 第二批 · 主干 Trace 与日志联合复核

2026-12-28 · REQ-0220 / REQ-0218 / REQ-0219 · 隔离工程子集

**主干稳定窗口翻页通过，重建期间仍可遇到 409。IQC-05 发现预算边界分歧和 legacy 续查失败。** 本轮不改 [Day-0 冻结候选的失败记录](../2026-12-28-trace-wave1-day0/report.md)。IQC-v043、ATU-v043 全套保持 BLOCKED，IOR-v043 全套保持 NOT RUN。REQ-0219 的 S5 仍仅适用 0.41 限定范围。未改运行代码、冻结合同、阶段或发布结论。

## 候选与数据

- [环境及清理回执](environment.json) 对应 origin/main `ecc00558e0fdd4ec0e60cb3ddc76a7f9709b7d18`，干净独立工作树，0.45.0 preview，KTX 0.16.0。运行镜像 `sha256:470f08a94b8f2e74a7c20029141cd94c32255d7b7c108f9e7bf2ee7e07aed2ef`。标准构建在 ktx-runtime 缺少 @duckdb/node-bindings-linux-arm64。按本地缓存流程核对 arm64、Python 3.13.14、KTX、两套 package/lock 及构建输入后，复用 p012-1228（源 155179457）的已装依赖，清除旧应用并复制主干源码，重建前端与版本戳。仅测试脚本只读挂载。此为本地候选，未做正式出包验证。
- Compose 项目 lucy-trace-b2-1228，2 CPU、4 GiB。沿用配对安全账本与审计库的隔离副本，仅移入旧卷的合成规模行，排除携带 operation_id 或 lucy_turn_id 的调用，合成推断问询用独立负序号。起始投影游标与账本均 379，结束均 3262。scale 检查全历史 1,000,997，7 天推断问询 13,397，30 天调用 154,640 为 WARN，Hive 两项跳过。未做万表或压测。
- 播种 trace-b2-1228-r1，72 个绑定，185 次写入，45 个 live 占位未在播种阶段执行。为前台默认时窗将各组 dayOffset 置 0，不覆盖跨日边界。按运行标记清理返回 183，再次为 0，独立只读查询 8 表该标记残留均为 0。恢复 access.yaml、ktx.yaml 与语义目录，Compose down 后项目容器 0，保留命名卷。真实测试产生的正常审计历史保留。

## REQ-0220 · 翻页复验

[前台逐步回执](browser.jsonl) 采用 Chrome 159.0.8154.113，1920×1080，动作前后检查前台焦点，计至 DOM 行 ID 和顺序与响应一致。每步并行发起独立纯 MCP 查询。浏览器原生点击下一页，未注入令牌。成功轮次逐一核对筛选、相同读令牌、成员代次、集合与数量，交互 52、探针 2、集成 5、未分类 1，全部 60。

| 阶段 | 第二页 HTTP | 浏览器 ms | API ms | 观察 |
|---|---:|---:|---:|---|
| 冷启动 first / second / rebuilding | 409 | 37 / 44 / 58 | 11 / 7 / 8 | 计至错误，非成功渲染 |
| stable-1 | 200 | 49 | 9 | 50 + 10，60 个不同 ID |
| stable-2 | 200 | 42 | 12 | 同上 |
| 第一次恢复默认配置 | 200 | 53 | 11 | 同上 |
| 末次恢复默认配置 | 200 | 54 | 11 | 同上 |

冷启动首轮前三步的并行查询失败，原因未定。rebuilding 轮请求确有 readToken，与最初全部页的令牌不相同，响应为 AUDIT_READ_VIEW_INVALIDATED。未将其归为冻结版缺令牌的 HTTP 400。四轮成功窗口共 20 次并行查询成功，末轮首屏浏览器 1112 ms、API 890 ms。单次计时不作分位数结论。

[独立同令牌 API 对照](windows.jsonl) 在每组首屏后携带其原始筛选和令牌请求 offset=50，前后读取成员代次。27 组中 21 组 409，均观测到代次前进。6 组 200 均原令牌、60 个不同 ID，其中 2 组在末次读库时也发生代次变化。完成 512 个重建单元、代次 19453 时连续 3 组成功。末次采样可能晚于响应，不能仅凭代次差归因。后续应覆盖持续重建、两次连续失效、刷新后可继续翻页和旧水位保护，保留 409 计数。

## REQ-0218 × REQ-0220 · 访问类别与水位

[联合与分阶段回执](access.json) 中同次运行 20 项子断言通过，含旧行 NULL、列表至 facets 之间追加 probe、旧水位不变和刷新升类。ID-P 用指向同一订单表的 iqc-orders 与 demo-mysql 区分普通和探针调用，分别验证两个顺序、先握手、ID-B 拒绝、请求体超过 1 MiB 返回 413、后续合法查询。严格入口仍缺同跑次绑定的下列两个分阶段证据，保留 IQC-10 BLOCKED。

- ID-G 从 integration 改为 interactive 后重启，新调用及问询类别随之改变，重读旧问询 base 与当前类别均保持 integration。恢复原配置后再次查询为 integration。
- 16 KiB 上游限额下工具发现探针失败，保留负样本。改用 128 KiB，ID-I、ID-P 均经 initialize 和 tools/list 发现 data_query_run。在订单表按 row_id、customer_name、product_name、order_id、region、province、city 聚合 total_sales，默认及恢复后成功返回 1000 行。限额内同一大查询返回 HTTP 200 且 isError、response_too_large，调用与问询当前类别分别保持 interactive、probe，base 都为 interactive。同会话改 5 行均成功。此为上游响应超限，不替代 IOR 交付门故障。

## REQ-0218 · IQC-05

[预算阶段与审计对照](budget.json) 使用 ID-I 新会话、真实预消耗 57 次，传入同一问询关联键，只换 question。关闭自动逃生后两种模式均在第 58、59、60 次成交，第 61 次返回 question_budget_exhausted，计数停在 60。[套件](../../../inquiry-question-capture/suite.md) 要求预消耗后第 3 次停止，两个阶段均按原断言记 FAIL，不调整阈值。

| 作用域 | 实际键前缀 | 依提示 continue | 数据重试 |
|---|---|---|---|
| stable | bq | declared 成功 | 换窗，计数 1 |
| legacy | scope | 两轮 not_exhausted | 两轮仍 budget_stop，计数 60 |

初测错误地用 continueToken 作入参，保留试错样本。正式轮按返回凭证填 token，重试独立请求 ID。优先排查 question-experience.ts 的 scope 兜底与 mcp-proxy.ts 的 legacy 声明 turn 键选择，尚未证明根因。默认自动逃生独立样本 61 次均成功，窗口 0 → 1。budget-off 和 legacy 的 begin 基础检查通过。仍缺 B2、连续五次 begin、跨镜像续窗凭证、两种作用域完整自动逃生矩阵。预算回归 17 文件 120 项通过，未覆盖上述实测差异。

## REQ-0219 · 输入输出与投影

[执行前范围](ior-input.json) 沿用既有 SC-01–22 隔离验证授权，本次仅做 R0、SC-01 宽表与 SC-04 客户端和账本读回。未启用全局故障钩子、kill、SC-23–26 或客户侧操作。

[首次失败与修复后回执](ior.json) 中 R0 和 IOR-01 子集通过。32 列夹具覆盖 30 维、5 个过滤值、脱敏和限额。IOR-04 原脚本把文案中的 data_query_run 当错误码，改为从结构化 reason 取 invalid_arguments，与审计冒号前完整字段比对。修复后 13 项通过，commit_gate_oversize_delivery_failed 因未开故障仍 BLOCKED。4 个操作分别有客户端收到响应、唯一调用行、response_delivered 账本终态及 delivered 投影，含 1 次业务错误。

## 复跑顺序

1. 使用隔离栈与私有身份目录，按 [Day-0](../2026-12-28-trace-wave1-day0/report.md) 生成绑定。先测冷启动，再测稳定窗口。IQC-10 追加 `--atu-seed-dir <目录> --atu-admin-file <私有文件> --access-sequences`，须先为 ID-P 准备上述普通别名。身份变更和上游限额分阶段单独执行，分别用 checkIdentityChange 与 checkResponseBuffer 复算。
2. iqc-phase-smoke.mjs 使用同项目 resolved manifest，按 budget-off、legacy、budget-threshold、legacy-threshold 分目录执行。仅重建 lucy 服务，按原 Compose 文件恢复。将阶段结果放入 phases 数组交给 IQC-05。先对齐 SC-05 边界并定位 legacy 续查，再决定是否进入长跑。
3. 跑宿主回归 `node --test scripts/uat/__tests__/{iqc-*,atu-*,ior-*,qcf-harness,trace-wave1}.test.mjs` 和 webui 下 `./node_modules/.bin/vitest run --maxWorkers=1 server/__tests__/question-budget`。本轮未重冻 manifest 或执行整套严格验收。

本轮宿主脚本回归 97 项通过，含直接读回本目录预算失败与访问类别对照的回归测试。六项治理检查退出码均为 0，uat-verdict 历史告警 36，严格违规 0。
