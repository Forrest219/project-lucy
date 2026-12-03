# 错题：明文 HTTP 下新建／保存 Agent／角色报「保存结果待确认」（实为 `crypto.randomUUID` 不可用）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 标签 | `ux-regression` `gate-gap` `ops-delivery` `sev-high` |
| 环境 | 腾讯云端测试 `http://124.222.172.229:5174`（明文 HTTP，`isSecureContext=false`）；页 `/admin/agents` 新建 Agent。本机 `localhost` HTTP 通常仍为 secure context，不易复现 |
| 相关 | P1-58／P1-59／RACS：`webui/src/lib/rolesAgentAccessWrite.ts`（`newRolesAgentOperationId`）｜引入提交 `af13b9d5`（2026-11-20）｜同类 secure-context 错题 [`2026-11-17-clipboard-http-fake-success.md`](2026-11-17-clipboard-http-fake-success.md)｜已有兜底参照 `WikiBatchAccessDrawer.newIdempotencyKey`／`catalogNavigationUsage.ts` |
| 状态 | `mitigated`（委托人 2026-12-03 授权修复；本机已改 `newRolesAgentOperationId` 兜底并收紧 TypeError 分类；待合入后云端 HTTP 复核） |

## 1. 症状与影响

- 云端 WebUI「新建 Agent」预览成功，点「确认创建」后出现：**保存结果待确认：提交终态尚未核实，草稿已保留。**
- 实际**未发出** `dryRun:false` 写请求；同会话裸 `fetch` 写入可成功 → 服务端与鉴权正常。
- 同一 helper 还挂在 **Agent 编辑保存**、**角色新建／保存**（RACS 正式写）上，非 localhost 的明文 HTTP 主路径整族受影响。
- 文案把客户端 `TypeError` 伪装成「传输未确认」，排障易误判为网关／超时。

## 2. 复现要点

1. 用**非 loopback** 明文 HTTP 打开 WebUI（确认 `window.isSecureContext === false`，`typeof crypto.randomUUID === "undefined"`）。
2. `/admin/agents` → 新建 Agent → 选角色 → 预览 → 确认创建。
3. **判定**：出现 `MSG_SAVE_PENDING`；网络无正式写 POST；或控制台 `TypeError: crypto.randomUUID is not a function`。

## 3. 根因

| 层 | 结论 |
|---|---|
| **环境** | `crypto.randomUUID` 在非安全上下文常不可用；公网／intranet **HTTP + IP／主机名**（非 localhost）触发。 |
| **实现** | `newRolesAgentOperationId()` 无条件 `return crypto.randomUUID()`；有 RACS `previewToken`／`baseObjectVersion` 时，正式写在组 body **之前**生成 `operationId`，此处抛错则请求永不发出。 |
| **误报** | `classifyRolesAgentWriteError` 把任意 `TypeError` 映射为 `transport_uncertain` → `MSG_SAVE_PENDING`，与真实「断连／502 HTML」不可区分。 |
| **可排除** | 不是 access.yaml／runtimeAck／云端权限单独坏掉；Node 侧 `randomUUID`（服务端／脚本）不受影响。 |

调用点（均经同一函数，修一处即可覆盖）：

| 面 | 文件 | 触发条件 |
|---|---|---|
| 新建 Agent | `AgentList.tsx` | 预览含 RACS binding → 确认创建 |
| 编辑 Agent | `AgentDetail.tsx`（约 3 处） | `preview.racs`／binding 存在时的正式写 |
| 新建／保存角色 | `RoleDetail.tsx`（约 2 处） | `review.racs` 存在时的正式写 |

## 4. 为何漏检

