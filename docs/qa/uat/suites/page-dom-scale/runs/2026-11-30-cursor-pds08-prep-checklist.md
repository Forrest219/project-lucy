# UAT-PDS-08 开跑前 Prep Checklist（REQ-0131）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 席位 | Wave1 P131-prep（Cursor fixer） |
| 用例 | **UAT-PDS-08** — Role 详情页与行权限面板（[cases.md](../cases.md#uat-pds-08--role-详情页与行权限面板adminrolesroleid25003000-表承接-req-0131-v10)） |
| 合同 | [Spec v1.0 SC-01–SC-06](../../../../specs/lucy-20261130-large-catalog-role-config-ui-perf-spec.md)；水位 [scale-baseline.md §1.3](../../../scale-baseline.md#13-未来-3-个月目标生产规模档target-3m归属-req-0138) |
| 本文性质 | **Prep only** — 可执行前置与取证清单；**≠ UAT-PDS-08 PASS**；**≠ REQ-0131 功能合同收口**；**≠ 可上线** |

---

## 0. 执行者须知

- **禁止**在未达 `target-3m`＋`2C/2Gi`（且**未**设 `UAT_T3M_RELAX_RESOURCE`）时主张规模结论；记 **`BLOCKED`**。
- **禁止**用 lean demo（<2,500 表宽 Role）冒充 SC-01–SC-06。
- 浏览器：**系统 Chrome headed**，**1920×1080**，每轮断言 `document.visibilityState === "visible"`（见 [fixtures §2](../fixtures.md#2-浏览器与计时)）。
- 凭据：**不得**把密码写入本仓、跑次或截图说明；登录见下文 §2。
- 原始 JSON／HAR 建议落 `inbox/uat-pds08-<YYYY-MM-DD>/`（见 [fixtures §6](../fixtures.md#6-证据槽)）。
- 命令副本（可选）：[`inbox/uat-pds08-runbook.md`](../../../../../../inbox/uat-pds08-runbook.md)。

---

## 1. 栈与水位（`target-3m` + `2C/2Gi`，无 RELAX）

### 1.1 目标态

| 项 | 下限／钉死值 | 核验 |
|---|---|---|
| Profile | `target-3m`（REQ-0138） | `npm run uat:scale-baseline:check:target-3m` **exit 0** |
| 容器资源 | **CPU ≤ 2 核 / RAM ≤ 2Gi**，**已限制** | check 资源行 PASS；**勿**设 `UAT_T3M_RELAX_RESOURCE` |
| 启用表 | ≥ 3,200 | check 输出 |
| RLS 表 | ≥ 200 | check 输出 |
| 宽 Role | `uat_role_wide_3k`，显式 **2,500–3,000** 表（seed 默认 2,800） | check「宽 Role」行 |
| 对照 Role | `uat_role_catalog_bound`（`catalog_bound`）；`uat_role_small`（10–50 表） | check／手核 |
| Marker | `/data/lucy/.lucy-scale-seed` profile=`target-3m` | ensure 日志 |

### 1.2 推荐命令序（复制细节见 runbook）

1. **平滑升级 + §1 scale 水位**（保留卷；非 `--fresh` 默认）：
   - `BUILDPLATFORM=linux/arm64 npm run demo:upgrade:scale`
2. **叠加 2C/2Gi 门禁档**（与 demo 同卷，非第二产品栈）：
   - `docker compose -f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml up -d --force-recreate lucy`
3. **等待 healthy**，记录 WebUI／MCP 端口（默认 `55176`／`57881`，以 `docker compose ps` 为准）。
4. **Ensure / Check（正式门禁必须 unset RELAX）**：
   ```bash
   env -u UAT_T3M_RELAX_RESOURCE npm run uat:scale-baseline:ensure:target-3m
   env -u UAT_T3M_RELAX_RESOURCE npm run uat:scale-baseline:check:target-3m
   ```
5. **手核资源上限**（容器名以本机为准，历史 receipt 为 `compose-lucy-1`）：
   ```bash
   docker inspect "$(docker compose -f deploy/compose/docker-compose.demo.yml ps -q lucy | head -n1)" \
     --format 'Memory={{.HostConfig.Memory}} NanoCpus={{.HostConfig.NanoCpus}}'
   ```
   期望：`Memory=2147483648`，`NanoCpus=2000000000`。
6. **UAT-PDS-R0 冻结**：`git rev-parse HEAD`、`git status --porcelain`、`/api/health` 版本字段、上述 check 日志路径。

### 1.3 失败即停表

| 条件 | 记号 |
|---|---|
| check:target-3m 非 0 | **BLOCKED**（先修水位／资源，勿进浏览器） |
| `UAT_T3M_RELAX_RESOURCE=1` 或 Memory/NanoCpus=0（未限制） | **BLOCKED**（去掉 RELAX／挂上 customer-stability 覆盖层） |
| 宽 Role 表数 <2,500 或 >3,000 | **BLOCKED** |

---

## 2. 登录 WebUI

- 环境为本机 demo（`127.0.0.1`／`localhost`，端口以 compose 映射为准）时：按仓库规则 **`.cursor/rules/lucy-webui-uat-login.mdc`**，从桌面凭据文件 **`/Users/forrest/Desktop/lucywebui logi.txt`** 读取（**现读**；顺序：登录账户 → 备用标识 → 密码；**回复与跑次不写密码**）。
- 登录成功后再导航 Role 页；跑次只写「已登录（本机 demo）」。

---

## 3. 打开宽 Role（2,500–3,000 表）

| 步骤 | 动作 | 记录 |
|---|---|---|
| 3.1 | 前台打开 `http://127.0.0.1:${WEBUI_PORT}/admin/roles/uat_role_wide_3k`（或侧栏：**治理 → 角色** → 选 **UAT target-3m wide role**） | 冷／热进入是否侧栏 SPA |
| 3.2 | 确认页头与主工作区可交互（**E1**）；切换 **行权限** 面板 | 导航→可交互耗时（与 API **分列**） |
| 3.3 | 可选：「展开已选表」态再测一轮 DOM／Long Task（**SC-02** 第二口径） | 首屏 vs 展开态两份计数 |

夹具 ID 速查（seed-target-3m）：

- 宽 Role：`uat_role_wide_3k`
- `catalog_bound`：`uat_role_catalog_bound`
- 小 Role：`uat_role_small`

---

## 4. 证据槽（跑次必填）

跑次中逐项填表；越线按 §7 判定。

| # | 证据 | 采集方式 | 对齐 SC／步骤 |
|---|---|---|---|
| E-NET-01 | 加载期 `GET/POST /api/admin/row-policy/templates*`（含 `…/templates/batch`）**次数** | DevTools Network 或 Playwright `page.on('request')`；仅计首次打开宽 Role + 切换到行权限面板窗口 | **SC-01**（硬：**≤ 5**） |
| E-NET-02 | 同窗其它管理读（Role 本体、候选表摘要等）与 **页面总并发 HTTP** | 分列记账 | **观测**（OQ-2；不作硬失败） |
| E-PERF-01 | 主线程 **Long Task Max**（ms） | `PerformanceObserver({ entryTypes: ['longtask'] })`，点击导航前布防 | **SC-02**（硬：**≤ 200**） |
| E-DOM-01 | 主工作区容器 DOM 节点数（**不含**外层侧栏壳）；1920×1080 | `document.querySelector` 钉主工作区根 + `element.querySelectorAll('*').length` 或探针脚本；首屏稳定态 + 展开已选表态各一次 | **SC-02**（硬：**≤ 1,500**） |
| E-INT-01 | 搜索过滤 + 连续勾选/取消 **10** 张表；单次勾选→UI 反馈（ms） | `performance.now()` 差；断言草稿集合与勾选态一致 | **SC-03**（硬：**≤ 100ms**／一致） |
| E-INT-02 | 仅展开 **1** 张已配置 RLS 的表；预览请求仅对当前展开表 | Network 过滤 preview／templates 相关 | **SC-04** |
| E-CAT-01 | 打开 `uat_role_catalog_bound`：加载／切换期间 **`templates*` = 0**；可见目录绑定不支持行级策略提示 | Network 计数 + 可见文案 | **SC-04**（硬：0 次） |
| E-SAVE-01 | 宽 Role 草稿上点 **保存**：请求体授权集合与草稿 **100% 一致**；入口可达；若 503／协调器忙 → 恢复提示且草稿不丢 | 捕获 save 请求 JSON vs  UI 草稿快照 | **SC-06**（硬：体一致；503 韧性见 0132／0134） |
| E-REG-01 | 小 Role `uat_role_small`：编辑、REQ-0129／0130 向导、失效授权清理 | 冒烟步骤 | **SC-05** |
| E-API-01 | 关键 API 耗时／状态分列 | 同窗 `fetch` 或 Network | cases 步骤 1「与 API 分列」 |
| E-META | `gitSha`、dirty、`lucyVersion`、`visibilityState`、端口 | R0 | — |

**Network `templates*` 计数口径**：从导航发起至行权限面板首屏模板区进入稳定态（无加载骨架误报「无模板」— **E3**）为止；含重试分片，不含用户事后手动刷新。

---

## 5. SC-01–SC-06 ↔ Spec 元素 E1–E9 映射

| SC | 可打假条件（摘要） | 主要元素 | PDS-08 步骤 |
|---|---|---|---|
| **SC-01** | 加载期 `templates*` HTTP **≤ 5** | E1（首访可交互） | cases §步骤 1–2 |
| **SC-02** | DOM **≤ 1,500**；Long Task Max **≤ 200ms** | E1、E9（工作区可见态） | 步骤 3 |
| **SC-03** | 勾选反馈 **≤ 100ms**；草稿与 UI 一致 | E5、E6 | 步骤 4 |
| **SC-04** | 按需预览；`catalog_bound` **0** 次 `templates*`；batch↔GET 语义等价；失败 `status: "error"` 非伪装 `no_template` | E2–E4、E9 | 步骤 5–6；（等价性可引后端单测 + 抽测） |
| **SC-05** | 小 Role／向导零回归 | E1–E9（小 Role 子集） | 步骤 8 |
| **SC-06** | 保存体＝草稿；入口可达；503 不丢草稿 | E7、E8 | 步骤 7 |

| 元素 | 用户可见面 | 本跑次触点数 |
|---|---|---|
| **E1** | 大授权 Role 首访主工作区可交互 | §3 宽 Role 打开 |
| **E2** | 未选表行权限提示 | 可选：清空勾选后看面板 |
| **E3** | 批量加载中不显示「无模板」 | 加载窗口目视 + Network |
| **E4** | 读取失败可重试，不伪装无模板 | 若有 error 片则抽测；否则记 N/A |
| **E5** | 搜索无命中引导；勾选保留 | §4 E-INT-01 搜索段 |
| **E6** | 勾选即时反馈与草稿一致 | §4 E-INT-01 |
| **E7** | 写窗 503／忙时恢复提示不丢草稿 | §4 E-SAVE-01（若未触发 503 记观测） |
| **E8** | 页头「保存」唯一 primary | 目视页头 |
| **E9** | 勾选态、摘要、按需展开卡片 | §3–§4 全程 |

---

## 6. 跑次报告文件名模板

完成后新建（**仅新增 runs 下文件**；**勿**在本 prep 阶段宣称 PASS）：

```text
docs/qa/uat/suites/page-dom-scale/runs/YYYY-MM-DD-<agent>-pds08-page-dom-scale.md
```

示例： `2026-11-30-<agent>-pds08-page-dom-scale.md`

报告头部建议字段：日期、席位、环境（WebUI／MCP URL、**2C/2Gi**、check exit code）、候选 `gitSha`、夹具 Role ID、**判定**（`PASS`／`FAIL`／`BLOCKED`／`NOT RUN`）、证据目录 `inbox/uat-pds08-…/`、**不可主张** 段（≠ 可上线；写窗零 503 ≠ 0132 PASS）。

套件通用命名仍见 [runs/README.md](./README.md)（`…-<batch>-page-dom-scale.md`）；**PDS-08 定向跑次推荐带 `-pds08-` 以免与历史 batch 混淆**。

---

## 7. 判定规则：硬失败 vs FAIL-OBSERVE vs BLOCKED

| 级别 | 适用 | 规则 |
|---|---|---|
| **BLOCKED** | 环境／水位 | 缺 `target-3m`、未 `2C/2Gi`、设了 `UAT_T3M_RELAX_RESOURCE`、宽 Role 不在 2,500–3,000 表、容器 unhealthy、无法前台 Chrome |
| **FAIL**（硬门禁） | **仅 UAT-PDS-08** | **SC-01–SC-06** 任一条越线即 **FAIL**（非 FAIL-OBSERVE）。具体：`templates*` >5；DOM >1,500 或 Long Task >200ms；勾选 >100ms 或草稿不一致；`catalog_bound` 出现 `templates*`；小 Role 回归失败；保存体 ≠ 草稿 |
| **FAIL-OBSERVE** | **其它 UAT-PDS-01–07** 等 | 参照线 primaryReady >1000ms 等（见 [fixtures §1](../fixtures.md#1-参照线观测口径不新立合同)）— **不适用于 PDS-08 合同硬门禁** |
| **观测项**（PDS-08 记入跑次，不单独 FAIL） | OQ-2 等 | 页面**总并发 HTTP**；写窗后端是否仍 503（REQ-0132／0134）；consoleErrors>0（fixtures 惯例记观察） |
| **PASS** | 全部硬门禁满足 + 步骤完成 | **仅跑次作者在有完整证据后填写**；prep 清单不算 PASS |

清理：按 [cases §清理](../cases.md#uat-pds-08--role-详情页与行权限面板adminrolesroleid25003000-表承接-req-0131-v10) 与 [fixtures §5](../fixtures.md#5-清理) — 临时测试 Role 还原；勿动共享基线 9 roles／2 agents。

---

## 8. Prep 自检（执行者打勾）

- [ ] `env -u UAT_T3M_RELAX_RESOURCE npm run uat:scale-baseline:check:target-3m` → 0
- [ ] customer-stability 覆盖层已挂；Memory/NanoCpus 手核通过
- [ ] 已登录 WebUI（凭据来自桌面文件，未写入仓库）
- [ ] 已知三 Role ID 与 WebUI 入口 URL
- [ ] 已读 Spec SC-01–SC-06 与 cases UAT-PDS-08 步骤 1–8
- [ ] 证据目录 `inbox/uat-pds08-…/` 已建
- [ ] 明确：**本文完成 ≠ UAT-PDS-08 已跑完 ≠ PASS**

---

## 9. 相关指针

- 套件：[suite.md](../suite.md)（PDS-08 承接 REQ-0131）
- Plan 压力窗：[req0131-p175-stress-uat-closure-plan.md](../../../../plans/lucy-20261130-req0131-p175-stress-uat-closure-plan.md) Wave 3
- REQ-0138 收口（夹具已解锁）：[2026-11-30-req0138-s5-closure-record.md](../../../../reviews/2026-11-30-req0138-s5-closure-record.md)