# P1-75 X0 页面 × 二级 Tab × 首读 API × 503 原因矩阵

| 元数据 | 内容 |
|---|---|
| 文档名称 | P1-75 X0 页面 × 二级 Tab × 首读 API × 503 原因矩阵 |
| 文档类型 | Other（UAT 覆盖矩阵；SC-09／UAT-READ-RES-09 分母来源） |
| 版本 | **v1.0-sealed**（096-x0-fix 差集清除；可作为 09 分母封存） |
| 撰写日期 | 2026-11-24（Aide 草稿）；2026-11-29 非作者复核；2026-11-29 差集清除封存 |
| 撰写人 | Aide（草稿）；096-doc 席（非作者复核）；096-x0-fix 席／Composer（差集清除） |
| 委托人 | xingchen |
| 基于材料 | `webui/src/app/navigation.ts`（27 个侧栏入口）；[`06-navigation-ia.md`](../../../../../webui/docs/06-navigation-ia.md)；`webui/src/app/App.tsx` 路由表；`webui/src/pages/**` 与 `webui/src/components/WikiEditView.tsx` 中 `role="tablist"`／分段控件静态检索；`webui/src/lib/displayQueryOptions.ts`；[`UAT-SUITE-PAGE-OPEN`](../page-open-exceptions/suite.md) PO-01／PO-02 及[2026-11-18 跑次](../page-open-exceptions/runs/2026-11-18-cursor-page-open-after-fix.md)；[P1-75 Spec v1.4 §2.5／附录 A](../../../../specs/lucy-20261123-interactive-read-resilience-spec.md)；授权 [`2026-11-29-c-d-scale-uat-authorization.md`](../../../../reviews/2026-11-29-c-d-scale-uat-authorization.md)（D3-A） |
| 适用范围 | Plan X0：为 X1 判定器升级与 X6 全矩阵混压冻结覆盖清单。**096-x0-fix 已清阻断差集**；本版可作为 UAT-READ-RES-09 分母封存（≠ UAT PASS；≠ 可上线） |
| 输出位置 | `docs/qa/uat/suites/interactive-read-resilience/x0-page-tab-api-503-matrix.md` |

## 0. 状态与闸门

- **状态：差集已清 → v1.0 分母封存。** 对账与闭合见 §5／§5.1；09-F 改前臂 inbox 缺失另见 [`09f-prechange-arm-rerun.md`](09f-prechange-arm-rerun.md)（**不阻断**分母封存，**阻断** 09-F 改前臂现证）。
- 本文件登记覆盖清单。首读 API／原因码／自动探测已经前端静态路径＋本机 demo（`127.0.0.1:55176`）浏览器抽样＋`webui/server` 出口对账核对；不再保留「候选／待核」作为开项。
- 不改导航：本表只读取 `navigation.ts`，不增删改任何菜单项或 tab。
- 取消 PO-02 的 6-tab 上限：已知 `tablist` 与分段控件全部逐格列出。
- 开发授权已获得（2026-11-24；体量原则推进授权 2026-11-29 D3-A）；本文件＝X0 分母封存，≠ UAT PASS、≠ 可上线。

| 复核签收 | 内容 |
|---|---|
| 复核者（非作者） | 096-doc 席（2026-11-29：存在差集） |
| 差集清除 | 096-x0-fix 席（Composer；2026-11-29） |
| 结论 | **差集已清**（D-04／D-06／D-07／D-08／D-10／PO-03／MCP 稳定码闭合；可作 09 分母封存） |

## 1. 摘要

| 分区 | 说明 | 行数 |
|---|---|---|
| A 侧栏 | `navigation.ts` 全部 27 个入口（含每个已知 tab／分段控件逐格） | 45 |
| B 非侧栏路由 | `App.tsx` 中非侧栏、非重定向的页面路由（含带参数详情页占位行） | 45 |
| C 重定向兼容路由 | 仅核对落点，不计 503 分母 | 9（含 `/admin/audit-sources`） |
| **合计** | | **98**（B 读分母行少 1；C 多 1；Wiki 条件 tab 2 行改「不计分母」） |

- 侧栏入口 27 个；加 `/help` 为 28（D-05 已解释）。
- PO-03 详情行已回填本机 demo／规模夹具真实 id（见 §3.2）。
- 页内 Tab：本机 demo 浏览器已核对 usage／access-map／agents／audit／ops/calls／agent 详情／catalog 表编辑；Wiki Markdown／Preview tablist **当前不可达**（`previewTab` 恒 false），两行改「不计读 503 分母」。
- 交叉格裁定：usage／access-map **书面免除独立交叉行号**；UAT 09 须在同页会话覆盖二维笛卡尔积（见 D-08）。

