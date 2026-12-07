# REQ-0203 compileInputsDigest 不覆盖 Schema Manifest（preview→commit 漂移逃逸）

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0203 |
| 类型 | 事故修复 |
| 优先级 | P1（不入既有核心分母） |
| 来源 | CR2-fix 过程实测（2026-12-06，manifest 漂移后旧 previewToken 仍被放行） |
| 状态 | **S0｜已登记（product gap 已证），未获开发授权**（2026-12-06 按 v1.5 字典与池行同步：无独立 Spec 记 S0） |

## 现象（2026-12-06 实测）

`PATCH /api/admin/agents/:userId` 对象协议（baseObjectVersion＋previewToken）下：

1. dryRun 生成 previewToken（`previewToken=…`）。
2. 修改 Schema Manifest（`semantic-layer/<conn>/_schema/dataforai.yaml`，仅追加注释行，不改编译语义）。
3. 用旧 previewToken 提交（dryRun=false）→ **HTTP 200 提交成功**。

预期：`compileInputsDigest` 对 manifest 内容变化敏感 → `PREVIEW_INPUT_CHANGED`（409）拒绝。
现状：`readRolesAgentCompileInputsDigest`（`access-roles-agent-concurrent-edit.ts:208`）的 digest 输入不含 manifest 内容，仅含角色闭包/entries compile 经 `buildAdminPermissionContext`（其中 SourceMapState 来自 `buildSourceMapFromDisk`），但验证显示 digest 对 manifest 修改不触发变化。

## 判据与影响

- 影响：preview→commit 窗内目录/manifest 外部修改不可见——预览时核对的「编译输入」与提交时静默不同，违反 RACS 可复核性合同（Plan v1.1 §3 隐含要求「任一变化仍按原逻辑重算」）。
- 与 `careful：access.yaml` 的并行变更（VERSION_CONFLICT）不同——manifest/ktx.yaml 属关联输入，同样应纳入 digest 一致性检查。

## 修复方向（供立项后细化，非授权）

1. `readRolesAgentCompileInputsDigest` 补入编译闭包涉及的 manifest 内容 digest（`buildSourceMapFromDisk` 返回的 sourceMapVersion 或逐文件 contentDigest —— 已有 per-file `contentDigest`/`manifestPathDigest` 基础）。
2. `test`：回滚本批次加的「product gap 现状证据」用例为 `409 PREVIEW_INPUT_CHANGED` 断言。

## 证据

- 复现用例：`webui/server/__tests__/admin-agents.test.ts`「REQ-0172 T3（CR2-B2，product gap 现状证据）」。
