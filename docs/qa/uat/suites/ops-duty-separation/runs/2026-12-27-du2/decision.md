# REQ-0251 职责分授本体的联合验收

## 用户路径

[功能记录](report.md)和[前台核对](../../../../../../reviews/2026-12-27-req0251-browser.md)覆盖 Phase 1。登录账户的职责与纯 MCP 授权分别生效。未获授权的首位所有者可以先分配职责，不能据此查全库。旧实例逐项选择谁接手及停用范围。315 个受保护路由已做分类核对，220 项按 27 组交接。73 项切换后停用，包括部分连接、发布与恢复工作。依赖这些工作的实例须保留原模式。两次审计故障均经重启、按原操作中止或继续，未中断无关问数。

[Spec SC-02](../../../../../../specs/lucy-20261212-ops-duty-separation-spec.md)和[套件](../../suite.md)明确 DU-02B 属 Phase 2，独立交由 C2、C3 跨条验收。单项启停验证不覆盖委托全周期。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 114 ms | 43 ms |

上行为提交至生效回执。其他 10 个页面及操作里程碑、负控、人工等待和最初 5 次不完整尝试见功能记录。

## 关联问询性能

关联 [UAT-MIP](../../../mcp-inquiry-performance/suite.md) PR 选择器。同一运行提交 `a3ae397fbe258bf603d4635223f5ecfd5f5bb276`。独立 MySQL Compose 项目 `lucy-s5-mip-du1227`，端口均在宿主机回环。每轮 R0 通过，17 个确定性场景各 20 次，共 340 次。包含六类拒绝与各自合法对照。

| 档次 | 正确 | 进程哨兵 | 查询判定 |
|---|---:|---|---|
| [初测](../../../mcp-inquiry-performance/evidence/mip-my57jjjq-3kshgm/runner.json) | 340/340 | [FAIL](../../../mcp-inquiry-performance/evidence/mip-my57jjjq-3kshgm/sentinel.json)，最长 2092.958 ms | SEED_ONLY |
| [复验](../../../mcp-inquiry-performance/evidence/mip-my57x5mt-58nftb/runner.json) | 340/340 | [PASS](../../../mcp-inquiry-performance/evidence/mip-my57x5mt-58nftb/sentinel.json)，最长 72.745 ms | SEED_ONLY |

首次镜像 `sha256:f9f031c5bbd16115dadded35961a18d6460888e49f8f44adb17fa0e1b72cfa54`，恢复测试环境时先遇到 MySQL 镜像缺失，随后容器存储不足，原候选标签也已不可用。为本次复验从同一提交重建镜像 `sha256:53d8d38a8a1e3a7da9ce9f39e77b51fc34ecefd13d7bb1c376a1fcac2b49c702`，核对容器 BUILD_REVISION 并重引导测试身份。复验期间暂停并行构建。两轮均保留 runner 所记 +dirty 工作树指纹，使用隔离脚本副本和固定镜像标签，实际源提交与工作树状态分列。原始逐次数据按仓库忽略规则留在本地，归档中只将运行目录改写为相对位置，已逐轮重算摘要。首次越线原因未隔离，不能从复验推断因果。无已接受相对基线，不能主张正式性能通过。

## 真实问数与主审判定

**功能套件 FAIL，回到 S4.2。** 首次连续追问出现真实执行错误，用户未取得可核实的结果。不可用后续成功链或固定客户端的结果代替。正式 MIP 测程与功能套件分别判定，保留测程对证据不足的原始判词。

本轮运行 `du-d0ec0d09-ebd9-49c2-8cc7-20769c04fd7d` 使用 Claude Code 2.1.346、DeepSeek-Flash，连接复验的 Public MCP 和只读身份，未授内置工具。QB-FOLLOW-01 首链七次错误均通过授权。按调用标识核对，六次输出名与聚合字段同名，上游执行记录报循环依赖，另一次排序参数未通过校验。后两条链改用限定字段及不同输出名，六轮均可核实。见[问题登记](../../../../../../lessons/2026-12-27-mcp-measure-self-reference.md)。

这组事实定位了错误所在环节，未证明是本次授权改动导致，也未满足独立存量归因条件。问询代理维护人应复核聚合表达式、同名别名、时间排序与失败反馈。主审在修复候选上重验原题、独立真值、越界拒绝与同身份合法对照。保留原始失败、样本不足与不可核实项。不得用人工改写模型原答案或换模型重跑代替。

### 配对实测与缺证

[场景统计](linked-agent/overview.json) · [原判](linked-agent/summary.json) · [逐轮真值核对](linked-agent/oracle.ndjson) · [独立校验](linked-agent/validation.json) · [运行环境](linked-agent/stack.json) · [进程哨兵](linked-agent/sentinel-summary.json)

固定 5 个场景各 3 次，15 次对话、33 轮答复均收到。12 次对话完整正确，25 轮独立数值可核实。未核实的 8 轮保留在分母。五个场景均与确定性测程按指纹配对。下表的中位耗时仅来自进入统计的样本，缺样场景不能据此判通过。

| 场景 | 完整对话 | 数值核实 | 中位 ms | 原判 |
|---|---:|---:|---:|---|
| SIMPLE_WARM | 3/3 | 3/3 | 9539 | PASS |
| FOLLOW_WARM | 2/3 | 6/9 | 4425 | BLOCKED |
| FOLLOW_REGION_WARM | 2/3 | 6/9 | 8419 | BLOCKED |
| FOLLOW_JOIN_WARM | 2/3 | 7/9 | 29965 | BLOCKED |
| JOIN_WARM | 3/3 | 3/3 | 45288 | PASS |

真实 Agent 关联测程为 BLOCKED。首个令牌耗时字段 firstTokenMs 被证据脱敏器替换为文本，原件校验失败。派生副本显式登记缺值后重新校验，仍为 BLOCKED。没有替换回答、编造计时或据此估计正式 P95。哨兵通过，48 次采样的最长事件循环阻塞 68.551 ms。单轮最长 83.847 秒。

月度追问首链遇到同名聚合，区域追问中出现将中文标签当作物理列的错误。退货追问第三链后两轮实际未能完成，五次无来源 COUNT(*) 均被上游拒绝。对照 [执行分类](linked-agent/trace-stat.json)与[审计核对](linked-agent/host-stat.json)。105 条可对账错误记录均获授权，包含 47 条上游失败、41 条参数校验失败、17 条客户端参数结构错误。运行中核对 96 条，停栈后只读复查原卷，全部 105 条与审计对应。另有 14 条工具错误无追踪号。执行分类以停栈前 32 轮为限，完整审计覆盖 33 轮。没有把缺追踪的记录推定为权限结论。
