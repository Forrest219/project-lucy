# 指标页原型收敛与原生 Excel 开发记录（2026-12-12）

> 本文保留开发阶段历史快照。其后委托人已授权隔离 Docker／临时身份并完成实测；当前三项需求为 S4.2、套件判定 FAIL，详见[最新 UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。

关联 [REQ-0241 v1.2](../specs/lucy-20261211-metric-webui-form-spec.md)、[实施 Plan](../plans/lucy-20261211-metric-webui-form-plan.md) 与 [Readdy V7 一致性审阅](2026-12-12-metric-catalog-readdy-prototype-review.md)。委托人已批准审阅建议并授权开发，明确暂时不建 Docker。本轮在 `lucy-v0.42` 工作区落地，未创建账户，未改导航、运行鉴权或发布流；未提交或推送本轮变更。

## 已落地

- 指标清单保留单主表、搜索与三个筛选、治理状态和绑表进度分列。复用现有 PageHeader、DataGridShell、Button、StatusPill、AsyncRegion；使用既有深灰主按钮和壳层，补最近更新、完整同义词披露与负责人列最小宽度。
- 引用健康检查独立加载、失败明示未知并可单独重试，清单不等待巡检；清单刷新失败保留旧数据。导入后的刷新失败会通知调用方，不再误报刷新成功。
- 编辑抽屉沿用 SideDrawer。基础口径展开、两块可选区折叠；四项人工必填即可保存中文口径，英文标识自动生成且可修改。选项刷新不覆盖输入，关闭未保存修改需确认，保存失败保留输入；未修改的绑定和未暴露元数据保持往返，实际切表清理旧引用，绑定状态由引用内容计算。
- 原生 `.xlsx` 主入口与 UTF-8 CSV 兼容入口：七列文本格式模板、填写说明、单个可见工作表、列映射、明确忽略额外列、旧中文域的显式规范值选择、隐藏与筛选行计数、逐行源位置和修复建议。
- 惰性可取消 worker 使用固定版本 `fflate 0.8.3` 和 `saxes 6.0.0`。ZIP 中央目录与本地头、CRC、实际流式解压量、累计 XML 节点、实际坐标和业务行数受限；不先构建整本工作簿。拒绝实际公式及缓存、错误值和不合适的单元格类型，纯文本公式保持文本。
- 后端兼容旧 CSV，新增规范化行 JSON，独立重验白名单、字段类型、四必填、重复 ID、500 行与 2 MiB。行错默认零写；显式部分导入后重新预检；已认证和已废弃始终受保护；提交时在域锁内重读候选并核对预检摘要。跨域 I/O 部分失败返回实际已写、失败、待重试清单。
- HTTP 环境不依赖 `crypto.subtle` 或 `randomUUID` 才能完成主路径；客户端内容指纹只负责交互新鲜度，最终校验和摘要由服务端负责。提交无回执时作废旧确认并要求核对，不把网络取消描述成事务撤销。

主要代码为 [Metrics](../../webui/src/pages/Metrics.tsx)、[MetricDrawer](../../webui/src/components/metrics/MetricDrawer.tsx)、[MetricImportModal](../../webui/src/components/metrics/MetricImportModal.tsx)、[导入解析模块](../../webui/src/components/metrics/import/metric-import.ts)、[OOXML 模块](../../webui/src/components/metrics/import/metric-xlsx.ts)、[规范化请求](../../webui/server/metric-import-request.ts)、[导入路由](../../webui/server/metrics.ts) 与 [存储导入](../../webui/server/metric-store.ts)。

## 自动化验证

| 检查 | 本轮结果 |
|---|---|
| 定向 Vitest | **52/52，7 文件通过**：页面 8、抽屉 7、解析/worker/导入交互 22、API/存储 15 |
| `npm run typecheck` | 通过 |
| `npm run build` | 通过，含现有资源预压缩；tsx IPC 需沙盒外执行构建后处理，未使用 Docker |
| `lint:design-system`、`lint:terminology`、`lint:ia-boundary`、`lint:url-driven-input`、`lint:copy-surfaces` | 通过 |
| `lint:spec-docs` | 通过；完整浏览器合同槽仍为未执行，局部开发证据另列 |
| `lint:button-feedback` | 未通过：既有 `server/admin/roles.ts:4990` 的 B4（`writeAccessYaml()` 回执未核对）；该文件相对 HEAD 无 diff，本轮不修改角色管理 |
| 下载的原生模板 | 浏览器下载成功；独立用 ZIP/XML 读取核对 CRC、指标清单/填写说明两个工作表、七列表头与文本格式 |

定向用例覆盖：健康失败/慢响应不阻塞清单、导入后刷新失败、四必填与非 HTTPS 标识生成、选项刷新不丢编辑、未保存确认、隐藏字段往返、切表清引用；文件伪装、公式缓存/类型、单元格定位、500 行及实际物理范围、累计 XML 节点、中央目录；worker 取消/超时后迟到读取、策略变更失效、未知提交核对、部分回执刷新；服务端保护/竞态/默认零写/显式部分导入/大请求/第二域写失败及恢复。

## 真实前台开发检查

使用可见内嵌浏览器和本机回环服务，保留浏览器默认桌面视口。前端为构建后的真实 Lucy 页面，指标 API 使用真实 `registerMetricRoutes` 与真实文件存储；项目数据仅在 `inbox/metric-webui-implementation/fixture`，连接配置为空。只有隔离夹具的请求使用既有开放模式合同，无账号写入、无已有实例接入。其他服务不在本轮验证范围。

| 操作 | 直接观察结果 | 前端观测耗时 | 同场 API 耗时 |
|---|---|---|---|
| 构建页导航→主内容 | 表格、双状态、更新时间与三个筛选可见 | 355 ms | 列表 5.39 ms；健康 7.53 ms（独立） |
| 四必填纯文字指标保存 | 中文名自动生成标识，列表新增，草稿且未绑表 | 329 ms（开发页） | POST 10.65 ms，随后列表 3.72 ms |
| 伪装 `.xlsx` | 就地说明结构损坏，预检不可用，可下载模板或重选 | 未做独立计时 | 无导入请求 |
| 合法 `.xlsx` 选择→映射 | 七列自动建议映射，选择“指标清单”，显示两行；恢复路径成交 | 174 ms | 本地 worker，无 API |
| Excel 预检→报告 | 拟新建 1、受保护 1，尚未写入 | 328 ms | 3.59 ms |
| Excel 确认→实际回执 | 已新建 1、受保护 1；完成后新指标可见，认证指标保持保护 | 345 ms | 提交 7.57 ms；列表刷新 5.04 ms |
| CSV 选择→映射 | 七列、CSV 工作表、一行可见 | 165 ms | 本地 worker，无 API |
| CSV 预检→报告 | 拟新建 1、行错 0 | 349 ms | 2.24 ms |
| CSV 确认→实际回执 | 已新建 1，完成后清单可见 | 2934 ms | 提交 8.71 ms；列表刷新 8.90 ms |
| 模板下载 | 构建版下载成功，弹窗保持打开 | 未做独立计时 | 本地生成，无 API |
| 搜索零结果→恢复 | 显示 0/6、原因与清除筛选入口；清空后恢复六条 | 未做独立计时 | 客户端筛选 |

前端数据是单次从动作到 DOM/AX 可见的工具观测，含浏览器观测开销，人工填写/确认等待不计入；不是 p95，也不是 SC-06 的各 100 条规模性能结论。首次 Vite 开发环境发生依赖优化和源码热更新重载，相关中断尝试未作为导入成功证据；后续改用构建资源完成 Excel/CSV 路径。

前台核对后的清单为六条：三条初始样本、纯文字新建、Excel 新建和 CSV 新建；认证指标数量保持一条。临时前后台服务已关闭，15173/15174 无监听；未留下 Docker 栈。

## 开发阶段边界（历史快照）

本轮完成已授权的页面收敛与原生导入开发验证，不代表整个指标套件已收口。当时 REQ-0241 为 S3、Docker UAT 尚未执行；此处只记录该阶段，已由后续 S4.2／FAIL 跑次取代。各 100 条 Excel/CSV 的正式性能臂、完整 E1–E9/格式边界矩阵、真实权限会话及套件关联差异仍须在对应验收中核对。REQ-0240 的 Schema/格式字段及既有跨域移动事务差异、REQ-0242 的其余巡检/MCP 差异，不因本轮页面通过而关闭；本轮未扩大至 0.45 职责分授或 0.50 Evals。