## 2. 图例

**全页通用（G，每一行隐含，不逐行重复）：** 鉴权读 `/api/auth/status` 的 `AUTH_STATE_UNAVAILABLE`／`AUTH_CONFIG_UNAVAILABLE`（C）；生命周期 `SERVICE_DRAINING`（B）、`warming_up`（B）。`readyz` 的 `stuck` 属 B 类自愈入口，不计页面读失败。

| 缩写 | 原因码（Spec 附录 A） | 类别 |
|---|---|---|
| DSB-R | `DISPLAY_SNAPSHOT_BUSY`／`metadata_overdue`、`digest_overdue`、`build_wait_timeout`、`build_capacity`、`generation_changed`、`context_mismatch`、`reconcile_failed`（持续越过 D_max 转 `DISPLAY_RECONCILIATION_FAILED`，拟，X1 冻结） | A（越界核验错误型转 C） |
| DSB-W | `DISPLAY_SNAPSHOT_BUSY`／`write_pending` | B（暂定上限 180 秒） |
| RT-R | `EXECUTION_RUNTIME_RELOADING`、`EXECUTION_RUNTIME_NOT_LOADED` | B（至多 60 秒） |
| PQ | `PROBE_QUEUE_FULL`、`PROBE_QUEUE_TIMEOUT` | `purpose=automatic` 为 A；`purpose=manual` 为 D |
| AUD-C | `AUDIT_UNAVAILABLE`、`META_AUDIT_STORE_UNAVAILABLE`、`META_AUDIT_WRITE_FAILED`、`config_audit_unavailable`、`skill_audit_unavailable` | C |
| SEC-C | `AUTH_STATE_UNAVAILABLE`、`SECURITY_STORE_UNAVAILABLE`、`STORE_UNAVAILABLE`、`RECONCILIATION_READ_REFUSED`、`RECONCILIATION_SECURITY_STORE_UNAVAILABLE` | C |
| CFG-C | `AUTH_CONFIG_UNAVAILABLE`、`ERR_QUERY_ARTIFACT_KEY_MISSING` | C |
| KTX-R | `KTX_CLI_ERROR`（读取路径；用户主动测试、验证、重建动作为 D） | C |
| ARG-C | `ACCESS_RECOVERY_REQUIRED` | C |
| QB-C | `question_budget_unavailable`（MCP 问数路径，非页面读） | C |
| 无 | 该路由处理链无独立 503 出口（通用 G 仍适用）；已对账 `webui/server` | — |

「自动探测？」：页面加载或 tab 切换自动发起、会进入探测队列的请求（Spec §2.5 OQ-4）。

## 3. 矩阵

### 3.1 A 侧栏路由（`navigation.ts`）

