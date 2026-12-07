# REQ-0201 交叉审阅记录（开发放行门禁与普通 MCP 稳定性评估）

| 元数据 | 内容 |
|---|---|
| 审阅对象 | `REQ-0201` 单据附件引用数据合同：[Spec](../specs/lucy-20261206-attachment-reference-contract-spec.md)（审阅时工作区 `v0.4 / S3`，仓库 HEAD `v0.3-draft / S1`）、[Plan](../plans/lucy-20261206-attachment-reference-contract-plan.md)、[UAT Suite](../qa/uat/suites/attachment-reference-contract/suite.md) 及 2026-12-06 跑次证据 |
| 审阅日期 | 2026-12-07 |
| 审阅人 | Antigravity（独立交叉审阅） |
| 委托人 | zhangxingchen |
| 审阅结论 | **不放行开发（退回 `S1` 草案继续优化 ICP 与架构设计）**——委托人 2026-12-07 拍板确认：本需求属冷门专项场景，不得成为普通 MCP 用户问数体验与系统稳定性的阻碍；先回调状态并完成 `v0.5-draft` ICP 与架构解耦修订 |

---

## 1. 逐项审查意见表（含 `user-personas.md` §6.1 五问）

| # | 审查项 | 结论 | 核对依据 | 意见与处置 |
|---|---|---|---|---|
| 1 | 文档形态与机器门禁 | 通过（形态合规） | `lint-spec-docs.mjs`（Spec/Plan 0 违规）、`check-e2e-ledger.mjs`（138 行 0 违规）、`p1-skills-smoke.mjs`（0 blockers / 1 warning） | 闭口层级、交互合同豁免、Terminology Compliance、伪代码小节均齐备；但 `skills/attachment-fetch/SKILL.md` 落在服务端 `skills/` 目录触发 `eval_coverage` warning 且语义混用 |
| 2 | 平台稳定性与普通 MCP 用户影响（`_exposure` 依赖） | **退回（P0 阻断）** | `webui/server/proxy/field-exposure.ts#L221-L227`、`#L954-L960`、`#L1041-L1058`、`#L1518-L1560`；`webui/server/proxy/acl.ts#L5700-L5713`、`#L5806-L5811`、`#L5848-L5858`；`webui/server/semantic-assets.ts#L4401-L4561`；`runs/2026-12-06-att-strict-a.md` | Spec §2.2 / `SC-02` 依赖 `_exposure/*.yaml` 隐藏 `principal_id`：① 现行 `lucy-v0.40` + KTX `0.16.0` 下发布台账必发 `composeOverlay` → `reindex_failed` 并打挂**同连接全部普通用户的 `lucy_query`**，且发布/强制 reindex 窗口触发全实例 `STOP_ADMISSION`；② 即使未来 `P1-26` 修好落点，只要全实例有任意一张 `trimmed` 表（`snapshotHasAnyTrimmed=true`），生产未设置 `setPassthroughEvidenceNoFieldNames` 将连带导致全局 `dictionary_search`/`discover_data` 返回 `field_exposure_unavailable`。**处置**：`v0.5-draft` 彻底废止对 `_exposure` 的依赖，改为提供方视角物理零隐藏列隔离 |
| 3 | 普通 MCP 主路径零退化验证（`SC-11` / `ATT-11`） | **退回（P1 必改）** | `scripts/uat/attachment-ref-uat.mjs#L687-L707`；`examples/attachment-ref-demo/project-template/webui/config/access.yaml` | `ATT-11` 仅测了新夹具自身的 `approval_docs` → `approval_attachment_ref`，未验证既有普通业务表回归，也未构造「无附件权限的普通业务 MCP 角色」校验接入前后 `tools/list`、`lucy_catalog`、正常问数零退化。**处置**：`v0.5-draft` 升级 `SC-11`/`ATT-11` 为共享栈普通 MCP 零退化硬门禁 |
| 4 | 多角色行级隔离夹具一致性（`SC-04` / `ATT-04`） | **退回（P1 必改）** | `examples/attachment-ref-demo/project-template/webui/config/access.yaml#L44-L48`；`examples/attachment-ref-demo/scripts/gen-fixtures.mjs#L188-L214` | 夹具给 `att_restricted` 配置了 `approval_docs` 的 `row_access: all`，导致受限主体在第一跳可见 `maycur:WF-X-OTHER` 他人单据元数据；且按 `principal_id` 行展开的视图一旦有角色误配 `row_access: all` 会导致越权与重复行。**处置**：`v0.5-draft` 明确单据视图与引用视图双向隔离，并以提供方按主体/角色独立视图（B1）为首选，消除行展开 fanout |
| 5 | 受影响画像判定（4 画像，含 `user-personas.md` §6.1 五问） | **退回（漏检补齐）** | Spec §受影响画像；`docs/governance/user-personas.md` §4/§6.1；`scripts/uat/attachment-ref-uat.mjs#L211-L271` | 五问核查发现两处漏检：① **P1·普通问数面**在共享实例若误启 `_exposure` 或宽 Role 混用会出现 `↓`（须以 ICP 收敛＋连接/Role 硬隔离＋禁 `_exposure` 护栏封死）；② **P2·语义口径面**实测存在薄 overlay 无法走发布台、需手工向 `schema_manifest` 注入 `grain` 与强制 `reindex` 的摩擦，不应仅写 `＝` 而隐去操作路径。**处置**：`v0.5-draft` 补齐子面分列与标准配置通道约束 |
| 6 | 客户端 Skill 落位与工程边角 | **需修订（P2）** | `skills/attachment-fetch/SKILL.md`；`skills/attachment-fetch/scripts/fetch-attachment.mjs#L180-L187`；`Dockerfile#L159`；`webui/server/proxy/skill-acl.ts#L60` | ① `attachment-fetch` 为客户端本机脚本 Skill，不应混放于 Lucy 服务端 `skills/` 目录（避免本地扫描、误发布暴露给普通用户及 `p1-skills-smoke` warning）；② `fetch-attachment.mjs` 应对无 `Content-Length` 响应改为流式字节上限中止；③ `v0.5-draft` 冻结 `fetch_url` 路径段冒号编码与 MySQL/SQLite 类型映射口径 |
| 7 | 治理状态与工作区一致性 | **需回调** | `git log 9fdaa400..83550d9e`；工作区未提交 `S3｜v0.4` 修改；`fixtures.md#L10` | 工作区提前将状态改为 `S3｜v0.4（开发授权已获得）`，且 `2026-12-06` 提交曾使用 `--no-verify`；与本轮「暂不放行」裁决冲突。**处置**：所有事实源与镜像统一回调至 `S1｜v0.5-draft`（未确权、未放行、暂缓进入开发与生产配置落地） |

---

## 2. 委托人裁决与后续准入条件（2026-12-07）

- **裁决**：暂不放行 `REQ-0201` 开发与生产落地；批准回调状态至 `S1` 并按 `v0.5-draft` 持续优化 ICP 与架构设计。
- **再次申请放行前必须同时满足**：
  1. Spec / Plan / UAT Suite `v0.5-draft` 彻底解除对 `_exposure` 字段暴露台账的依赖，明确 ICP 边界与连接/Role/并发/Skill 四重硬隔离；
  2. 补齐普通业务 MCP 用户共享实例零退化测试（重写 `ATT-11`，覆盖 `tools/list`、`lucy_catalog`、常规业务查询、全局元数据工具零 `field_exposure_unavailable`）；
  3. 明确标准治理配置路径（不依赖 `docker exec` 绕过发布台写盘）与客户端取件包迁出服务端 `skills/` 方案；
  4. 经重新交叉审阅并获委托人明示终稿确权与开发授权后，方可推进至 `S2 → S3`。
