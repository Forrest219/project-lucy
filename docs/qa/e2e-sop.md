# Lucy E2E SOP 指引

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy E2E SOP 指引 |
| 文档类型 | Checklist / Runbook |
| 版本 | v1.4 |
| 撰写日期 | 2026-08-08；v1.4 2026-11-02 |
| 撰写人 | Cursor Agent |
| 委托人 | zhangxingchen |
| 基于材料 | `docs/governance/test-layers-and-release-gates.md`；`docs/qa/lucy-webui-e2e-test-suite.md`；KSC Financial 主题接入实跑；Spider2-lite Pilot（`evals/spider2_lite_sqlite/`）；`docs/governance/DEVELOPMENT.md` |
| 适用范围 | 所有 Lucy 端到端验证：先读本指引选测试集，再打开对应分表执行 |
| 输出位置 | `docs/qa/e2e-sop.md` |

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| 概念 | UI 主术语 | 英文辅助 | 禁止文案 |
|---|---|---|---|
| E2E SOP 指引 | E2E SOP 指引 | E2E SOP guide | 把本文件当成某一测试集的逐步手册 |
| 测试集分表 | 分表 / 测试集 | suite sheet | 把 WebUI E2E 与主题接入混成同一套用例 |

---

## 0. 定义（2026-11-02）

E2E 做功能检测。它包含一条可单独开跑的真实主干，和一组可单独开跑的分支。主干证明一条连续用户旅程走得通。分支证明各自那一类深度行为。两者互不作为对方的前置，以便解耦、按需要快跑。

| 说法 | 对应 | 一次运行包含什么 |
|---|---|---|
| 主干 | 主线 `J25-01` | 八个阶段在同一次运行里串起来。单独跑主干时，不调度任何分支 |
| 分支 | `CONN`、`SEM`、`ACCESS`、`OBSERVE`、`AGENT`、`LIFECYCLE` | 只调度这一类，或这一类里的一个执行项。不调度主干，也不调度其他分支 |

主干内部仍是一条链。八个阶段共用 `J25-01` 和同一份阶段状态。某阶段失败，该阶段和整条主干记失败，后面的阶段记未跑。单独跑中间某一阶段，不能记成主干通过。

镜像、Kubernetes 和客户发布门禁留在这条功能 E2E 外面。可独立启动的入口是 `npm run e2e:product`。合同见 [试跑架子 Spec](../specs/lucy-20261102-e2e-independent-trial-scaffold-spec.md)。

试跑顺序：`npm run e2e:real:prepare` → `npm run e2e:product -- --target <id> --list` → 去掉 `--list`。`--list` 只打印目标、文件和证据层级。去掉 `--list` 的那一次不在本入口合同的完成定义里。该命令不是 PR 阻塞项，也不替代 `e2e:real:*` 或 `gate:customer-release`。

## 1. 怎么用本文档

```text
本指引（选对测试集） → 打开对应「分表」执行 → 报告落 inbox/ 或分表约定路径
```