| 编号 | 页面 path | label | 二级 tab | 首读 API | 可能 503 原因码 | 附录 A 类别 | 自动探测？ | 备注 |
|---|---|---|---|---|---|---|---|---|
| X0-001 | `/overview` | 系统概览 | — | `/api/project`、`/api/sources`、`/api/admin/agents?view=roster&projection=summary`、`/api/diff`、`/api/eval/runs/summary?days=30` | DSB-R、DSB-W、RT-R | A／B | 否 | SC-08 四页之一；概览不触发 purpose=automatic |
| X0-002 | `/ops/calls` | 调用监控 | 时间窗口：近 1 小时 | `/api/ops/call-monitor?range=1h｜24h｜7d｜30d` | 无（本路由无独立 503；通用 G） | — | 否 | 分段控件 role=tablist；30 秒自动刷新属读取路径 |
| X0-003 | `/ops/calls` | 调用监控 | 时间窗口：近 24 小时 | `/api/ops/call-monitor?range=1h｜24h｜7d｜30d` | 无（本路由无独立 503；通用 G） | — | 否 | 分段控件 role=tablist；30 秒自动刷新属读取路径；demo 默认近 24 小时 |
| X0-004 | `/ops/calls` | 调用监控 | 时间窗口：近 7 天 | `/api/ops/call-monitor?range=1h｜24h｜7d｜30d` | 无（本路由无独立 503；通用 G） | — | 否 | 分段控件 role=tablist；30 秒自动刷新属读取路径 |
| X0-005 | `/ops/calls` | 调用监控 | 时间窗口：近 30 天 | `/api/ops/call-monitor?range=1h｜24h｜7d｜30d` | 无（本路由无独立 503；通用 G） | — | 否 | 分段控件 role=tablist；30 秒自动刷新属读取路径 |
| X0-006 | `/admin/usage` | 使用概况 | 使用视图：数据访问 | `/api/admin/governance/overview|agents|tokens?hours=`（view=access） | AUD-C、SEC-C | C | 否 | 交叉积由 UAT 同页覆盖；默认 view=数据访问 |
| X0-007 | `/admin/usage` | 使用概况 | 使用视图：界面使用 | `/api/admin/ui-usage/overview?hours=`（view=interface） | AUD-C、SEC-C | C | 否 | 交叉积由 UAT 同页覆盖 |
| X0-008 | `/admin/usage` | 使用概况 | 时间窗口：24 小时 | 同上（hours=24｜168）；默认 7 天 | AUD-C、SEC-C | C | 否 | demo 默认 7 天；交叉积 UAT 同页覆盖 |
| X0-009 | `/admin/usage` | 使用概况 | 时间窗口：7 天 | 同上（hours=24｜168）；默认 7 天 | AUD-C、SEC-C | C | 否 | demo 默认 7 天；交叉积 UAT 同页覆盖 |
| X0-010 | `/admin/ops-steps` | 运维步骤 | — | `/api/admin/ops-steps` | 无 | — | 否 | — |
| X0-011 | `/connections` | 连接概览 | — | `/api/project`、`/api/sources`、`/api/admin/mcp-runtime/status`、`/api/catalog/reloads`、卡片就绪后 `live-schemas?purpose=automatic` | DSB-R、DSB-W、PQ、KTX-R | A／B／C／D | 是（purpose=automatic） | 唯一页载自动探测分母；手动 refresh 归 D |
| X0-012 | `/connections/enabled-tables` | 启用表范围 | — | `/api/connections`、`/api/connections/:id/tables`、`/api/sources` | DSB-R、DSB-W、KTX-R | A／B／C | 否 | P1-80 三态诚实；不走 purpose=automatic |
| X0-013 | `/catalog` | 语义资产 | — | `/api/sources`（display） | DSB-R、DSB-W、KTX-R | A／B／C | 否 | SC-08 四页之一 |
| X0-014 | `/wiki` | 业务 Wiki | 编辑／预览切换（条件显示）：Markdown | `/api/wiki`、`/api/wiki/directories` | —（不计读分母） | — | 否 | 不计读 503 分母：previewTab 恒 false，tablist 不可达 |
| X0-015 | `/wiki` | 业务 Wiki | 编辑／预览切换（条件显示）：Preview | `/api/wiki`、`/api/wiki/directories` | —（不计读分母） | — | 否 | 不计读 503 分母：previewTab 恒 false，tablist 不可达 |
| X0-016 | `/skills` | 业务 Skill | — | `/api/skills?includeContent=false` | skill_audit_unavailable | C | 否 | 无 /skills/:id Route（D-03） |
| X0-017 | `/publish/workbench` | 发布工作台 | — | `/api/diff`、`/api/semantic-assets/releases?businessChangesOnly=true&limit=5` | DSB-R、DSB-W、RT-R | A／B | 否 | 写入 PUBLISH_COORDINATOR_BUSY 归 D |
| X0-018 | `/publish/history` | 发布记录 | — | `/api/semantic-assets/releases` | 无 | — | 否 | — |
| X0-019 | `/eval/cases` | 评测用例 | 评测域（动态分段控件，每个 domain 一格） | `/api/eval/domains`、`/api/eval/cases/:domain` | 无 | — | 否 | demo 域 demo_superstore；role=group |
| X0-020 | `/eval/runs` | 运行历史 | — | `/api/eval/domains`、`/api/eval/runs` | 无 | — | 否 | — |
| X0-021 | `/eval/monitor` | 趋势监控 | 时间窗口：7d | `/api/eval/domains`、`/api/eval/monitor/config`、monitor trend/field 等 | 无 | — | 否 | role=tablist；Domain 下拉非 tab |
| X0-022 | `/eval/monitor` | 趋势监控 | 时间窗口：30d | `/api/eval/domains`、`/api/eval/monitor/config`、monitor trend/field 等 | 无 | — | 否 | role=tablist；Domain 下拉非 tab |
| X0-023 | `/eval/monitor` | 趋势监控 | 时间窗口：90d | `/api/eval/domains`、`/api/eval/monitor/config`、monitor trend/field 等 | 无 | — | 否 | role=tablist；Domain 下拉非 tab |
| X0-024 | `/eval/field-questions` | 现场提问 | — | `/api/eval/field-questions` | 无 | — | 否 | — |
| X0-025 | `/eval/security-candidates` | 安全评测候选 | — | `/api/eval/security-candidates` | 无 | — | 否 | — |
| X0-026 | `/admin/agents` | Agent | 统计时间窗：近 7 天 | `/api/admin/agents?view=roster&projection=summary&range=`、`/api/admin/roles`、`/api/admin/agents/statistics?range=` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | `role=tablist`；名册写后首读也须覆盖 |
| X0-027 | `/admin/agents` | Agent | 统计时间窗：近 14 天 | `/api/admin/agents?view=roster&projection=summary&range=`、`/api/admin/roles`、`/api/admin/agents/statistics?range=` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | `role=tablist`；名册写后首读也须覆盖 |
| X0-028 | `/admin/agents` | Agent | 统计时间窗：近 30 天 | `/api/admin/agents?view=roster&projection=summary&range=`、`/api/admin/roles`、`/api/admin/agents/statistics?range=` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | SC-08 四页之一；默认近 30 天（`DEFAULT_AGENT_STATS_RANGE`） |
| X0-029 | `/admin/tokens` | Token 凭据 | — | `/api/admin/tokens` | SEC-C | C | 否 | — |
| X0-030 | `/admin/roles` | 角色权限 | — | `/api/admin/roles?includeTemplates=false` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | SC-08 四页之一 |
| X0-031 | `/admin/row-policies` | 行权限视图 | 表范围（分段控件）：全部表 | `/api/admin/row-policy/views/tables` | 无 | — | 否 | role=group |
| X0-032 | `/admin/row-policies` | 行权限视图 | 表范围（分段控件）：仅受限表 | `/api/admin/row-policy/views/tables` | 无 | — | 否 | role=group |
| X0-033 | `/admin/access-map` | 访问关系图 | 统计窗口：24h | `/api/admin/access-map`（window／view） | AUD-C、SEC-C | C | 否 | demo 标签近 24h／7d／30d；默认近 7 天；交叉积 UAT 同页覆盖 |
| X0-034 | `/admin/access-map` | 访问关系图 | 统计窗口：168h | `/api/admin/access-map`（window／view） | AUD-C、SEC-C | C | 否 | demo 标签近 24h／7d／30d；默认近 7 天；交叉积 UAT 同页覆盖 |
| X0-035 | `/admin/access-map` | 访问关系图 | 统计窗口：720h | `/api/admin/access-map`（window／view） | AUD-C、SEC-C | C | 否 | demo 标签近 24h／7d／30d；默认近 7 天；交叉积 UAT 同页覆盖 |
| X0-036 | `/admin/access-map` | 访问关系图 | 视图：关系图 | `/api/admin/access-map`（window／view） | AUD-C、SEC-C | C | 否 | demo 标签近 24h／7d／30d；默认近 7 天；交叉积 UAT 同页覆盖 |
| X0-037 | `/admin/access-map` | 访问关系图 | 视图：数据表 | `/api/admin/access-map`（window／view） | AUD-C、SEC-C | C | 否 | demo 标签近 24h／7d／30d；默认近 7 天；交叉积 UAT 同页覆盖 |
| X0-038 | `/admin/audit` | 访问日志 | 访问日志视图：问询记录 | `/api/admin/audit/turns`、`/api/admin/audit/status` | AUD-C、SEC-C、DSB-R | A／C | 否 | tab=turns |
| X0-039 | `/admin/audit` | 访问日志 | 访问日志视图：调用流水 | `/api/admin/audit`、`/api/admin/audit/status` | AUD-C、SEC-C、DSB-R | A／C | 否 | tab=calls |
| X0-040 | `/admin/mcp-playground` | MCP 调试台 | 任务（`mode` 参数）：连通检查（`live-smoke`） | `/api/admin/mcp-runtime/status`、agents roster summary；任务触发 live-smoke／acl-preview | MCP_ENDPOINT_UNAVAILABLE、RT-R、DSB-R | D／B／A | 否 | 稳定码已落地；任务为 radio 非 tablist |
| X0-041 | `/admin/mcp-playground` | MCP 调试台 | 任务（`mode` 参数）：表访问预演（`dry-run`） | `/api/admin/mcp-runtime/status`、agents roster summary；任务触发 live-smoke／acl-preview | MCP_ENDPOINT_UNAVAILABLE、RT-R、DSB-R | D／B／A | 否 | 稳定码已落地；任务为 radio 非 tablist |
| X0-042 | `/admin/config-audit` | 配置审计 | — | `/api/admin/config-audit` | config_audit_unavailable | C | 否 | — |
| X0-043 | `/admin/branding` | 品牌外观 | — | `/api/branding` | 无 | — | 否 | — |
| X0-044 | `/admin/accounts` | 登录账户 | — | `/api/admin/admins` | SEC-C | C | 否 | — |
| X0-045 | `/admin/version` | 版本信息 | — | `/api/health` | 无 | — | 否 | — |

