# Trace Spec、落地与 worktree 检查（2026-12-12）

> 历史审计快照，保留检查发生时的分支、版本、状态与验证事实；后续迁车/补件以[0.43统筹Plan](../plans/lucy-20261212-trace-development-handoff-plan.md)和[本次复核](2026-12-12-trace-development-handoff-review.md)为准。此归档不把原定0.45、初始工作区状态或单测成绩当作当前需求状态/UAT。

初始检查基准：主工作区 `lucy-v0.42`，HEAD `764611bf222f940bcdf721392fc59017ad3b6bc0`。收尾期间另一个会话合入 metric 集成，末次基准为 `3cf3d0ea58628cdd38f604361771d1dc87a5116f`。增量中的 trace 核心和相关 Spec 未改；Proxy 新增指标工具分支，已在新 HEAD 复跑定向测试。检查使用本地文件和 Git 引用，未执行 fetch。本报告是检查快照，不替代各 Spec 头部现值或测试台结论。

结论：trace 内核、调用级 span 与证据导出已有实现；问询采集已实现待 UAT，输入输出留痕按 0.41 限定范围收口，新的追踪展示仍在 S3。发现一个已复现的容量清理缺陷、一处整条 S5 缺必做证据，以及若干状态镜像漂移。没有发现 trace 运行代码仅滞留在未合并分支。

## 需要优先处理的发现

### 1. P1：trace 字节容量上限失效（REQ-0133 / Spec 62）

[evidence.ts:932](../../webui/server/trace/evidence.ts) 创建活跃的 `.iterate()` 游标后，:935 调用 `estimateTraceStoreFileBytes`。该函数 :870 的 `database.pragma("page_count")` 被 better-sqlite3 拒绝，错误为 `This database connection is busy executing a query`；:873–874 把错误吞掉并返回 0。因此只超过字节上限、未超行数和保留时间的库不会选出清理候选，还会报告 `reason=noop`、`hasMore=false`。

独立探针已复现：5 个新 trace，实际 SQLite 分配大小 40,960 B；设置 `maxBytes=1`、`maxRows=500000`，返回删除 0、候选 0、`noop`、`hasMore=false`，5 行全部保留。现有 284 个定向测试通过，未覆盖这个回归。

实际调用方包括 [maintenance worker:14](../../webui/server/runtime/trace-maintenance-worker.mjs)、[Proxy 懒清理:1353](../../webui/server/proxy/mcp-proxy.ts) 和 [audit-retention:1010](../../webui/server/proxy/audit-retention.ts)。不是仅测试辅助函数的问题。行数和时间保留分支仍有独立门槛，本发现不表示所有清理均失效。

`git blame` 定位 `.all()` 改 `.iterate()` 来自 `a4fcbcb60`（2026-12-07）。建议先在创建 iterator 前读取容量统计，并加入只触发 maxBytes 的回归；容量读取失败须可观察，不能当成 0。

### 2. P1：REQ-0133 的整条 S5 与必做证据冲突

[Spec:10–11](../specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md) 标 `S5.func`，但同文件 :30 明确“整条标 S5 须 A+B+C 全部关闭”。[cases.md:3](../qa/uat/suites/cold-start-catalog-trace-purge/cases.md) 要求所有必做用例在 target-3m、慢盘等合同条件下执行。

唯一正式跑次 [2026-11-30:18](../qa/uat/suites/cold-start-catalog-trace-purge/runs/2026-11-30-kscc-cscp-first.md) 明确快照命中未单独实测；:36 的 Phase C 证据是代码与单测；:37 明确诊断 HTTP 端点未挂；:48 明确“不捆绑宣称整条 REQ-0133 S5”，慢盘实时清理的 readyz 门禁留后续。未找到后续 CSCP 正式补跑。

[getTraceDiagnosticMetrics:1222](../../webui/server/trace/evidence.ts) 已导出，但未检出 admin 路由调用，仍未满足 Spec §2.3 的管理员鉴权诊断端点合同。

建议：按原合同补齐 Phase A/C 实现和必做 UAT，再决定整条收口；若要缩小出口，需显式修订合同，不能只靠当前 PASS WITH FINDINGS 推定硬门通过。

### 3. P2/P3：状态和授权镜像存在漂移

| 条目 | 冲突位置 | 判定 |
|---|---|---|
| REQ-0219 | Spec :19、Plan :16 已写 v1.3 获授权合入 0.41；Spec :35–37 仍说保留 S3/0.45、增补授权未发前禁改代码 | 正文旧授权句未清理，以头部现值为准 |
| REQ-0218 | Spec :18–19、INDEX :59 为 S4；suite :7/:12 仍 S3 | suite 阶段镜像漏更；NOT RUN 与无跑次相符 |
| REQ-0128 | Spec :11 为 v0.3 且已有配对 Plan；e2e-ledger :111 仍称 v0.1、不做详细设计、不立 Plan | 台账仍是旧设计快照 |
| P1-36 | Spec :21 仍写 INDEX NOT RUN，INDEX :175 已 PASS WITH GAP | 测试台指针陈旧 |
| REQ-0133 | Spec :15 仍写 NOT RUN；runs/README :3 仍称 S1、未授权 | 测试入口陈旧，另有上述实质 S5 缺口 |

