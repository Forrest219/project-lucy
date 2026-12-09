# REQ-0173 W1a S5 复验跑次（scoped：SC-09 读／SC-10／SC-12／SC-13＋FUP-07）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0173 W1a S5 复验跑次（scoped） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [cases.md](../../cases.md) W1a；计划「REQ-0173 S5 scoped closure」；候选镜像 `project-lucy:fup-s5`；前次 [2026-12-09 W1a v1.1](../2026-12-09-w1a-v11/report.md) |
| 适用范围 | W1a scoped 测试台判定与 S5 准入证据；FUP-03／04 延后；≠ 可上线 |
| 输出位置 | docs/qa/uat/suites/runtime-work-deduplication/runs/2026-12-10-w1a-s5/report.md |

## 结论

**PASS WITH FINDINGS（scoped W1a）。** 配置面子结论与 RWD-10 `target-10k` 冷启硬门、篡改／子目录、RWD-13 Docker 臂通过；FUP-05／06／07／09／10 已落地并取证；FUP-08 记 FINDING；FUP-03／04 延后为缺口；`UAT-MIP-06`／`07` NOT RUN（linked，50 身份夹具未建，KScc 补充不代替）。RWD-01…08 不在本 scoped 收口分母。≠ 可上线。

| 用例／分项 | 判定 | 要点 |
|---|---|---|
| RWD-R0 `target-3m` | PASS（配置面主硬门） | 角色／Agent／凭据／启用表／宽 Role／2C／4Gi 全达标；MySQL 夹具表数 0 为旁证 FAIL（3m2 DB 容器变量已对齐后仍见夹具缺口，不单独否决 W1a）；追踪行 WARN |
| RWD-R0 `target-10k` | PASS（配置面／元数据主硬门） | 启用表 8015、宽 Role 5000、2C／4Gi PASS；发现表合计因 scale 新建 demo-db 空库 FAIL（已灌 `dataforai` 供 MCP）；追踪行 WARN |
| RWD-D0 | PASS | 前台三页可用；角色保存回执 `committed`／`runtimeAck=true`；合法 MCP `lucy_query` 成交，对照身份 `tool_forbidden` |
| RWD-09 组件 | PASS | 3 文件 14／14；`test:equivalence` 76／76 |
| RWD-09 Docker／同窗 | PASS | 三页各 3 轮可用；保存后工具数＋1；KScc 10／10＋20／20＋10／10 全对；同窗三页无 429、无 `budget_rss_replace`；暂停注入 20 s 三页自愈；38 s 超窗 tokens 臂未自愈（合同预期旁路） |
| RWD-09 写路径 | BLOCKED | RWD-FUP-03（延后） |
| RWD-10 组件 | PASS | 4 文件 37／37 |
| RWD-10 `target-10k` 冷启硬门 | PASS | 一次就绪、零替换、60／60 `readyz`（[summary](evidence/rwd10/rwd10-target-10k-summary.json)） |
| RWD-10 篡改／子目录 | PASS WITH FINDINGS | 截断／改写均一次就绪；`lucy_read_source` 与基线一致；`lucy_query` 基线即为 error 类且 compare `diff=["$"]`（夹具身份／度量，不否决冷启／回退 YAML） |
| RWD-10 RSS 门槛 | BLOCKED | X0 未校准；本跑次外部采样文件空（脚本路径已修，下次可采） |
| RWD-11 | BLOCKED | RWD-FUP-04 |
| RWD-12 组件／Docker | PASS | 17／17；前台令牌／Agent／区间／详情可用（请求名 `/api/admin/agents?range=`） |
| RWD-13 组件／Docker | PASS | 11／11；成功组 10／10 字节一致；取消组 PASS |
| RWD-01…08 | NOT RUN（本 scoped） | 不在 W1a 收口分母 |
| `UAT-MIP-06`／`07` | NOT RUN | suite-faces `linked`；缺 50 身份正式夹具；KScc 不作替代 |

## 环境

| 项 | 值 |
|---|---|
| 候选 | 工作树含 FUP-05…10；镜像 `project-lucy:fup-s5`＝`project-lucy:demo`＝`sha256:e8b11b72…`；`gitDirty=1`（选择性未提交） |
| `target-3m` 栈 | `lucy-w1a-3m2` WebUI `http://127.0.0.1:55497` MCP `http://127.0.0.1:57997/mcp`；卷 `lucy-w1a-3m2_lucy-demo-data` 保留 |
| `target-10k` 栈 | `lucy-w1a-scale` WebUI `http://127.0.0.1:55496` MCP `http://127.0.0.1:57996/mcp`；卷 `lucy-w1a-scale_lucy-demo-data` 保留 |
| 默认 demo | `lucy-demo` WebUI `http://127.0.0.1:55176` MCP `http://127.0.0.1:57882/mcp`；卷保留；MCP 兼容 hook `SKIPPED`（`--no-build` 重建核验） |
| 浏览器 | 本机 Chrome 有头 1920×1080（Playwright `channel: chrome`） |

## 重建核验（§4.3）

- 前后卷创建时间不变；主机／镜像／运行容器关键文件 sha256 一致（[rebuild/](evidence/rebuild/)）。
- 两栈 health：`ok`＋`ktxRuntime.ready`＋Docker `healthy`。

## Findings／缺口

1. **RWD-FUP-08（FINDING）**：并发下问数预算 `audit_unavailable`／`instructions_basic` 超时回落仍可能出现；本跑次 KScc 答案仍正确，不阻断配置面 W1a。
2. **RWD-FUP-03／04（GAP）**：写路径与目录冻结延后。
3. **MIP-06／07 NOT RUN**：正式并发性能门未主张。
4. **RWD-10 查询 compare `$`**：篡改臂 `lucy_query` 基线已 error；以 `lucy_read_source` 一致＋一次就绪为主证据。
5. **暂停注入 38 s tokens**：超出约 30 s 自愈窗未完成列表呈现（与裁定 A 旁路一致）；20 s 三页 PASS。

## FUP 关闭摘要

| 项 | 结果 |
|---|---|
| FUP-05 | 冷目录 rebind＋熔断如实＋drain 不计熔断；10k 篡改／子目录不再因代理熔断 BLOCKED |
| FUP-06 | `pauseAfterStretch`＋FUP-05；10k 稳态 `readyz` 60／60 |
| FUP-07 | 多轮同窗零替换；20 s 注入自愈 |
| FUP-09 | scale check 优先 WAL；cases／组件去 `ktx.yaml` 依赖 |
| FUP-10 | Agent 时间线缺审计时回填 WAL `issued_at` |
| FUP-08 | FINDING（见上） |