### 3.2 B 非侧栏路由（`App.tsx`，含详情页占位）

| 编号 | 页面 path | label | 二级 tab | 首读 API | 可能 503 原因码 | 附录 A 类别 | 自动探测？ | 备注 |
|---|---|---|---|---|---|---|---|---|
| X0-046 | `/connections/test` | 连通测试（兼容页） | — | `/api/connections`（页载）；test 为用户动作 | DSB-R、KTX-R | A／C | 否 | test 手动归 D |
| X0-047 | `/catalog/demo-mysql/dataforai/superstore_orders` | 表语义编辑 | demo-mysql／dataforai／superstore_orders | `/api/sources/demo-mysql/dataforai/superstore_orders`（及 diff／校验按 tab） | DSB-R、DSB-W、KTX-R | A／B／C | 否 | PO-03 已回填 |
| X0-048 | `/catalog/demo-mysql/dataforai/superstore_orders` | 表语义编辑 | 在线编辑：基础语义 | `/api/sources/demo-mysql/dataforai/superstore_orders`（及 diff／校验按 tab） | DSB-R、DSB-W | A／B | 否 | PO-03 已回填 |
| X0-049 | `/catalog/demo-mysql/dataforai/superstore_orders` | 表语义编辑 | 在线编辑：字段 | `/api/sources/demo-mysql/dataforai/superstore_orders`（及 diff／校验按 tab） | DSB-R、DSB-W | A／B | 否 | PO-03 已回填 |
| X0-050 | `/catalog/demo-mysql/dataforai/superstore_orders` | 表语义编辑 | 在线编辑：指标 | `/api/sources/demo-mysql/dataforai/superstore_orders`（及 diff／校验按 tab） | DSB-R、DSB-W | A／B | 否 | PO-03 已回填 |
| X0-051 | `/catalog/demo-mysql/dataforai/superstore_orders` | 表语义编辑 | 在线编辑：分群 | `/api/sources/demo-mysql/dataforai/superstore_orders`（及 diff／校验按 tab） | DSB-R、DSB-W | A／B | 否 | PO-03 已回填 |
| X0-052 | `/catalog/demo-mysql/dataforai/superstore_orders` | 表语义编辑 | 在线编辑：关联 | `/api/sources/demo-mysql/dataforai/superstore_orders`（及 diff／校验按 tab） | DSB-R、DSB-W | A／B | 否 | PO-03 已回填 |
| X0-053 | `/catalog/demo-mysql/dataforai/superstore_orders` | 表语义编辑 | 变更详情视图：YAML Diff | `/api/sources/demo-mysql/dataforai/superstore_orders`（及 diff／校验按 tab） | DSB-R、DSB-W | A／B | 否 | PO-03 已回填 |
| X0-054 | `/catalog/demo-mysql/dataforai/superstore_orders` | 表语义编辑 | 变更详情视图：YAML | `/api/sources/demo-mysql/dataforai/superstore_orders`（及 diff／校验按 tab） | DSB-R、DSB-W | A／B | 否 | PO-03 已回填 |
| X0-055 | `/catalog/demo-mysql/dataforai/superstore_orders` | 表语义编辑 | 变更详情视图：校验 | `/api/sources/demo-mysql/dataforai/superstore_orders`（及 diff／校验按 tab） | DSB-R、DSB-W | A／B | 否 | PO-03 已回填 |
| X0-056 | `/joins/demo-mysql/dataforai/superstore_orders` | 关联关系 | demo-mysql／dataforai／superstore_orders | `/api/sources/demo-mysql/dataforai/superstore_orders` | DSB-R、DSB-W | A／B | 否 | PO-03 已回填 |
| X0-057 | `/admin/agents/demo_agent` | Agent 详情 | 详情 Tab：基本信息 | `/api/admin/agents/demo_agent`、`/api/admin/access-write-status/:id` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | `role=tablist`；userId=`demo_agent`；权限预览走 fresh 核验，不得用降级视图 |
| X0-058 | `/admin/agents/demo_agent` | Agent 详情 | 详情 Tab：Token | `/api/admin/agents/demo_agent`、`/api/admin/access-write-status/:id` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | 同上 |
| X0-059 | `/admin/agents/demo_agent` | Agent 详情 | 详情 Tab：权限预览 | `/api/admin/agents/demo_agent`、`/api/admin/access-write-status/:id` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | 同上 |
| X0-060 | `/admin/agents/demo_agent` | Agent 详情 | 详情 Tab：变更预览 | `/api/admin/agents/demo_agent`、`/api/admin/access-write-status/:id` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | 同上 |
| X0-061 | `/admin/agents/demo_agent/tokens/new` | 新建 Token（Agent 内） | 客户端接入配置：Hermes | `/api/admin/agents`、`/api/admin/mcp-endpoint` | DSB-R、`MCP_ENDPOINT_UNAVAILABLE` | A／D | 否 | `role=tablist`；userId=`demo_agent` |
| X0-062 | `/admin/agents/demo_agent/tokens/new` | 新建 Token（Agent 内） | 客户端接入配置：Claude Code | `/api/admin/agents`、`/api/admin/mcp-endpoint` | DSB-R、`MCP_ENDPOINT_UNAVAILABLE` | A／D | 否 | `role=tablist`；userId=`demo_agent` |
| X0-063 | `/admin/agents/demo_agent/tokens/new` | 新建 Token（Agent 内） | 客户端接入配置：Codex | `/api/admin/agents`、`/api/admin/mcp-endpoint` | DSB-R、`MCP_ENDPOINT_UNAVAILABLE` | A／D | 否 | `role=tablist`；userId=`demo_agent` |
| X0-064 | `/admin/agents/demo_agent/tokens/new` | 新建 Token（Agent 内） | 客户端接入配置：通用客户端 | `/api/admin/agents`、`/api/admin/mcp-endpoint` | DSB-R、`MCP_ENDPOINT_UNAVAILABLE` | A／D | 否 | `role=tablist`；userId=`demo_agent` |
| X0-065 | `/admin/tokens/new` | 新建 Token | 客户端接入配置：Hermes | `/api/admin/agents`、`/api/admin/mcp-endpoint` | DSB-R、`MCP_ENDPOINT_UNAVAILABLE` | A／D | 否 | `role=tablist` |
| X0-066 | `/admin/tokens/new` | 新建 Token | 客户端接入配置：Claude Code | `/api/admin/agents`、`/api/admin/mcp-endpoint` | DSB-R、`MCP_ENDPOINT_UNAVAILABLE` | A／D | 否 | `role=tablist` |
| X0-067 | `/admin/tokens/new` | 新建 Token | 客户端接入配置：Codex | `/api/admin/agents`、`/api/admin/mcp-endpoint` | DSB-R、`MCP_ENDPOINT_UNAVAILABLE` | A／D | 否 | `role=tablist` |
| X0-068 | `/admin/tokens/new` | 新建 Token | 客户端接入配置：通用客户端 | `/api/admin/agents`、`/api/admin/mcp-endpoint` | DSB-R、`MCP_ENDPOINT_UNAVAILABLE` | A／D | 否 | `role=tablist` |
| X0-069 | `/admin/roles/new` | 新建角色 | Role 权限编辑面：基本信息 | `/api/admin/roles`、`/api/sources` | DSB-R、DSB-W | A／B | 否 | `role=tablist`；创建／复制模式 tab 集 |
| X0-070 | `/admin/roles/new` | 新建角色 | Role 权限编辑面：可访问的表 | `/api/admin/roles`、`/api/sources` | DSB-R、DSB-W | A／B | 否 | `role=tablist`；创建／复制模式 tab 集 |
| X0-071 | `/admin/roles/new` | 新建角色 | Role 权限编辑面：允许的 MCP 工具 | `/api/admin/roles`、`/api/sources` | DSB-R、DSB-W | A／B | 否 | `role=tablist`；创建／复制模式 tab 集 |
| X0-072 | `/admin/roles/new` | 新建角色 | Role 权限编辑面：行级策略（可选） | `/api/admin/roles`、`/api/sources` | DSB-R、DSB-W | A／B | 否 | `role=tablist`；创建／复制模式 tab 集 |
| X0-073 | `/admin/roles/demo_readonly` | 角色详情 | roleId=`demo_readonly` | `/api/admin/roles/demo_readonly` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | PO-03 已回填；SC-08 角色权限相关 |
| X0-074 | `/admin/roles/demo_readonly` | 角色详情 | Role 权限编辑面：概览 | `/api/admin/roles/demo_readonly`、`/api/sources` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | `role=tablist`；`?tab=` 同步；roleId=`demo_readonly` |
| X0-075 | `/admin/roles/demo_readonly` | 角色详情 | Role 权限编辑面：可访问的表 | `/api/admin/roles/demo_readonly`、`/api/sources` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | `role=tablist`；`?tab=` 同步；roleId=`demo_readonly` |
| X0-076 | `/admin/roles/demo_readonly` | 角色详情 | Role 权限编辑面：允许的 MCP 工具 | `/api/admin/roles/demo_readonly`、`/api/sources` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | `role=tablist`；`?tab=` 同步；roleId=`demo_readonly` |
| X0-077 | `/admin/roles/demo_readonly` | 角色详情 | Role 权限编辑面：行级策略（可选） | `/api/admin/roles/demo_readonly`、`/api/sources` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | `role=tablist`；`?tab=` 同步；roleId=`demo_readonly` |
| X0-078 | `/admin/roles/demo_readonly` | 角色详情 | Role 权限编辑面：使用情况 | `/api/admin/roles/demo_readonly`、`/api/sources` | DSB-R、DSB-W、ARG-C | A／B／C | 否 | `role=tablist`；`?tab=` 同步；roleId=`demo_readonly` |
| X0-079 | `/admin/row-policy-templates` | 行策略模板 | — | `/api/admin/row-policy/templates` | 无 | — | 否 | — |
| X0-080 | `/admin/authorization-summary` | 授权摘要 | — | `/api/admin/authorization-summary/agent/demo_agent`（须 kind+id） | DSB-R、DSB-W、ARG-C | A／B／C | 否 | 缺 id 时无首读 |
| X0-081 | `/admin/audit-reconciliation` | 访问日志对账 | 时间范围（分段控件）：近 24 小时 | `/api/admin/audit/reconciliation…` | RECONCILIATION_SECURITY_STORE_UNAVAILABLE | C | 否 | role=group |
| X0-082 | `/admin/audit-reconciliation` | 访问日志对账 | 时间范围（分段控件）：近 7 天 | `/api/admin/audit/reconciliation…` | RECONCILIATION_SECURITY_STORE_UNAVAILABLE | C | 否 | role=group |
| X0-083 | `/admin/audit-reconciliation` | 访问日志对账 | 时间范围（分段控件）：近 30 天 | `/api/admin/audit/reconciliation…` | RECONCILIATION_SECURITY_STORE_UNAVAILABLE | C | 否 | role=group |
| X0-085 | `/eval/cases/demo_superstore` | 评测用例（按域） | domain=`demo_superstore` | `/api/eval/cases/demo_superstore` | 无 | — | 否 | PO-03 已回填 |
| X0-086 | `/eval/cases/demo_superstore/new` | 新建评测用例 | domain=`demo_superstore` | `/api/eval/domains` | 无 | — | 否 | PO-03 已回填 |
| X0-087 | `/eval/cases/demo_superstore/demo-ss-total-sales-001` | 评测用例编辑 | caseId=`demo-ss-total-sales-001` | `/api/eval/cases/demo_superstore/demo-ss-total-sales-001` | 无 | — | 否 | PO-03 已回填 |
| X0-088 | `/eval/runs/8` | 运行详情 | runId=`8` | `/api/eval/runs/8` | 无 | — | 否 | PO-03 已回填 |
| X0-089 | `/help` | 系统手册 | — | `/api/help/handbook` | 无 | — | 否 | — |
| X0-090 | `/login` | 登录页（未登录态） | — | `/api/auth/status` | SEC-C、CFG-C | C | 否 | 认证前页面；通用 G 项的主体；`BOOTSTRAP_NOT_PROVISIONED`／`OIDC_NOT_AVAILABLE` 归 D |