## Spec 与落地矩阵

| 层 | Spec / 需求 | 当前落地与边界 |
|---|---|---|
| 问询与源归因基础 | [08](../../webui/docs/08-mcp-audit-question-tracing-spec.md)、[138](../../webui/docs/138-lucy-query-execution-and-turn-correlation-reliability-spec.md) | 数据源正规化、问询推断、可选原话、identity/session/turn 归属的存量基础。138 头部仍有“待部署复验”历史口径，不能作为新增追踪 UAT 证据 |
| Trace / Evidence 内核 | [62](../../webui/docs/62-trace-evidence-kernel-spec.md) | schema/helper、WAL、trace/evidence 写入、策略/结果/source evidence、Trace API/Drawer、脱敏和 purge 已有实现。initialize/list spans 为非阻塞延期项；容量清理有本次发现 |
| 调用级 span | [P1-36 / REQ-030-057](../specs/lucy-20261116-trace-span-ledger-spec.md) | S5.func scoped。`access_trace_span` 与调用流水同事务写入，新增行有唯一 trace 约束。Tier-A UAT PASS WITH GAP；TRC-07/08/09、正式 complete 封存/F-02 明确另期；[裁决记录](2026-11-22-p136-p137-s5-closure-record.md) 支撑限定范围收口 |
| 采集 | [REQ-0218](../specs/lucy-20261209-inquiry-question-capture-spec.md) | S4，`5e1cc4f8` 实现已在当前主线。含 begin/参数原话采集、追问、按身份处理和归属。测试台 NOT RUN，没有 runs；真实宿主 SC-12 未验 |
| 输入输出留痕 | [REQ-0219](../specs/lucy-20261209-lucy-io-full-record-spec.md) | 0.41 限定范围 S5：SC-01/04/08/10/11，有 narrow-2 和委托人范围裁决。v1.3 SC-13–22 超时/取消/缺证回退代码已在当前树，隔离 UAT 待跑。SC-02/03/05/06/07/09/12 定版 0.45 |
| 追踪展示 | [REQ-0220](../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md) | S3，已获开发授权，目标 0.45；新接入类别、筛选计数与步骤时间线没有完整落地，UAT NOT RUN。现有 Trace Drawer 不等于本条升级已实现；导航 IA 不变 |
| 正式证据导出 | [REQ-0127 A1](../specs/lucy-20261129-audit-evidence-chain-a1-spec.md) | S5.func，wave2 + gapclose PASS。正式合同载体是 export-pack-v2；旧 export-pack 为 legacy，不能作为正式完整证据包 |
| 清理/冷启 | [REQ-0133](../specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md) | 代码有 catalog 缓存、快照和分片清理；登记整条 S5.func，但证据与端点落地有上述缺口 |
| 异步写入/冷热归档 | [REQ-0136](../backlog/entries/REQ-0136-audit-trace-async-writer-and-tiering.md) | S0，仅需求方向，无独立 Spec、未授权。独立维护清理 Worker 不代表审计写入异步队列与冷热分层已交付 |
| query-bind 失败关联 | [REQ-0128](../specs/lucy-20261128-query-bind-runtime-failure-trace-spec.md) | S1 v0.3-draft，已有 Plan，未确权/未授权，测试台 not_registered；不能主张该强化已落地 |

相邻存量合同：89/94（问询与调用流水、Drawer）、125（生成 SQL 热存）、137（审计证据硬化）、140/141（双粒度 CSV 与元数据），以及调用链故事线 Spec。124 cold-store 已被 125 取代，仅 optional/legacy。现有功能和单测不是 REQ-0218、REQ-0219 v1.3、REQ-0220 新合同 UAT 的替代。

REQ-0219 的 narrow-2 原始报告写 NARROW_PASS / ≠S5，但后续 [收口记录:11/17](2026-12-10-req0219-s5-closure.md) 有委托人缩范围裁决，suite :82–98 也明确范围，不能据旧句直接打回限定范围 S5。报告的 gitDirty=true、imageMatchesWorktreeHead=false 是候选复现限制；它仍记录镜像摘要和实际 gitSha。尤其 SC-05 未验，不能把本次 S5 扩大为“不留数”验收已通过。

## Worktree 检查

