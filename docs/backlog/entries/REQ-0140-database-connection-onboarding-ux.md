# REQ-0140：数据库接入工作流与 UI 体验升级（对标 Genloop 探查）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0140` |
| 类型 | `需求` |
| 优先级 | `P2` |
| 阶段 | `S0`（仅在未开 Spec 前暂记；2026-12-06 按 v1.5 字典由 S1 同步；开立 Spec 后以 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `—`（暂不排期；待后续立项排期） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。进入开发前须按 `DEVELOPMENT.md` 完成：需求澄清 → 独立 Spec → 配对 Plan → 终稿确权 → 委托人另发开发授权 |

## 来源与背景

- **提出日期／来源**：2026-11-30／委托人（xingchen）；基于对 [Genloop Connect a database](https://docs.genloop.ai/using-genloop/connections/connect-a-database) 功能与产品 UI 截图的竞品探查，对比 Lucy 现有连接概览（`webui/src/pages/connections/ConnectionOverview.tsx`）、新建连接抽屉（`webui/src/components/CreateConnectionDrawer.tsx`）及接入向导（`webui/src/components/onboarding/Step1ConnectDb.tsx`、`Step3SelectTables.tsx`）形成本次分析沉淀。
- **现象或痛点**：
  - Lucy 在企业级安全治理方面已具备明显优势（密码独立落盘 `.ktx/secrets`、端点冲突门禁、YAML diff 预览、删除前多维引用阻断检查），但“新建连接 → 读结构 → 选启用表 → 丰富语义”的交互偏工程表单化：数据库类型选择仅为 `<select>` 下拉框；选表阶段无法同屏预览列结构，也无法直观区分“已入语义”与“待增量接入”的表；长耗时元数据/语义同步缺少分阶段进度反馈。

## 对标探查结果（Genloop vs Lucy 现状）

调研来源：[Genloop — Connect a database](https://docs.genloop.ai/using-genloop/connections/connect-a-database)（含连接列表、Before You Start、引擎选择、连接详情、SSH 隧道、选表选列、Delta Onboarding、删除确认及业务上下文构建进度 UI）。

| 模块 | Genloop 做法 | Lucy 现状 | 参考价值 |
|---|---|---|---|
| **数据库类型选择** | 独立页面 + 4 列带品牌 Logo 引擎卡片网格，选中态高亮，底部固定主按钮 | `CreateConnectionDrawer.tsx` 与 `Step1ConnectDb.tsx` 均使用普通 `<select>` 下拉框，Doris / StarRocks 仅靠下方小字提示区分 | **高**（视觉辨识与引擎差异引导更清晰） |
| **接入前准备** | 选库页顶部默认折叠的 `BEFORE YOU START` 面板，含“邮件邀请同事代填凭据”与“按区域一键复制白名单 IP” | 无前置准备区，默认由当前操作人完成全部凭据填写 | **中**（SaaS 出口 IP 不适用私有化，可改造为只读授权 SQL 模板 / 连通自检提示） |
| **连接表单与网络** | 标识区与凭据区双卡片分组；内联 `Connect via SSH tunnel` 开关，打开后就地展开跳板机与 PEM 密钥上传；`Connect & Save` 校验通过直接进入选表 | 表单全部平铺在抽屉中，具备端点冲突门禁、密码独立落盘与 YAML diff 预览；**暂不支持 SSH 隧道** | **高**（SSH 隧道渐进式展开 + 分组排版；YAML diff 建议保留为治理/高级步骤） |
| **选表与选列** | **左右双栏 Master-Detail**：左栏选表，右栏实时展示并勾选该表字段（带 `Select all / Clear`）；右上角 `Refresh` 拉取库内漂移；底部汇总已选表数、列数与配额 | `Step3SelectTables.tsx` 为两列平铺表名卡片，仅显示字段总数，**无法在选表时查看或裁剪列** | **极高**（最直接的体验升级点） |
| **增量接入（Delta Onboarding）** | 再次打开连接时，已入上下文的表带绿色 `In Context` 徽章，只需勾选新增表做增量生成，不覆盖已有语义 | 依赖卡片内 Schema 行计数（库内表数／已发现表数／已启用表数）与跳转维护页，缺少“已入语义”与“待增量接入”的同屏直观区分 | **高**（适配企业分批扩表上线场景） |
| **语义构建进度** | 点击 `Generate memory` 后进入独立进度视图，顶部进度条 + 百分比，下方逐阶段展示状态（如 `Reading your tables` → `Finding relationships`） | 读表结构与目录刷新多为按钮 loading 或单行状态文案，异步过程透明度偏弱 | **中高**（降低长耗时操作的不确定感） |
| **删除连接** | 极简确认弹窗，直接级联删除凭据、语义与注册项 | `webui/server/project.ts` 与 `DeleteConnectionDrawer.tsx` 具备角色／用户／Wiki／语义资产引用阻断检查，支持分项选择清理范围 | **无需借鉴**（Lucy 企业级防误删明显更完善） |

## 期望方向（非实现承诺）

后续立项时可按优先级拆分为独立 Spec 或分阶段实施：

1. **双栏「表 + 列」联动选择器**：在接入向导选表步及启用表维护页引入“左表列表 + 右列预览/勾选”双栏布局，底部固定汇总选中表数与列数；首期可先做右侧列信息只读预览以辅助确认选表，中长期演进至列级裁剪/敏感列排除。
2. **增量接入状态徽章（Delta Onboarding）**：在选表视图中为“已启用且已有 Manifest / Overlay”的表标注清晰徽章，与“新发现／未启用”的表直观区分，支持分批次安全扩表。
3. **可视化引擎选择卡片网格与分组表单**：将数据库类型下拉升级为带引擎图标的卡片网格（清晰区分 StarRocks / Doris 与原生 MySQL）；表单按“连接标识”与“连接详情”分组；如后续支持堡垒机场景，采用开关就地展开的 SSH 隧道配置 + PEM 上传交互。
4. **分阶段异步进度视图**：在“读取表结构 → 写入 Manifest → 刷新目录 → 策略/执行层加载确认”链路中提供分阶段进度反馈，替代单一按钮 loading。
5. **可折叠接入前置提示（私有化适配版）**：在新建连接顶部提供默认折叠的前置指引面板，承载各引擎最小只读权限 `GRANT` SQL 模板与常见连通自检项（而非 SaaS 固定 IP 白名单）。

## 受影响画像

- `P2 治理方 ↑`（选表时可直接预览字段、分批增量扩表状态清晰、异步构建进度可预期）
- `P3 运维方 ↑`（引擎类型与只读权限指引更直观，同时完整保留既有安全门禁与防误删能力）

## 非目标与边界

- **不照搬过度简化的连接列表与删除弹窗**：保留 Lucy 连接概览页的连通健康探测、持续感知差异、策略/执行层同步状态与删除前引用阻断机制，仅做视觉降噪而非削减企业治理能力。
- **不照搬 SaaS 化固定出口 IP 白名单与邮件代填**：Lucy 当前以私有化／Docker／K8s 部署为主，出口 IP 取决于客户环境。
- **当前阶段边界**：本次仅登记需求池与探查结论，不立 Spec、不立 Plan、不改运行代码；若未来涉及一级/二级导航或页内分页 Tab 变更，须另行按 `DEVELOPMENT.md` 获委托人独立明示确认。

## 参考截图留档（2026-11-30 抓取自 Genloop 官方文档）

本地存档目录：`docs/backlog/entries/assets/REQ-0140/`（共 9 张 PNG，均来自 [Genloop — Connect a database](https://docs.genloop.ai/using-genloop/connections/connect-a-database)，供后续立项写 Spec 时对照 UI 布局与交互细节）。

1. **数据源列表页（Structured Data）**
   ![Structured Data 连接列表](assets/REQ-0140/01-data-sources-list.png)
2. **接入前准备面板（Before You Start）**
   ![Before you start 面板](assets/REQ-0140/02-before-you-start.png)
3. **步骤 1：数据库引擎选择卡片网格**
   ![选择数据库类型](assets/REQ-0140/03-database-type.png)
4. **步骤 2：连接详情双卡片表单**
   ![连接详情表单](assets/REQ-0140/04-connection-details.png)
5. **步骤 3：SSH 隧道内联开关展开**
   ![SSH 隧道配置](assets/REQ-0140/05-ssh-tunnel.png)
6. **步骤 5：双栏「表 + 列」联动选择器**
   ![双栏选表选列](assets/REQ-0140/06-select-tables-columns.png)
7. **增量接入（Delta Onboarding / `In Context` 徽章）**
   ![增量接入 In Context 徽章](assets/REQ-0140/07-delta-onboarding.png)
8. **删除连接确认弹窗（反例对照）**
   ![删除连接确认弹窗](assets/REQ-0140/08-remove-connection.png)
9. **步骤 6：分阶段语义构建进度视图**
   ![分阶段语义构建进度](assets/REQ-0140/09-business-context.png)

## 关联

- 竞品探查来源：[Genloop — Connect a database](https://docs.genloop.ai/using-genloop/connections/connect-a-database)
- 相关现有代码：`webui/src/pages/connections/ConnectionOverview.tsx`、`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/onboarding/Step1ConnectDb.tsx`、`webui/src/components/onboarding/Step3SelectTables.tsx`
- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：待立项