### 3.3 C 重定向兼容路由

| 编号 | 页面 path | label | 二级 tab | 首读 API | 可能 503 原因码 | 附录 A 类别 | 自动探测？ | 备注 |
|---|---|---|---|---|---|---|---|---|
| X0-091 | `/` | （重定向） | — | 由目标页覆盖：`/catalog` | — | — | 否 | 不单独计 503 分母；核对重定向落点页首读即可 |
| X0-092 | `/onboarding` | （重定向） | — | 由目标页覆盖：`/overview`（`OnboardingRedirect`） | — | — | 否 | 不单独计 503 分母；核对重定向落点页首读即可 |
| X0-093 | `/connections/whitelist` | （重定向） | — | 由目标页覆盖：`/connections/enabled-tables` | — | — | 否 | 不单独计 503 分母；核对重定向落点页首读即可 |
| X0-094 | `/sources/:conn/:schema/:table` | （重定向） | — | 由目标页覆盖：`/catalog/:conn/:schema/:table`（`SourceRouteRedirect`） | — | — | 否 | 不单独计 503 分母；核对重定向落点页首读即可 |
| X0-095 | `/review` | （重定向） | — | 由目标页覆盖：`/publish/workbench` | — | — | 否 | 不单独计 503 分母；核对重定向落点页首读即可 |
| X0-096 | `/admin/governance` | （重定向） | — | 由目标页覆盖：`/admin/usage` | — | — | 否 | 不单独计 503 分母；核对重定向落点页首读即可 |
| X0-097 | `/admin/license` | （重定向） | — | 由目标页覆盖：`/overview` | — | — | 否 | 不单独计 503 分母；核对重定向落点页首读即可 |
| X0-098 | `/admin/admins` | （重定向） | — | 由目标页覆盖：`/admin/accounts` | — | — | 否 | 不单独计 503 分母；核对重定向落点页首读即可 |
| X0-084 | `/admin/audit-sources` | （重定向）访问来源 | — | 由目标页覆盖：`/admin/audit` | — | — | 否 | D-04：`AuditSources` 仅为 Navigate replace；不计读 503 分母 |

