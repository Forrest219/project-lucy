# UAT-SUITE-WIDE-ROLE-CARTESIAN 夹具基线

## 1. 基础环境与资源档

- **隔离栈**：独立 Docker Compose 项目（如 `lucy-req0172-uat`），独立数据卷、端口与测试凭据；严禁污染生产或默认 `lucy-v0.35` 实例。
- **资源配额**：v1 保留 WRC 独立取证为 `2C/2Gi`；SC2 默认 `2C/4Gi`（与[规模基线](../../scale-baseline.md)通用门禁档一致）。两档独立记录，不用更宽资源跑次替代更严合同。WRC2-20 的条件取证仅在触发前置满足后用 HWS-05 正式 Tier 2 资源档。
- **基础数据档**：完整 `target-3m`（`≥ 12` 连接、`≥ 40` Schema、`≥ 3,200` 已启用表、`≥ 200` RLS 表、`≥ 200` 正式角色、`≥ 500` Agent）。

## 2. 专项宽角色与对照夹具

| 夹具对象 | 最低规格 | 用途 |
|---|---|---|
| 宽角色 `uat_role_wide_3k` | 含至少 1 个 `tables.allow` 分组覆盖 `≥ 200` 张已启用表，共享 1 条内联行策略谓词；另含 1 张单表差异化覆写表 | 验证 `WRC-01`（无 `N×P` 膨胀、单表覆写保真）与 `WRC-03`（预览线性化） |
| 关联 Agent 集合 | 至少 `20` 个启用状态的测试 Agent 绑定 `uat_role_wide_3k`（其中至少 1 个配置有效 MCP Token） | 构造 `200 表 × 20 Agent = 4,000` 组合以检验 `O(T × A)` 消除与 `WRC-07` MCP 真实问数 |
| 密集读面 | 至少 500 个 Agent 共用宽角色。另有角色交集、同名跨 Schema 和个人约束不同的测试身份 | 验证 WRC-05 中成员、角色组合、有效行和错误等价 |
| 负控超限草稿 | 同一分组构造 `33` 条互异谓词（如不同常量取值或合法列条件） | 验证 `WRC-02` 真实超限仍被 `MAX_PREDICATES_PER_DNF_ARM = 32` 拦截 |
| 模板批量请求清单 | 200 张启用表、10 个模板、至少 50 张被多模板引用。冻结每张表的模板引用，另加无模板与逐键失败对照 | 验证 WRC-04 的读模型、目录、判断次数及输出体积 |
| 凭据与重放 | create／PATCH／delete／copy／向导正反对照；可控时钟覆盖 5 分钟；填入 513 条签发记录验证 512 上限；重启前后同一 RACS 请求以及改身份／载荷对照 | 验证 WRC-03 生命周期、兼容旧确认及已记录操作幂等 |
| 权威版本 | 分别准备兼容载体和 WAL 的已确认快照，并保留可直接编辑内容树、未知能力和已证代次漂移。预览后分别改 Manifest、Overlay、目录能力、启用表、模板、角色或 Agent 个人约束 | 验证 WRC-03 的快确认、刷新草稿、严格复算和零写入 |
| 个人行限制测试 Agent | `/admin/agents/:userId` 中为 `40` 张表配置 1 条共享个人行限制 | 验证 `WRC-07`（`CTRL-01` `AgentDetail.tsx` 干净对照无退化） |
| 改前等价金样本 | 在 Wave 2/3 改动前的基线提交上导出 `listRowPolicyTables`、`authorization-summary` 与 `access-map` JSON 快照 | 用于 `WRC-05`、`WRC-06` 逐字段深等价比对 |

## 3. v2 专项夹具与复用顺序

本轮完成文档、锁／计时修复和本地回归，不运行规模 check／ensure、不造 UAT 数据、不构建镜像。将来获准执行时：先选档并运行现有 check，优先复用本机 Docker／OrbStack named volume 的克隆；只有数据水位缺口才补 ensure。资源限额不满足只调整 Compose 限额并保留卷，禁止重灌。v1／WRC2-01、02、05–12、18、19 与 GOV3 常规臂用 target-3m；仅 WRC2-03 与 GOV3-11 的10k模型上限、SC2-14规模翻倍需要相应更高水位。