1. 用 §2 对照「你要证明什么」→ 选定测试集 ID。  
2. 打开 §3 分表链接，按该分表 Phase / 用例跑。  
3. 分层与 `npm` 门禁总表仍以 [`docs/governance/test-layers-and-release-gates.md`](../governance/test-layers-and-release-gates.md) 为准；**本指引不替代三层模型**。  
4. 浏览器步骤默认仅在任务 / 分表明确要求时执行（[`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)）。

---

## 2. 测试集总表（分表索引）

| 测试集 ID | 分表 | 证明什么 | 层级侧重 | 典型触发 |
|---|---|---|---|---|
| `E2E-WEBUI` | [`suite-webui-browser.md`](suite-webui-browser.md) | WebUI 交互、术语、selector、主链路点击 | Platform（浏览器） | 改导航 / 按钮 / 连接 / 发布页文案 |
| `E2E-ONBOARD-EVAL` | [`suite-semantic-onboard-mcp-eval.md`](suite-semantic-onboard-mcp-eval.md) | 上传包接入后 MCP 可答，且对得上 gold | Platform + Business eval | 新 domain / 主题首跑或复跑 |
| `E2E-AGENT` | [`suite-agent-mcp.md`](suite-agent-mcp.md) | Agent + Lucy MCP 最终答案与证据包 | Business eval / Agent | release / SOW 可信门禁、`e2e:agent*` |
| `E2E-USER-JOURNEY` | [`suite-user-journey.md`](suite-user-journey.md) | 按真实用户逐步操作（WebUI 点击 / MCP 问数）；Agent 可执行剧本 | Platform + 人工/Agent 走查 | 要模拟用户操作、交付 Agent 自动化回归 |

配套（非独立测试集，被分表引用）：

| 文档 | 用途 |
|---|---|
| [`selector-contract.md`](selector-contract.md) | `E2E-WEBUI` 的 selector 事实源 |
| [`impact-map.json`](impact-map.json) | 路由/组件/API → WebUI E2E 用例 |
| [`changelog.md`](changelog.md) | E2E / selector 变更日志 |
| [`../governance/eval-quiz-conventions.md`](../governance/eval-quiz-conventions.md) | eval / gold **怎么写**（不是怎么跑 E2E） |
| [`../../evals/spider2_lite_sqlite/README.md`](../../evals/spider2_lite_sqlite/README.md) | Spider2-lite Pilot suite 资产与 npm 门禁（被 ONBOARD / AGENT 分表引用） |
| [`../plans/wo-202608-58-spider2-lite-sqlite-stress-harness.md`](../plans/wo-202608-58-spider2-lite-sqlite-stress-harness.md) | Spider2 工单背景；**跑 E2E 以本指引 + 分表为准** |

```mermaid
flowchart TB
  guide[e2e-sop_guide]
  guide --> webui[E2E-WEBUI]
  guide --> onboard[E2E-ONBOARD-EVAL]
  guide --> agent[E2E-AGENT]
  guide --> journey[E2E-USER-JOURNEY]
  layers[test-layers_and_gates]
  guide -.-> layers
  webui --> selector[selector-contract]
  onboard --> evals[evals_domain_gold]
  agent --> npmCmd[npm_e2e_agent]
```

---

## 3. 选用决策（一句话）

| 场景 | 选 |
|---|---|
| 只改了前端页面 / 文案 / data-testid | `E2E-WEBUI` |
| 新主题 YAML/Wiki 要进目标 Lucy，并要用 MCP 对 gold | `E2E-ONBOARD-EVAL` |
| StarRocks `sandbox.s2_*` / Spider2-lite Pilot 接入与 MCP vs gold | `E2E-ONBOARD-EVAL`（实例见分表 §14） |
| 要证明真实 Agent 端到端答案 + 证据包 / SOW | `E2E-AGENT` |
| Spider2-lite Pilot **Agent 抽样**（`e2e:spider2-lite:sample`） | `E2E-AGENT`（可选扩展，见分表 §5） |
| 要按真实用户逐步点 WebUI / 用 MCP 问数，并交给 Agent 复跑 | `E2E-USER-JOURNEY` |
| 只要 CI smoke / Docker 健康 | 不要用本 E2E 指引；直接看 `test-layers` 的 `smoke:p0*` |

可组合：例如主题首跑先 `E2E-ONBOARD-EVAL` 冒烟，release 再跑 `E2E-AGENT`。Spider2 Pilot 默认组合：**ONBOARD-EVAL（含 G-cat/G-rt/datapath）→ 可选 AGENT sample**；不进客户 headless / SOW Trust 硬门禁。

---

## 4. 各分表共同约定

| 约定 | 说明 |
|---|---|
| 目标环境 | 分表必须写明 `WEBUI_BASE` / `MCP_BASE`；**禁止** WebUI 与 MCP 跨实例混用 |
| 参数表 | 主题类分表用参数表（CONN_ID、SCHEMA、SMOKE_IDS…）；WebUI 分表用 fixture / selector 契约 |
| 产物 | 过程文件默认 `inbox/`；正式报告带元数据表 |
| 数据比对 | 各分表遵循[确定性脚本比对规则](../governance/DEVELOPMENT.md#data-comparison)，保留可复跑的逐项差异 |
| 阻断 | 分表内任一步失败即停，从失败 Phase 续跑，不跳过门禁 |
| 与三层关系 | Runtime / Platform / Business eval 仍相互不可替代；分表只声明自己覆盖哪些层 |

---

## 5. 新增测试集时

1. 在本文件 §2 总表追加一行（新 `E2E-*` ID）。  
2. 新增 `docs/qa/suite-<name>.md` 分表（含元数据、适用范围、步骤/用例、通过标准、产物路径）。  
3. 更新 [`README.md`](README.md) 与本指引交叉引用。  
4. 在 [`changelog.md`](changelog.md) 记一笔。  
5. 若引入可脚本化 gate，再在 `test-layers-and-release-gates.md` §2 登记命令。

---

## 6. 相关入口

- QA 目录地图：[`README.md`](README.md)  
- 测试分层与 npm 门禁：[`../governance/test-layers-and-release-gates.md`](../governance/test-layers-and-release-gates.md)  
- 旧主题接入路径桩：[`../runbooks/sop-semantic-upload-mcp-eval-e2e.md`](../runbooks/sop-semantic-upload-mcp-eval-e2e.md) → 现分表 `suite-semantic-onboard-mcp-eval.md`

## 7. 产品轨与镜像轨（2026-11-01）

产品 E2E 只有一条用户主线 `J25-01`，深度场景归入六类旁线：`CONN`、`SEM`、`ACCESS`、`OBSERVE`、`AGENT`、`LIFECYCLE`。主干与任一旁线都可以单独开跑，定义见 §0。Docker 或 ARM 上跑通即可作为产品证据。

| 既有测试集 | 产品轨归属 |
|---|---|
| `E2E-WEBUI` | `SEM` 的浏览器深度，以及页面、selector、术语 |
| `E2E-ONBOARD-EVAL` | `CONN` 加 `SEM` 的主题接入；最终答案引用 `AGENT` |
| `E2E-AGENT` | `AGENT`，承接 `UX-02`–`UX-06` |
| `E2E-USER-JOURNEY` | `J25-01` 的补充客户端证据 |

linux/amd64 镜像、Kubernetes、受保护 runner 和发布 readiness 是镜像轨。它们不阻塞产品用例是否完成，也不把缺镜像环境记成产品失败。客户发布门禁仍走 §8。

## 8. 真实用户 E2E 与客户上线门禁（Spec 20261018）

浏览器 contract 回归（`e2e:contract:release`，旧名 `e2e:release`）使用夹具实例，**不含**真实 Agent，不能签发客户发布。客户候选版本上线前必须由受保护 runner 执行 `npm run e2e:real:*` 三层证据并通过 `npm run gate:customer-release`；运行方式见 [`../runbooks/real-user-e2e.md`](../runbooks/real-user-e2e.md)，case 目录与分母见 `scripts/e2e/contracts/case-catalog.yaml`（冻结，`case-catalog.lock.json`）。缺能力一律 BLOCKED，不得改为 skip 或 pass。

证据是否齐读 [`e2e-release-checklist.md`](e2e-release-checklist.md)（10 行证据行，二元）。能力绿到阻塞线还是良好线读 [`business-eval-checklist.md`](business-eval-checklist.md)。两份清单只引用已有 case，不另设放行命令。链接完整性由 `npm run test:e2e-harness` 里的 `checklist-links.test.mjs` 检查。一次运行的颜色由 `npm run e2e:real:project-checklists -- --run inbox/e2e/<runId>/run.json` 写入该 run 的 `checklist-projection.json`。