## 4. 已知缺口与特殊行（v1.0 闭合说明）

1. **MCP 调试台**：稳定码已落地为 `MCP_ENDPOINT_UNAVAILABLE`（`mcp-playground.ts` live-smoke；附录 A 同步）。
2. **详情页真实 id（PO-03）**：已回填 `demo-mysql/dataforai/superstore_orders`、`demo_agent`、`demo_readonly`、`demo_superstore`／`demo-ss-total-sales-001`、run `8`。
3. **条件 tab**：Wiki Markdown／Preview 当前不可达 → 两行不计读分母；access-map 视图 tab 在有响应时渲染（demo 已见）。
4. **交叉组合**：usage／access-map 书面免除独立交叉行号；UAT-READ-RES-09 须在同页会话覆盖二维笛卡尔积。

## 5. 待复核项（非作者复核 → 差集清除）

| 编号 | 复核项 | 2026-11-29 复核 | 096-x0-fix |
|---|---|---|---|
| D-01 | `/connections/test` | 已解释 | 保持 |
| D-02 | `/admin/authorization-summary` | 已解释 | 首读闭合 |
| D-03 | `/skills/:id` | 已解释 | 保持 |
| D-04 | `/admin/audit-sources` | 差集 | **闭合**（迁 C） |
| D-05 | PO-01 计数 | 已解释 | 保持 |
| D-06 | 首读 API | 仍开 | **闭合** |
| D-07 | 原因码／附录 A | 仍开（14 UNREGISTERED） | **闭合**（NEAR_503_NOISE；`--strict` 绿） |
| D-08 | DOM tab／交叉格 | 仍开 | **闭合**（浏览器核对＋交叉格书面免除） |
| D-09 | 暂定上限 | 延期 | 保持 |
| D-10 | 自动探测 | 仍开 | **闭合**（仅 `/connections`） |