| 路径 | 分支 / HEAD | 状态与主线关系 |
|---|---|---|
| `/Users/forrest/GitHub/project-lucy` | `lucy-v0.42` / `3cf3d0ea` | 11 个修改、10 个未跟踪项；比本地 origin ahead 11。未碰这些既有改动 |
| `/private/tmp/lucy-metric-v042-integration` | `codex/metric-v042-integration` / `3cf3d0ea` | 审计期间另一个会话先提交 `06007e07`，再合流至 `3cf3d0ea`，末次快照 clean；与主线同 HEAD |
| `/Users/forrest/.codex/worktrees/patch-0411-evidence/project-lucy` | `codex/0.41.1-release-evidence` / `06259d40` | clean；主已包含，落后主 27 |
| `/Users/forrest/.codex/worktrees/patch-0411/project-lucy` | `codex/0.41.1-detail-hotfix` / `15e42bc9` | clean；主已包含，落后主 29 |
| `/private/tmp/lucy-base` | detached / `ca343e82` | 路径不存在，Git 登记 prunable |
| `/private/tmp/lucy-head2` | detached / `5f2caa0a` | 路径不存在，Git 登记 prunable |
| `/private/tmp/lucy-head3` | detached / `a16b881f` | 路径不存在，Git 登记 prunable |

初始主线为 13 个修改、23 个未跟踪项、比 origin ahead 5；这些差异随其他会话合流减少，非本次检查清理。无本地 `feat/0.45-inquiry-trace` 分支或工作树；本地保留 `origin/feat/0.45-inquiry-trace=7ad0b2f8`。相对末次主线主独有 110、trace 独有 2：

- `0b9c9be5`：11 份旧 IOR FAIL 跑次与独立审阅证据未在主线出现。审阅对象是旧 `04c1cb33`，不能直接推翻后来的 scoped S5，但建议把相关历史证据按日期和候选归档回流。
- `7ad0b2f8`：测试登记。两个 root tests 已在主线登记（root-test-registry.json :1687、:1937），无需为此补合运行代码。

没有发现 trace 运行代码仅留在上述分支；未执行 cherry-pick、merge、worktree remove 或 prune。

Docker 只读检查：没有 Compose 项目指向三个失效 worktree。当前有 `lucy-orc-uat`（8 running）、`lucy-v042-three-batch`（1 running）、`project-lucy`（2 running + 1 Exited(0) init）。init 容器约已退出 35 小时，所属会话收尾时应按 Compose 生命周期处理；当前可能有其他活动会话，本次未停容器或删卷。

## 本次验证

- 6 份核心 Spec 单文件 `lint-spec-docs` 通过：P1-36、REQ-0128、REQ-0133、REQ-0218、REQ-0219、REQ-0220。门禁不能发现上述证据语义冲突。
- 在末次 HEAD `3cf3d0ea` 统一复跑 19 个定向 vitest 文件、284 个测试全部通过，17.67 秒：覆盖 trace/kernel/span/API/export、inquiry-capture、IO、retention、timeout。
- 首次沙箱运行因 loopback listen EPERM 超时或失败；允许本机回环监听后重跑全通过。出现 `ServerResponse` close listener 数量 warning，未将其当作功能失败。
- 独立内存 SQLite 探针确认 maxBytes 缺陷，未写生产数据。
- 本次未启动新 Docker 栈、未执行 UAT、未做浏览器验收；上述单测结果不改变测试台现值。

复现容量缺陷（仓库 `webui/` 下执行）：

```sh
node --import tsx --input-type=module <<'JS'
import Database from 'better-sqlite3';
import { prepareTraceDatabase, writeTraceEvent, purgeTraceEvidence } from './server/trace/evidence.ts';
const database = new Database(':memory:');
prepareTraceDatabase(database);
for (let i = 0; i < 5; i++) {
  writeTraceEvent(database, {
    traceId: 'audit-repro-' + i, spanId: 'span-' + i,
    spanType: 'mcp_tools_call', actorKind: 'agent', status: 'ok',
    startedAt: new Date().toISOString()
  });
}
const sizeBefore = Number(database.pragma('page_count', { simple: true }))
  * Number(database.pragma('page_size', { simple: true }));
const result = await purgeTraceEvidence(database, {
  maxBytes: 1, maxRows: 500000, incrementalVacuumPages: 0
});
console.log({ sizeBefore, result, remaining: database.prepare('select count(*) n from trace_events').get() });
database.close();
JS
```

建议处理顺序：容量清理缺陷及独立回归 → REQ-0133 必做证据/诊断端点 → REQ-0218 与 REQ-0219 v1.3 隔离 UAT → 状态镜像和历史证据回流。REQ-0220 和 REQ-0136 按其现有授权与列车范围继续，不用存量 Trace Drawer 或维护 Worker 冒充新增能力已交付。
