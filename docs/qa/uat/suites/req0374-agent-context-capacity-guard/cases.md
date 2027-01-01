# REQ-0374 · Agent 上下文容量基线与导入门禁用例

目标版本 v0.46.0 · S5 · **PASS**（[2027-01-01 跑次](runs/2027-01-01-antigravity-req0374/report.md)） · [套件与来源](suite.md) · [夹具](fixtures.md) · [Spec](../../../../specs/lucy-20270101-agent-context-capacity-guard-spec.md) · [Plan](../../../../plans/lucy-20270101-agent-context-capacity-guard-plan.md)

成对验证「提示生效」与「合法用户仍可保存、读取」。

| 用例 | 合同 | 操作与对照 | 预期 | 取证 |
|---|---|---|---|---|
| UAT-374-01 | SC-01 | 估算函数单测；四档分层独立留出集每组每分词器 ≥ 299 份；除数放大 100 倍与缩小 1/100 各一负例；无统一除数负例 | 全部「估算 ≥ 真实」且中位比值 ≤ 1.5；两负例分别因覆盖率与中位比不通过；无统一除数时推导停止 | 命令输出与校准表 |
| UAT-374-02 | SC-02 | 桩 Agent 空跑探针：三层记录与证据等级、固定种子、阶梯与全局二分、每桶 5 有效/≤ 6 尝试、桶有效率 < 80%、缺冻结对、缺层 2/层 3 证据 | 报告字段与置信下界齐全，复跑一致；仅 `projection_loss` 排除补样；有效率不足/缺对/缺关键证据判失败或无效 | 报告与复跑差异 |
| UAT-374-03 | SC-03 | `deriveThreshold` 十例精确数值断言（见 Spec SC-03，含 `5.5k` 二分全过/失败、非单调、`below_floor` 优先、缺测报错、`decidedBy` 升序数组） | 逐例输出与期望 7 字段全等；⑤～⑩ 报错且不产出阈值 | 单测输出 |
| UAT-374-04 | SC-04 | CI 重推机器报告；分别篡改 5 项配置字段；配置缺失、损坏、配置在但报告缺失、陈旧；本机 3 组真实采集报告（`claude-deepseek`、`codex-gpt`、`kimi-k32`） | 篡改或报告缺失均 CI 失败；缺失只告警且运行时 `unmeasured`/`configVersion=null`；损坏日志一行且 CI 失败；陈旧只告警；报告覆盖 3 冻结对 | 报告路径与 CI 输出 |
| UAT-374-05 | SC-05 | skill 四入口（创建/编辑预览与保存），低于/等于/略高（含 frontmatter 跨阈值）；编辑缺版本 428、陈旧版本 409 | 顶层 `capacity` 状态正确且四入口保存成功；428/409 不写入，刷新后可保存 | 脱敏请求与回执 |
| UAT-374-06 | SC-06 | wiki 四入口（`data.capacity`），同上；服务函数单测验 > 1 MiB 返 `400 WIKI_MARKDOWN_TOO_LARGE`，HTTP 集成验 > 1 MiB JSON 返 `413 FST_ERR_CTP_BODY_TOO_LARGE`；陈旧 409 与改小重传 | 两测试层各返既有状态码与错误码；改小重传成功并带 `data.capacity`；409 不写入 | 单测与 HTTP 回执 |
| UAT-374-07 | SC-07 | 单表编辑（含 `noChanges` 与双文件）、单表导入、单表追加（`POST /api/schema-manifests/:conn/:schema/tables`）、普通校验、维护包（基于导出基线修改 `overlays/uat374/t_big_*.yaml`，保持 `_schema/dep_ro.yaml` 原样）分别测 3 超限包、8 超限包、无变更包；普通校验调 `/plans/:id`；超单文件/整包硬限 | 3 超限包返 3 项/`totalExceeded: 3`；8 超限包返固定前 5 项排序精确/`totalExceeded: 8`；只读依赖与小文件不出现；无变更返 `reason: "no_changes"`；普通校验调计划返 `409 PLAN_PREVIEW_NOT_AVAILABLE`；超硬限返 `400 FILE_TOO_LARGE`，改小后可发布 | 回执与顺序核对 |
| UAT-374-08 | SC-08 | 同内容预览后保存；装配跨阈值；并发冲突入口（skill/wiki/维护包）他人改后保存；单表改内容后保存；配置版本切换 | 同摘要同版本全字段相等；并发入口返既有 409 不写入，重预后保存成功；单表按最终内容重算；新版本带新 `configVersion` | 回执对照 |
| UAT-374-09 | SC-09 | 浏览器验证 4 个路由（`/wiki`、`/skills`、`/catalog/:conn/:schema/:table`、`/publish/workbench`）及 `/catalog` 整包有变更跳转与无变更不跳转：未超限、超限、`unmeasured` | 仅超限出现提示，既有按钮与保存不变；工作台持续展示整包提示；浏览器与 API 耗时分列 | `docs/reviews/` 浏览器证据 |
| UAT-374-10 | SC-10 | `lint:capacity` 与 7 类变异负例；新装与旧官方模板升级及定制保护；`ops-probe-usage-and-routing.test.ts`；`capacity:check` 退出码 0/2；纯 MCP `lucy_ops_reader` 读入口+引用答冻结 5 题（拆前 5/5、拆后 5/5、调用 ≤ 2、耗时对照）；作者双路径自查（本地 CLI + 无仓库 HTTP 预览） | 7 类负例均失败；新装升级全绿；5 题 5/5 且中位耗时增幅 ≤ 20%；双路径作者自查走通 | 命令输出、问答与耗时记录 |
| UAT-374-11 | SC-11 | 存量超限 wiki、skill、表级 YAML 经纯 MCP 读取并再保存，同身份同数据改前改后各读 30 次 | 原文件与 MCP 返回摘要分列且不变，再保存带 `advise`，调用次数相同，耗时中位数增幅 ≤ 10%，新增错误 0 | 摘要对照与耗时表 |
