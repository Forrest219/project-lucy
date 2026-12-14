# 指标分支合入 0.42：本机 Compose 匿名检查

| 项目 | 记录 |
|---|---|
| Suite / 日期 | `UAT-SUITE-METRIC-CATALOG` / 2026-12-12 |
| 本次总判定 | **BLOCKED**；只完成匿名只读子项，不代表 WebUI、受保护功能或整套 UAT 通过 |
| 用户本轮限制 | 委托人明确选择“不创建账户，本轮只完成合入和无需登录检查”；不创建/登录账户、不重试引导、不绕过鉴权 |
| 工作副本 | `/private/tmp/lucy-metric-v042-integration`；检查时主线 HEAD `76d374832689bca3795f19d561f974990cb1973d`，合流工作区为 dirty |
| 指标来源 | `feat/v0.50-metric-catalog` / `4405f686`，加本轮隔离树已冻结修正；实际执行文件逐个摘要见 overlay manifest |
| 运行形态 | **现有基础镜像 + 冻结只读源码/静态资源 overlay**；不是由最终合流提交重新构建的正式候选镜像，不主张候选镜像整套验收 |
| 基础镜像 | `project-lucy:0.42.0-pre-release-6bd7d09e`；ID `sha256:6e33382768b8a0cbe10668b1838e95e01ed2695ce881106de2f2b8c610078b87`，`arm64` |
| Overlay 身份 | 2392 个文件；manifest SHA256 `0c7e142c03050202e68accc0747549aa425b243ccbd6ff22770f410a73766c12`；`/app/BUILD_REVISION` 显式标记主线 SHA + `-dirty` |
| Docker / 数据档 | Docker Compose v5.1.2，本机 **lean**，专属新卷/合成 demo 数据；未执行规模、巡检性能或 MIP |
| 项目 / 地址 | `lucy-metric-v042-uat`；WebUI `http://127.0.0.1:55246`，MCP `:57846`，MySQL `:53346`，全部仅绑定 loopback |
| 启动方式 | `docker compose --env-file <仓外私密目录>/compose.env -p lucy-metric-v042-uat -f deploy/compose/docker-compose.demo.yml -f inbox/metric-integration-uat/compose.override.yml up -d --no-build --pull never` |
| 认证状态 | 匿名 `/api/auth/status` 为 `bootstrap`；**没有创建管理员、没有登录、没有发出 bootstrap 请求** |

## 已执行的匿名子项

以下均为真实隔离 Compose 进程的 HTTP 观察，只证明表列出的边界。原始回执与计时在 [anonymous-readonly-smoke.json](evidence/anonymous-readonly-smoke.json)。

| 子项 / 请求 | 结果 | API 耗时 | 判定范围 |
|---|---|---:|---|
| `GET /api/health` | 200；`gitSha=76d37483…1973d`、`gitDirty=true` | 41.15 ms | **PASS（匿名健康与 overlay 身份）** |
| `GET /api/version` | 200 | 11.76 ms | **PASS（匿名版本接口可达）** |
| `GET /api/auth/status` | 200；bootstrap | 25.59 ms | **PASS（未认领状态可观察）** |
| `GET /metrics` | 200，返回 HTML | 17.59 ms | **PASS（静态路由可达）**；没有浏览器渲染结论 |
| `GET /api/metrics` | 401 | 6.75 ms | **PASS（匿名清单读取受保护）**；没有验证获权读写 |
| `GET /api/metrics/health` | 401 | 11.28 ms | **PASS（匿名健康读取受保护）**；没有验证告警内容 |
| `GET /api/metrics/binding-options` | 401 | 12.56 ms | **PASS（匿名绑定候选读取受保护）**；没有验证候选内容 |

此表只有单次匿名 HTTP 计时；不计算页面体感、正式分位或与既有基线的性能通过判定。`/metrics` 返回 HTML 不等于页面已可用。

## 未执行与阻塞

| 范围 | 状态与原因 |
|---|---|
| `UAT-MCAT-R0` 完整环境前置 | **BLOCKED**：受保护场景需要管理员/浏览器，用户本轮限制不创建或登录账户 |
| 真实前台列表、新建/保存、编辑读回、状态切换、CSV 预检/确认、健康 warning 展示 | **BLOCKED**：CUA `getState` 返回 `apps=[]`、`browsers=[]`，明确错误为“Mac is locked and automatic unlock could not unlock it”。没有建立前台浏览器、没有设置/证明 1920×1080、没有页面截图或页面计时；未用后台浏览器替代 |
| 受保护 API CRUD、CSV 导入、同义词健康告警正向 | **NOT RUN（本轮范围外）**：依用户限制不创建/登录账户，未发送受保护写请求。API 脚本只是准备材料，未执行；匿名 401 不代替合法用户正向成交 |
| 原生 `.xlsx` 与新格式/资源/预检合同 | **NOT RUN**：当前合流实现仍仅 CSV，MC-G04 保留；本轮没有据 CSV 代码推定 Excel 已实现 |
| 原子写、跨域故障、字段往返、ACL 全矩阵、完整 E1–E9、500 指标/2000 表性能、MIP | **NOT RUN**：本次为无需登录的合流检查，没有执行这些套件用例 |

CUA 原始阻塞文字登记在 [browser-blocker.json](evidence/browser-blocker.json)。因此本跑次不支持将任何 WebUI 面标为 PASS，不支持将需求推进 S5，也不支持整套 PASS / PASS WITH GAP。

## 自动审批与后续用户限制

首次尝试执行本轮 `bootstrap.mjs` 时，**自动审批审查拒绝了“创建隔离测试管理员并保存会话凭据”这一动作**。审查理由是：创建/授予管理员账户与会话属于访问权限变更，用户此前仅明确要求合入功能，没有明确授权创建管理员；隔离本地环境不能代替具体授权。

拒绝发生于进程创建之前，没有账户创建或 bootstrap 请求。没有通过关闭鉴权、借用其他实例/凭据、改用 UI 或间接执行绕过。随后用户明确选择本轮不创建账户，仅完成合入与无需登录检查，本跑次遵守该限制，不再询问或重试。审查与限制记录见 [approval-blocker.json](evidence/approval-blocker.json)。

## 身份与清理证据

- [overlay-manifest.json](evidence/overlay-manifest.json)：冻结源码与静态资源逐文件 SHA256。
- [base-image.txt](evidence/base-image.txt)、[readiness-health.json](evidence/readiness-health.json)：基础镜像与实际 HTTP 身份。
- [compose.override.yml](evidence/compose.override.yml)、[compose-resolved.json](evidence/compose-resolved.json)、[compose-up.log](evidence/compose-up.log)：仅本项目端口/卷、全部无 build/pull、保留镜像 Linux node_modules；未挂载 Mac node_modules。
- [compose-ps-before-down.jsonl](evidence/compose-ps-before-down.jsonl)：本项目服务状态；[compose-down.log](evidence/compose-down.log)、[compose-ps-after-down.jsonl](evidence/compose-ps-after-down.jsonl)：按同一 Compose 参数执行 down，核对本项目无残留容器。
- [retained-volume.txt](evidence/retained-volume.txt)：保留 named volume `lucy-metric-v042-uat-data`；未执行 `down -v`，未控制其他项目。

没有创建指标/导入数据，故没有指标对象清理项。私密引导文件仅存仓外 0700 目录、0600 文件，未打印或收入证据。Docker 生命周期清理完成后，此跑次结束；前台验证和受保护功能仍保持上述未验证状态。

归档说明：Compose stdout 日志仅清理行尾空格，事件顺序与正文未改；镜像与源码 overlay manifest 保持原始内容。
