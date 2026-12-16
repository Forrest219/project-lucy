# UAT-SUITE-CUSTOMER-AUTHORING-SKILLS 客户配置作者 Skill

| 元数据 | 内容 |
|---|---|
| 文档名称 | 客户配置作者 Skill Wave A 场景验收 |
| 文档类型 | Test Plan |
| 版本 | v0.3 |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Codex |
| Suite ID | UAT-SUITE-CUSTOMER-AUTHORING-SKILLS |
| 总账 | REQ-0180（旧草稿撞号 REQ-0172-customer-authoring；未入活跃池主表） |
| 关联 | [Spec](../../../../specs/lucy-20261203-customer-authoring-skills-spec.md) · [Plan](../../../../plans/lucy-20261203-customer-authoring-skills-plan.md) v0.3 |
| 验收面 | webui、mcp、api；strict；作者检查和 CI 机证另附 |
| 环境 | 真实 Claude Code＋仓库外独立 kit＋隔离 Docker demo lean（Lucy 0.40.0 验证基线，实际候选摘要冻结）；五路由前台 1920×1080；消费者无 WebUI 会话 |
| 结果 | NOT RUN。Spec S1，仅文档；未产生模型、浏览器、CI 或兼容通过证据 |
| 测试台 | [INDEX](../../INDEX.md) |
| MIP | exempt，仅限 Spec §6.1 diff 白名单；本条不改 MCP 运行面。白名单外先修订，触及工具面／Proxy／权限／问数指引则撤销原豁免并按[分级规则](../../../../governance/DEVELOPMENT.md#mip-分级验收)重新定档 |

## 分母与夹具

[Cases](cases.md) 中 A 的 11 项全部必做：CAS-01、02、03、05、06、07、08、09、10、15、16；B 的五项来源编号交 REQ-0181，不作为本条可选 PASS／SKIPPED，不登记本套件替其验收。

- F1：Spec §4.6 cas_demo／cas_orders 四行脱敏数据及参考结果；必须含三种反例产生不同结果的数据，不能删退款或 West 行。
- F2：独立 Wiki 材料，无数据库输入；加 visibility-only、显式 allowed_roles、覆盖和陈旧预检反例。
- F3：同一案例的两阶段 SOP，规定总量再按 region 拆解及正确利润率，版本标记仅供追踪；消费者问题不泄露规则。
- F4：普通正式 Role cas_allow、cas_no_object、cas_no_channel，分别绑定 cas_agent_a/b/c；A 合法、B 无对象、C 无上下文通道。管理员身份独立，禁止站点角色／模板／未来控制面角色替换。
- F5：仅为只读一致性和检查器负例的源／副本／制品及 trace 隔离副本；变异记录与真实执行证据分开。
- F6：含空格路径、不同 cwd、缺依赖、作者／运行时目录混放；不改共享环境。

无真实宿主／模型时 BLOCKED，不准人工产物替代作者执行。Wave A 不构造历史客户包替身主张迁移成功。

执行纪律：开跑前在跑次核对 A 的 11 项完整清单，禁止扫描 cases.md 全部标题调度或统计；B 同居仅为来源追踪，误纳入时先停止纠正，不作跳过项进入 A 分母。

## 顺序及证据

先 Day-0：语义首次上传、Wiki／SOP 真实生成与授权读取、一笔 cas_no_channel 添加上下文工具并保存、C 纯 MCP 重试及健康检查。通过后跑余下 A 必做反例，不启动长周期或全库压力。

正式执行后才建本目录 runs 下的具名报告，至少归档：

1. 来源／工具包／依赖／runner 摘要、Claude Code 和模型实际版本、Lucy 镜像／revision／dirty、规模档位；候选基线与目标发版分列。
2. 编码 Agent 实际输入和生成物、人工澄清／修改；单源检查本地／打包／CI 的失败与修复输出。
3. 真实前台 E1–E45 分路由可见证据及结果；四个管理页与 /help 公开阅读分开。后者只验无缓存首载／重试，不要求角色授权或写入回执，搜索及缓存重取失败不纳入。wall 与 API 分列，无请求给零请求机证。
4. 真实上传预检／发布／授权写回执与读回、普通正式 Role 对象及通道、消费者 tools/list 与成功／拒绝记录。
5. 原始 stream-json tool_use／tool_result、消费者服务端对应、规范化查询对象及 SHA、成功结果与最终答案；判定器变异副本单列，不冒充模型执行。
6. 六组 Eval 负例、三种真实错误口径查询、既有简单题与可选 SOP 两条路径及恢复本次夹具记录。

交互合同机读浏览器报告另存 docs/reviews 下具名文件并与本套件真实跑次互链；本轮没有浏览器报告。正式 Q1–Q6 为未评；disposition 仅有设计自查依据，不能被读取为正式交互或运行通过。

## 判定

A 的 11 项及 E1–E45 全通过才可整套 PASS；未执行为 NOT RUN／BLOCKED，断言失败为 FAIL。只静态／管理可见／进程退出 0／抄标记均不通过。必做缺口不能包装为 PASS WITH GAP。B 工作、未知历史包、其他宿主和源码自动防失修都不从本条结果推导。