### 5.1 差集汇总（096-x0-fix）

| 类型 | 是否阻断分母封存 |
|---|---|
| D-04／D-06／D-07／D-08／D-10／PO-03／MCP 稳定码 | **否（已清）** |
| 09-F 改前臂 inbox 缺失 | **否**（不阻断分母）；**阻断 09-F 改前臂现证** → [`09f-prechange-arm-rerun.md`](09f-prechange-arm-rerun.md) |

**总判**：X0 **差集已清**，可作 09 分母封存。可放行 096-uat 开 09-A／09-B；09-F 改前臂须按计划重跑。

## 6. 来源与更新

- 草稿由 Aide 于 2026-11-24 基于静态检索生成。
- 2026-11-29：096-doc 席非作者对账；结论＝存在差集。
- 2026-11-29：096-x0-fix 席差集清除 → **v1.0-sealed**。运行代码仅限清差集：`mcp-playground.ts`、`check-503-registry.mjs`、Spec 附录 A。本机 demo 浏览器核对 tab／抽样首读；未跑 G1／G2／X6；未占用 C103 高压窗重跑 09-F 改前臂。
- 路由事实源：`navigation.ts`＋`App.tsx`。
- 交接：[`2026-11-29-p175-x0-gap-clearance.md`](../../../../reviews/2026-11-29-p175-x0-gap-clearance.md)。