1. **主验收在 localhost／本机 demo**：loopback 多为 secure context，`randomUUID` 可用 → 绿。
2. **缺陷引入于 RACS 客户端 `operationId`（`af13b9d5`，2026-11-20）**：此前正式写不依赖浏览器 `randomUUID`；上线后才有此断点。
3. **单测环境常自带／polyfill `crypto.randomUUID`**（`roles-agent-access-write.test.ts` 直接断言 UUID 形态），**不模拟非安全上下文缺失**。
4. **UAT／脚本写路径用 Node `crypto` 或自带 `operationId`**，不经浏览器 helper。
5. **同环境 secure-context 族（剪贴板）已有错题，但未把 `randomUUID` 纳入同类盘查**；Wiki 批量已有 fallback，Agent／角色写路径漏齐。
6. **误报文案像偶发网络问题**，降低「必现产品缺口」的敏感度。

## 5. 举一反三

1. **浏览器侧 ID／幂等键不得裸调 `crypto.randomUUID()`**；必须 `typeof … === "function"` 并 fallback（对齐 Wiki／catalogNavigationUsage），或集中到一个 shared helper。
2. **`TypeError` 不得一律当成「保存结果待确认」**；仅 Abort／网关 HTML／明确传输失败走 pending；编程错误应暴露真实原因。
3. **凡注释／合同写「受支持 intranet-HTTP」的写按钮，Day-0／冒烟须在 `isSecureContext=false` 原点点一次**（可与 copy-probe 同环境）。
4. **扫描范围是「前端 `webui/src` 的 secure-context API」**，不是全仓库 Node `randomUUID`；服务端／脚本不在本坑。
5. **登记本错题 ≠ 授权改代码**；修 helper 后须在云端 HTTP 再验 Agent 新建＋角色保存。

## 6. 后续动作

> 登记 ≠ 开发授权。

| 动作 | 状态 | 说明 |
|---|---|---|
| 错题本登记（本文件）＋索引 | 完成 | 委托人 2026-12-03 要求计入错题本 |
| 探查其他按钮／入口是否同类 | **完成（2026-12-03）** | 见 §7：前端裸 `randomUUID` **仅此一处**；受影响按钮＝Agent／角色 RACS 正式写；Wiki／目录用量已有兜底；剪贴板另案 |
| 修复 `newRolesAgentOperationId`（＋分类误报收紧） | **完成（工作树，2026-12-03）** | 委托人「批准，开始修复」；`rolesAgentAccessWrite.ts` 对齐 catalog／Wiki 兜底；仅网络型 TypeError 映射 pending |
| 单测：在 `randomUUID` 缺失下仍能生成 operationId；TypeError 不映射 MSG_SAVE_PENDING | **完成** | `roles-agent-access-write.test.ts` 两例先红后绿 |
| 云端 HTTP 回归：新建 Agent＋保存角色 | 未开 | 合入并单独部署云端后 |

## 7. 证据指针／同类盘查

### 前端 `webui/src`（浏览器）

| API／写法 | 结论 |
|---|---|
| `rolesAgentAccessWrite.newRolesAgentOperationId` → 裸 `crypto.randomUUID()` | **本缺陷唯一硬依赖**；拖死 Agent 新建／编辑、角色新建／保存的 RACS 正式写 |
| `WikiBatchAccessDrawer.newIdempotencyKey` | 已有 function 检测＋ fallback |
| `catalogNavigationUsage` | 已有 `randomUUID`／`getRandomValues` 阶梯 |
| `clipboard.ts`／复制按钮 | 另一 secure-context 族；见 2026-11-17 错题，不在本 UUID 坑 |
| `webui/server/**`、`scripts/**` 的 `randomUUID` | Node 运行时，**不受**浏览器 secure context 限制 |

### 云端复现摘要（2026-12-03）

- 预览 POST 200 且含 `previewToken`／`baseObjectVersion`。
- UI 确认创建 → `MSG_SAVE_PENDING`；无 `dryRun:false` POST。
- 页面：`isSecureContext=false`，`crypto.randomUUID` undefined → `TypeError`。
- 同 cookie 直 POST 创建 Agent 成功（后已删除探查对象）。
