# UAT-SUITE-QUERY-CONTEXT-DELIVERY 隔离 Docker lean 协议面部分跑次（REQ-030-114）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-25 |
| 套件 | `UAT-SUITE-QUERY-CONTEXT-DELIVERY`（REQ-030-114，S4.1） |
| 候选提交 / 镜像 | `main @ 2a8feae95bde1068f394fc56f74218c2a0245654` · `project-lucy:uat-v0442-2a8feae9`（`sha256:260a212a…`，v0.44.2，KTX `0.16.0`，`linux/arm64`，`gitDirty=false`） |
| 环境档位与隔离 | Docker `lean`；compose project `lucy-qan-uat`；WebUI `56176` / MCP `58881`；与 QAN 共用 nonce `ea68a08d` 夹具（A/B/C/D/E、身份、Wiki、双 Skill） |
| 本轮范围 | QCD 协议面冒烟与 QCD-01/02 基础正向/部分负向探针（非完整套件） |
| 未执行 | QCD-02a/02b、QCD-03、QCD-04、QCD-05a–h、QCD-06、QCD-07（宿主自然题）、QCD-08a/b 完整矩阵；MQ 相关 F1–F4 夹具、来源级直绑、跨版本阈值、权限分离身份等未齐备 |
| 总判定 | **FAIL（部分执行，不可判 PASS）**：冒烟 8/8 PASS；基础交付部分正向通过；负向探针发现 2 项实现缺口。 |

## 已执行结果

### 协议面冒烟（`run-qcd-smoke.mjs`）

**8/8 PASS**（`qcd-smoke-evidence.json`）：

1. 治理发布 `brief` 任务（semantic W）→ 200。
2. capability 客户端初始化返回 200。
3. `lucy_read_source` 无任务 → 返回 `contextTasks` 目录块。
4. `lucy_read_source` 带 `brief` → `businessContext` complete，含 `effective_order_count` 正文。
5. `lucy_query` 带 `brief` 的有效订单查询 → 结果 2 且附带正文 complete。
6. 未知任务 → 回退目录块。
7. 无 `lucy/contextBlocks` 能力客户端 → 不投递任何块。
8. 撤回任务后旧标识 → 降级无块。

### 基础正向探针（`qcd-basic-probe.json`）

- 治理 API 发布 `backlog`（skill S）与 `brief`（semantic W + skill T）两个任务成功（version 1）。
- `lucy_read_source` 无任务 → 返回两项目录 `contextTasks`（id/label/scope/purpose/version）。
- `lucy_read_source` 带 `backlog` → `businessContext` complete，仅 S 正文与版本指纹。
- `lucy_read_source` 带 `brief` → `businessContext` complete，包含 semantic W 与 skill T 两份正文及各自版本指纹。
- `lucy_query` 待处理查询：
  - 无任务：结果 3，无正文块；
  - 带 `backlog`：结果 3，附带 S（complete）；
  - 带 `brief`：结果 3，附带 W+T（complete）；
- `lucy_query` 有效订单查询带 `brief`：结果 2，附带 W+T（complete）。
- 无任务查询已绑定有效度量：结果 2，但**无 businessContext 块**（`ctx=null`）。

### 负向 / 权限探针（`qcd-negative-probe.json`、`qcd-negative-query-probe.json`）

| 检查 | 实测 | 判定 / 发现 |
|---|---|---|
| `lucy_query` `contextTask:123` / `""` | `isError=true`，参数级拒绝，零结果 | 符合 QCD-02 格式拒绝（query 路径） |
| `lucy_read_source` `contextTask:123` / `"   "` | HTTP 200 正常返回源内容并附带 `contextTasks` 目录 | **FAIL**：未按 `invalid_arguments:...:context_task_invalid` 拒绝；`validateLucyToolArgs` 对 `lucy_read_source` 在 `mcp-proxy.ts:3637` 早返回，位于后续 `contextTask` 校验（`:3649-3657`）之前，校验不可达 |
| 无 wiki/skill ACL 身份（`roleAC`）无任务 `lucy_read_source` | 仍看到 `backlog`、`brief` 两项目录（label/scope/purpose/version） | **FAIL/风险**：目录构建 `buildDirectoryBlock(tasks)` 不按对象 ACL 过滤，不满足“目录仅按原发现权限展示”的 QCD-02a/03 要求（待按完整合同复核） |
| `roleAC` 带 `brief` 读来源 | 无 businessContext 块（源内容正常、`isError=false`） | 观察：权限不足时整个正文块省略，未按对象可用性做选择性/部分交付；需按 QCD-02a/02b/03 完整口径判定 |
| 无任务查询有效度量（已绑定 W） | 结果 2，无 `businessContext` | **FAIL（疑似）**：QCD-02 要求无任务查询已绑定有效度量时交付 `W`（来源级直接绑定）；当前实现注释明示“无来源级绑定注册→省略”，未实现来源级绑定 |
| `rowDomain` / `roleNone` 读来源 | `isError=true`、无数据、无块 | 权限拒绝路径正常（未返回受限正文） |

### 补充协议探针（续跑）

