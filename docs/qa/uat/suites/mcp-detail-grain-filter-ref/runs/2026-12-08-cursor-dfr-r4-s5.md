# REQ-0183 UAT r4 — S5 收口跑次（cursor）

| 字段 | 值 |
|---|---|
| 日期 | 2026-12-08 |
| 执行 | cursor（r4 隔离栈） |
| 套件 | UAT-SUITE-MCP-DETAIL-FILTER-REF（tier=strict，faces=[mcp]） |
| 判定 | **PASS 45/45**（core 15 + G08 11 + negative 12 + F06 5 + cross-schema 2） |
| 镜像 | `project-lucy:dfr-r2` sha256:14495004…aaebf9 |
| BUILD_REVISION | `09a5e23c54a84a3abe362046453088b865669ebb`（worktree 基线）+ 修复补丁 → 正式提交 `30dee401` |
| gitDirty | false（构建自 detached worktree） |
| 栈 | `lucy-dfr-0183-r4`：WebUI :55196 / MCP :57896 / MySQL :54309 |
| 身份 | admin=`dfr_admin`；probe=MCP token；row=`dfr_row`（dfr_row_scoped 角色，k_dup+e_hidden scoped，谓词 region=North） |

## 前置修复（本次新增 3 处，commit `30dee401`）

1. **`verifyFinalTargetDigests` 跳过 `_exposure` mirror 校验**——台账发布在此前总是 promote_failed（文件写成功但 mirror 按设计不含 `_exposure` → digest 不匹配 → 回滚）。复用 `content-mirror.ts` 的 `isExposureLedgerRelPath`。
2. **`releaseTouchedSemanticLayer` 排除 `_exposure` 路径**——台账是 WebUI-serving 状态而非语义内容，不承担 execution settlement 义务。否则 ledger 发布后 publish authority 判 `execution_view_unconfirmed` → 所有查询拒 `field_exposure_unavailable`。
3. **grain-only overlay 发布直接置 `semanticExecutionStatus: "confirmed"`**——无 measure/description 变更时 settlement 不会触发，release 记录缺该字段导致 publish authority 拒绝（同上症状，影响 G09-rollback 与所有纯 grain 发布）。

## G08 判定口径（SC-G08 修订后）

合同修订（Spec v1.1，委托人 2026-12-08 支持）明确：**「grain 引用未暴露列」在正式发布路径不可达**——contract gate 在 ledger 发布时检测 overlay grain 列被排除，正确拦截（blocked）。可达受限 grain 版本 = 先切安全 grain（overlay grain=[id]）→ 再发布排除 secret_grain 的 ledger → published → MCP deny `field_not_exposed`。

| 臂 | 判定 | 关键证据 |
|---|---|---|
| G08-precondition | PASS | grain=[secret_grain]（governed_overlay），2 行，合法暴露 |
| G08-r1-text-ledger | PASS | text 台账（空排除）published |
| G08-gate-block | PASS | e_hidden 台账排除 secret_grain + grain 仍引用 → blocked（contract gate 正确拦截；该查询状态不可达，拒绝回执已存） |
| G08-safe-grain | PASS | overlay 切 grain=[id] → reindex → 同请求成交 2 行（oracle 对账） |
| G08-ledger-publish | PASS | 安全 grain 下同 ledger published（serving 激活） |
| G08-deny | PASS | dims=[secret_grain] → `field_not_exposed`；零上游（lucy_query ok=0）；响应不泄 `secret_grain` |
| G08-explain-parity | PASS | explain 同判（isError + field_not_exposed 文本）；不泄列名 |
| F06-exposure-deny | PASS | 合法 label 查询在 ledger 活跃时成交（上游 1 次 ok） |
| G09-ledger-revert | PASS | 台账回退（空排除）published → secret_grain 查询恢复 + label 查询恢复 |
| G08-recovery | PASS | grain=[id] 成交，行键=oracle [(1,alpha),(2,beta)] |
| G09-draft-isolation | PASS | 草稿 grain=[id,region] 不混入消费 grain（仍 [id]）；还原后同判 |

## 其余臂摘要

- **core 15/15**：R0/G01/G03/G04/G06/G02/G05/G07/F01/F02 全过（含 F01 CEO contains=[1,2,8]、F02 钉源过滤）。
- **negative 12/12**：G10 六臂（缺 overlay 回退 manifest_pk／无键 gate／空数组 gate／坏类型／未知列／坏 YAML gate + restore）；G09 blob-loss + rollback（同态 restore → pub2 grain 扩展在途切换）；F07（可见表名 hits=[3]／无权表名 hits=[4]）／F08（JSON↔数组等价 + 坏 JSON 拒）／F09（in.values + 引号文本逐行对账）。
- **F06 5/5**：跨连接 dims=[ops_calls.id] 拒 + 零上游；5 源 dims → `source_ambiguity_gate`；ACL forbidden 拒 + k_dup 对照成交；行策略双源拒 + 单源 North-only 2 行=oracle；口径绑定 corrupt → begin `口径绑定状态不可信` → 还原后 query 成交 3 行。
- **cross-schema 2/2**：dataforai2 同名表 + manifest → 观察隔离（查询仍成交）；回退 ktx.yaml/manifest → reindex → oracle 对账恢复；夹具已 DROP。

## 干扰检查

- `config_change_log` 全部 actor=`dfr_admin`（本次跑次零外部写入）。
- 所有 deny 臂上游 query 计数=0（audit `lucy_query outcome=ok` 计数验证；注：`sl_query` 为 KTX 内部工具名，Lucy access_log 记 MCP 层 `lucy_query`）。
- r2/r3 旧栈未复用；本跑次容器 `lucy-dfr-0183-r4-lucy-1` 独立 compose project。

## 与 S5 准入的映射

S5 准入要求 20 条 SC 无 FAIL/BLOCKED/PARTIAL。本跑次覆盖全部 MCP faces 臂（45 臂 > 20 SC 的臂分解），零 FAIL／零 BLOCKED／零 PARTIAL。证据 JSON 落盘于 `inbox/req0183-r4/logs/`（core/g08/negative/f06/cross-schema 五份）。
