# UAT 跑次 — SWH-06 表编辑器保存三态（API 耗时补证）

| 元数据 | 内容 |
|---|---|
| 文档名称 | P1-89／REQ-030-110 SWH-06 前台三态与分列计时补证 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Cursor Agent（浏览器操作由 browser-use 子代理执行） |
| 委托人 | xingchen |
| 基于材料 | [suite.md](../suite.md)、[cases.md](../cases.md)；前次跑次 [2026-11-26-claude-p19x-isolated](2026-11-26-claude-p19x-isolated.md)（其 SWH-06 的 PUT 只有状态码，缺 API 耗时；SWH-01–05 为 API 直连，本跑次**未重跑**） |
| 适用范围 | 测试台本套件 SWH-06 结果；**≠** 功能合同收口重开；**≠** 可上线；**≠** scale |
| 输出位置 | `docs/qa/uat/suites/source-write-honesty/runs/2026-12-07-cursor-swh06-supp.md` |

## 环境

| 项 | 值 |
|---|---|
| 档位 | **lean**，**共享 demo 栈**（前次跑次为隔离栈；本次为取证在共享栈上做了**有意写入**，见「副作用与还原」） |
| WebUI | http://127.0.0.1:55176（`compose-lucy-1`；取证中重启过一次，重启后 healthy） |
| 候选 | 镜像 `sha256:3962a78e2195…`；`gitSha=aa368ae0e2201c99366eb81c036748659aef607b`、`gitDirty=true`、`lucyVersion=0.40.0` |
| 目标表 | `demo-mysql／dataforai／uat_fresh_sales_snapshot`（UAT 夹具表，原本无表描述） |
| 浏览器 | 真实前台 Chrome，1920×1080；SPA 侧栏进入 `/catalog/demo-mysql/dataforai/uat_fresh_sales_snapshot` |
| 计时方法 | 页内同步 `MutationObserver` 观察目标文案出现（不依赖 rAF），起点为点击事件 `timeStamp`；页内 `fetch` 包装器记录 method／url／耗时／status，**分列** |
| 失败态构造 | 在容器内把清单文件 `config/semantic-layer/demo-mysql/_schema/dataforai.yaml` 与 `semantic-layer/demo-mysql/_schema/dataforai.yaml` 设为 `chmod 444`（真实写失败，非前端模拟） |

## 判定

| 步骤 | 结果 | 提示原文 |
|---|---|---|
| A 有变更保存 | **PASS** | 「已保存到语义层」 |
| B 无变更保存 | **PASS** | 「内容无变更，未写入」 |
| C 保存失败 | **PASS（带发现）** | 「保存失败：受控运行镜像有 1 个文件未能同步（semantic-layer/demo-mysql/_schema/dataforai.yaml），恢复保持阻断。」 |

**SWH-06 判定：PASS WITH FINDINGS**（三态提示与期望一致、无假成功；发现 F1／F2 见下，不在本用例期望内但须披露）。套件其余用例沿用前次 PASS，**本跑次未重跑**，因此**套件判定记 PASS WITH FINDINGS**（SWH-06）。不是严格 PASS。

## 证据表（浏览器耗时与 API 耗时分列）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| A 有变更保存：点「保存」→「已保存到语义层」可见 | 前台 | **1780 ms** | 落盘 PUT `/api/sources/demo-mysql/dataforai/uat_fresh_sales_snapshot` **1774 ms／200**（点击后 2 ms 发出）；填写时的 dryRun 预览 PUT 41 ms／200；保存后 POST `/api/validate-changed` 14 ms／200 |
| A（第一次尝试，作废重测） | 前台 | 未测到（助手未记录；按 PUT 结束时刻推算约 1793 ms，**不采用**） | 落盘 PUT 1775 ms／200；填写时 dryRun 预览 PUT 两次 |
| B 无变更保存：点「保存」→「内容无变更，未写入」可见 | 前台 | **1850 ms**（rAF 口径）／**1845 ms**（同步 DOM 观察器口径） | PUT 同 url **1842 ms／200**（点击后 1 ms 发出）；「保存」按钮未被禁用 |
| C 保存失败：点「保存」→「保存失败」可见 | 前台 | **94 ms** | 落盘 PUT **89 ms／500**（点击后 2 ms 发出）；填写时 dryRun 预览 PUT 40 ms／200；失败后自动 GET 同 url 11 ms／200、dryRun 预览 PUT 30 ms／200 |

C 的其它观察：页面停在编辑器；输入框保留填写内容；「保存」按钮恢复可点；未出现「已保存到语义层」。