| 检查 | 实测 | 判定 |
|---|---|---|
| 重复任务标识（`qcd_dup` 二次发布同 id，无更高 version/force） | 两次均 200，第二次覆盖 label 并自增 version 2 | **FAIL**：与 QCD-02「重复任务标识拒绝、原版本继续可用」不符 |
| 悬空对象引用发布（`qcd_dangling` → 不存在 wiki） | 发布 API 返回 200 接受 | **FAIL**：与 QCD-02「悬空引用拒绝」不符（仅消费侧只读失败） |
| N=2 预算：任务含 3 个可读对象（skill S + skill T + wiki W） | `businessContext.status="partial"`，交付前 2 项，第三项整份省略 | **PASS**（QCD-05b 的 N 上限行为） |
| B 预算：单份正文 > 8192 字节（约 9KB wiki） | 读来源无 `businessContext` 块（实现直接返回原响应，未输出 `status:"partial"`） | **疑似 FAIL/需按 QCD-05a 形态判定**（超 B 后整份省略但未标 partial） |
| 无治理权限身份调用任务发布 API（roleA bearer） | HTTP 401 | 权限拒绝正确 |
| 无 capabilities 客户端带 `brief` 查询 | 结果 3，无 `contextBlocks` | **PASS**（QCD-08a 不投递） |
| 有数据无知识权限（roleAC）带 `brief` 查询待处理 | 结果 3，无 `businessContext` | 主数据不受影响，未泄露正文（QCD-04 部分）；但无任务读来源仍见目录（前述目录 ACL 缺口） |
| 有知识无 A 数据身份（仅 wiki/skill + 其他来源，role qcd-know 临时创建） | 读 A / 查 A 均 `isError=true`，无正文块 | **PASS**（QCD-04 有知识无数据主调用拒绝） |
| `lucy_read_source` 非法 `contextTask`（`123` / `"   "`） | 返回 200 + 数据 + `contextTasks` 目录 | **FAIL**（同前述校验不可达缺陷） |
| `lucy_query` 非法 `contextTask`（`123` / `""`） | `isError=true` 参数级拒绝 | PASS |

### 修复后复验（2026-12-25，本地注入修正源码至候选容器）

| 检查 | 结果 |
|---|---|
| `lucy_read_source` 非法 `contextTask`（`123` / 空白） | **PASS**：`isError=true`，无数据/块 |
| 目录 ACL 过滤：roleA 读来源无任务 | **PASS**：可见 `backlog`、`brief` 目录 |
| 目录 ACL 过滤：roleAC（无 wiki/skill 权限）读来源无任务 | **PASS**：整块省略，无 `contextTasks` |
| `brief` 任务正文交付 | **PASS**：complete，W+T 两项 |
| 无任务查询待处理数 | **PASS**：3，无正文块 |
| 带 `brief` 查询待处理数 | **PASS**：3，W+T complete |
| 重复任务标识发布 | **PASS**：首次 200、二次 409 `TASK_ID_CONFLICT`，原任务保留 |
| 悬空 wiki 引用发布 | **PASS**：400 `INVALID_TASK` |
| N=3 预算 | **PASS**：`partial`，交付前 2 项 |
| 单份正文 > B（约 9KB） | **PASS**：`businessContext:{items:[],status:"partial"}` |
| 无 capabilities 客户端带任务读来源 | **PASS**：无任何块 |

说明：本轮复验将修正后的 `mcp-proxy.ts`／`context-delivery.ts`／`admin/semantic-tasks.ts` 注入同一候选镜像容器后重启执行，未重新出包 clean 镜像；clean 候选镜像需提交代码后由标准构建流程重建。证据：[qcd-fix-verification.json](qcd-fix-verification.json)。

## 规范校对（截至 2026-12-27）

- 对照 `CONVENTIONS.md` 与 `runs/README.md` / run-record 模板自校：环境档位（隔离 Docker `lean`）、候选与镜像（`gitDirty=false`）、隔离项目/端口、与 QAN 共用夹具及 nonce、脱敏声明、判定（`FAIL` 部分执行，不可判 PASS，不主张 PASS／不推 S5）均有记录；判定词按 `CONVENTIONS.md` 使用 `FAIL`。
- 证据缺口（如实登记，不补造）：报告头未逐项列出模型/配置/身份/策略/数据/规则指纹全量（身份与 token 指纹见 `seed-qan-evidence.json`）；`runs/README.md` 的逐题自然语言记录表未按列填齐；未附当次 `docker compose ... down` 原始回执，2026-12-27 复核本机已无 `lucy-qan-uat` 容器与卷残留；QCD-08 `mip local` 逐工具计时/读取次数对照与 UAT-MIP 未执行。
- 「修复后复验（本地注入修正源码至候选容器）」仅为开发线索，不构成 clean 候选镜像 UAT 证据；正式复验须在提交修正并重建 `gitDirty=false` 镜像后重跑。

## 结论与后续

- 当前 `main` 上的 REQ-030-114 实现可完成“任务目录 + 指定任务正文 + 能力协商”的基础闭环（冒烟 8/8），但完整套件所需的多项合同能力与夹具尚未齐备/存在缺口：
  1. `lucy_read_source` 的非法 `contextTask` 校验不可达（实现缺陷）；
  2. 任务目录未按对象发现/正文权限过滤（实现缺陷/需复核）；
  3. 来源级直接绑定 W（无任务交付）未注册/未实现；
  4. F1–F4 预算/超限/慢读/故障注入、S3→S4→S3 阈值版本、特殊七类身份、QCD-07 原生宿主、QCD-08 旧客户端分块对照与 MIP 均未执行或未齐备。
- 因此本轮 **不能登记 QCD PASS 或推进 S5**；需先补齐实现缺陷与夹具后重跑完整 QCD-01–08。
- 证据：[qcd-smoke-evidence.json](qcd-smoke-evidence.json)、[qcd-basic-probe.json](qcd-basic-probe.json)、[qcd-negative-probe.json](qcd-negative-probe.json)、[qcd-negative-query-probe.json](qcd-negative-query-probe.json)。

> 脱敏：本目录证据不含明文 Token、密码或未脱敏凭据；本轮仅登记部分跑次；2026-12-27 已登记至测试台 INDEX／勾连表并同步开发台阶段为 S4.2（FAIL 部分执行，不可判 PASS）；≠ 可上线；≠ 发布取证。