| 对象 | 最低充分规格／核查 | 对应用例 |
|---|---|---|
| 20组策略宽角色 | 在既有target-3m上新增uat_专项对象；每组表集合、谓词、模板、可达Agent与预言机结果冻结；含2,800表宽绑定及200表×20Agent预览 | WRC2-01／02／06／18 |
| target-10k宽角色 | 复用已check通过底座，uat_role_wide_5k及支持规模合法完整预览；升档仅用于声明的用例 | WRC2-03、GOV3-11 10k臂 |
| 等价语料 | 固定v1预言机提交、10万次随机种子、工具数边界及legacy／跨连接／多义语料；增加全字段哈希金向量和版本升级／回退会话 | WRC2-07／08／11 |
| 分页与三页 | 冻结Agent／Role／Token每端点实际GET、参数与响应字段；五页为 `/admin/agents`、`/admin/roles`、`/admin/tokens`、`/admin/agents/:userId`、`/admin/roles/:roleId`；设置工具数3／6、规模原值／2倍和个人约束 | GOV3-R0、01／06／08／10／11 |
| 并发身份 | 独立管理员写入方、同权限观察者、被撤权查看者、另一项目／操作者、到期Token；项目/对象ID均用uat_前缀 | WRC2-09／10／19、GOV3-02／12 |
| 控制面故障 | 可恢复的读模型增量发布失败、全量重建失败／恢复、确认未提交、写窗超180s；记录注入点／恢复点／授权范围 | GOV3-12；缺受控注入记BLOCKED，不能人工重启冒充恢复 |

### 3.1 发布权威与快确认前置（不伪造证明）

1. 经现有产品发布→reload／激活ACK路径生成基线，冻结所有参与Manifest／Overlay覆盖清单、内容摘要、项目和内容根、能力记录、policyRev／templateRev／catalogRev与运行激活代次。保存实际使用的命令或API、响应及时间线，使用生产发布权威读取器复核已激活状态。
2. 核查预览编译读取的是同一不可变已验证输入，签发和保存消费均在共同围栏复核同代；仅持有锁、mtime、watcher或自填previewProof不足以成立。`baseline_missing`、作者树可直接改盘、能力证据未知分别记该臂BLOCKED，并归档产品接线与测试前置的不同原因。
3. 准备同源严格复算合法成功和已知漂移409零副作用对照。先跑真实HTTP的path=fast正例确认接线，再采40个以上有效快样本。合同 full 只取 `timingsMs.lockedVerifyMs`，以 evidence 的 `lockedVerifyBoundary` 与开始／结束时刻复核；WAL 为 fresh claim INSERT 前，兼容载体为恢复点临时文件首写前。`lockedRouteVerifyMs`、`publishWaitMs`、`lockedTotalMs` 单列，不能用 route 或旧 verifyMs 填 full。无 marker／unobserved、重放、拒绝或失败不计有效快样本。
4. 本轮后续授权已修复计时／锁重入 bug 并完成本地回归；受保护载体、真实权威签发／消费仍未实现，不能把 not_managed 硬改为 managed，也不能用单测冒充发布／激活夹具。本轮不做镜像验证或 UAT，S4及历史FAIL不变。该前置不把整套快确认开发纳入W2：其余范围仍归[独立Plan](../../../../plans/lucy-20261207-row-policy-fast-confirm-authority-plan.md)的数据门控与独立授权。无快夹具时保留SC-04性能臂BLOCKED与W2出口的既有边界，严格复算合法保存继续可用。

### 3.2 MCP 行集与连续负载

- 在角色受限表、个人受限表、未受该限制表各准备独立SQL可核对的允许／禁止行，使用已激活验证的物理字段或已发布具名指标。先证明真实Token可列来源、读定义、查到正例，再检查行过滤和表外拒绝；不要临时假设存在row_count。
- 连续负载先冻结脚本哈希、请求顺序、并发与间隔、预热、观察窗、资源和监督器阈值；从同一底座克隆基线／候选，按同编排执行并对齐进程树RSS、暂停／替换事件与请求ID。失败尝试与恢复后重跑均保留。原跑次两次RSS替换不能删除，后续间隔版成功也不能覆盖原密集负载风险。

## 4. 清理要求

- 将来跑次结束后还原对 `uat_role_wide_3k` 的临时编辑并清理负控草稿；保留独立 JSON 证据包与浏览器／API 分列计时表于对应 `runs/` 记录。
- 所有一次性容器通过显式项目名的 `docker compose -f deploy/compose/<file>.yml -p <name>` 管理，结束执行 down 保留 named volume；确认数据弃用后才可 down -v。不得裸 docker run 或遗留无主容器。