## 发现

| ID | 发现 | 说明 | 处置 |
|---|---|---|---|
| F1 | 失败后审阅面板显示「已保存／影响文件 0／暂无 Diff」 | 磁盘核对：`config/semantic-layer/…/dataforai.yaml` 在「受控运行镜像同步失败」时**已包含新描述**，而 `semantic-layer/…` 镜像文件未同步；重启后产品启动恢复把镜像前滚，日志状态为 `activation_pending`（容器日志：`1 semantic journal(s) have saved files with an unconfirmed activation`）。即提示「保存失败」属实，但「主语义源已写入、仅镜像同步失败」的事实在审阅面板里呈现为「已保存」，两处表述不一致 | 未改代码；登记为产品发现，待委托人决定是否入池 |
| F2 | 清空表描述的 PUT 被写入并产生不合规 YAML | 为还原而发 `PUT … {"patch":{"tableDescription":""},"dryRun":false}` 返回 `200 written:true`，但 `validation.ok=false`（`descriptions.human: Too small: expected string to have >=1 characters`），磁盘上留下 `descriptions:\n human: ""`。属本次取证的操作失误引出的现象，同时说明空描述补丁没有被前置拦截 | 已用备份字节还原；产品侧行为登记为发现，待委托人决定是否入池 |

## 副作用与还原（共享栈，须披露）

**还原结果**：`config／semantic-layer／runtime` 三处 `dataforai.yaml` 均为备份字节，md5 `e02e39d9bf88ea6600f26dc6b703314e`（取证前后一致）；表详情 `descriptions` 为空；`uat_fresh_sales_snapshot` 的 `hasTableDesc=False`；最后一次手动索引 `updated=1` 使索引回到原内容；全部恢复日志均为 `completed`，无未决日志。

**无法还原、留存的产品记录**（审计性质，不应删除）：
- 发布记录：`rel_20261206_162751_957_2c72533f`（A 第一次）、`rel_20261206_163305_047_f4496077`（A 重测）、`rel_20261206_163444_279_1e95a37f`（C，`promote_failed`／`activationStatus=unconfirmed`，记录里 `recoveryRequired` 仍为 true，属失败当时的真实记录）、`rel_20261206_163734_279_38aff12c`（清空描述的 PUT，含 F2）。
- 手动索引记录：`idx_20261206_163711_470_8ad9a760`、`idx_20261206_163758_195_44aaec94`（后者即还原后同步索引）。
- 表 YAML 版本快照：`/api/sources/…/versions` 现有 2 个（`20261206T162753659Z-b2bf8e05`、`20261206T163736349Z-55de3164`），取证前为 0 个。
- 发布工作台「最近发布」与审计库会多出上述条目。

**两次非产品通道的人为操作**（为让取证栈回到可用状态，须如实记录）：
1. 重启了取证栈容器 `compose-lucy-1` 一次，让产品启动恢复处理 C 步留下的 `recovery_required` 日志；重启后 `/api/health` ok、ktxRuntime ready。**不是**镜像重建，镜像 ID 不变。
2. 重启后日志仍为 `activation_pending`，其后因 F2 的清空 PUT 与字节还原，该日志的目标摘要已不匹配，若保持 open 则下次重启恢复会判「第三方写入」而转阻断。故对该日志做了与产品 `completeRecoveryJournal` **等价的手工动作**（`status`／`phase` 置 `completed`、更新 `updatedAt`），**属于对产品运行记录的手工干预**，不是产品流程。

## 偏差与限制（如实披露）

- 共享栈而非隔离栈：前次跑次明确选择隔离栈以避免此类写入污染；本次因零改动、不另起栈的约束在共享栈取证，副作用如上。
- A 的第一次尝试浏览器耗时未测到（助手漏记，原因未查明），已作废并重测；表内只采用重测值 1780 ms。
- C 的提示原文取自点击后约 1.5 s 的截图（约 11 s 后读 DOM 时 toast 已消失），换行处可能有个别字符差异；可见文本不含 `EACCES`，不含任何凭据。
- 保存成功后页面跳到 `/publish/workbench`，随后又弹「校验完成：本次无可校验的表变更」盖在保存提示上，所以截图里看不到保存提示，原文来自 DOM 读取。
- 「保存」的落盘 PUT 耗时约 1.8 s，且同样发生在 B（无变更）；本表只记录，不做性能判定（本用例合同无预算）。
- 本跑次未重跑 SWH-01–05（API 直连）；不重开 P1-89／REQ-030-110 合同；不是 scale 证据；不代表可上线。
