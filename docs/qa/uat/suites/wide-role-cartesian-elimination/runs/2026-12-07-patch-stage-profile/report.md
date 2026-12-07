# 单次 Agent PATCH 分段耗时与内存剖析（REQ-0172 WRC-01 水位定位）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 单次 Agent PATCH 分段耗时与内存剖析 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | 0c4fd4cf（T5）+ 临时埋点 `stage-probe.patch`；隔离栈 lucy-v3-wrc（2C/4Gi，target-3m） |
| 适用范围 | 定修复方案前的过程证据；不是 UAT，不改任何台账状态 |
| 输出位置 | docs/qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-patch-stage-profile/report.md |

## 结论

1. **没有单一大头。** 一次 PATCH 把整份访问配置文档完整读、解析或摘要了 **11 遍**：A1、A2、A3、B1、C1、C2、C3a、C3c、C5a、C5b1、C5f。每遍 150–400 ms，V8 堆增长 25–60 MiB。无变更的 small→small 也全量走一遍：11 遍合计约 2.9 s（总计 3.9 s），堆累计正增量约 300 MiB。
2. **用户点名的几段都不是大头。**
   - `analyzeNarrowing`：无收窄时 ≤ 16 ms；有收窄时 235–463 ms。
   - `prepareCommittedPolicy`：中位约 500 ms，其中 `commitSplitReadOnlyPolicy` 250–475 ms，`v8.serialize` 加写文件只有约 20 ms。
   - 响应序列化 ≤ 9 ms（宽 Role 时响应体 2.1 MB）。
3. **水位主要由「分配量 × 分配器滞留」决定，不是活跃数据。**
   - 空闲经 V8 memory reducer 后：RSS 593 MiB，V8 堆只有 73 MiB，external 5 MiB，即约 460 MiB 匿名内存不在 JS 堆里。
   - smaps 显示其中 192 MiB 在 17 个约 64 MiB 的 glibc 线程 arena 中，68 MiB 在主 `[heap]`。
   - 请求尾部非堆匿名内存还会再涨约 170 MiB，而 JS 堆不涨（峰值 1083 MiB）。
4. **分配器调参不是主杠杆。** `MALLOC_ARENA_MAX=2` 下空闲 600 MiB（对照 593 MiB），峰值不降；该轮耗时受宿主 CPU 争用污染作废（load 20，另一会话的 b4-t10k 栈约 150% CPU），只取内存结论。
5. **方向 2（冷启动）旁证：** 每次 PATCH 前空闲 359–376 MiB，60 s 内无写入时没有尖峰；首个 PATCH 在冷启动后起点即 733 MiB，与 REQ-0171 冷启动水位同源。

## 分段表（干净轮 r1，耗时取中位，单位 ms）

| 段 | noop small | bind small→wide | narrow wide→small | noop wide |
|---|---:|---:|---:|---:|
| 1 预览与 gate（A1–A8、B0、B1） | 1312 | 1526 | 2057 | 2979 |
| 2 analyzeNarrowing | 10 | 348 | 235 | 8 |
| 3 WAL 提交（C1、C2、C3a–c、C4a–b、C6） | 956 | 1549 | 1285 | 964 |
| 4a prepareCommittedPolicy | 534 | 439 | 545 | 499 |
| 　└ commitSplitReadOnlyPolicy | 336 | 287 | 373 | 301 |
| 　└ v8.serialize + 写文件 | 23 | 17 | 21 | 17 |
| 4b coldProof 加载与复核（C5a、C5f） | 347 | 347 | 493 | 423 |
| 4c 激活 IPC（C5g，含代理侧） | 424 | 407 | 597 | 623 |
| 5 响应投影与序列化（D、E） | 123 | 145 | 252 | 126 |
| **PATCH 总计** | **3865** | **5072** | **5980** | **5881** |

各段内 V8 堆累计正增量（MiB，约为分配量下限）：段 1 为 78–176，段 3 为 117–148，段 4a 为 42–52，段 4b 为 33–66，其余 ≤ 29。

## 重复全量处理的来源

| 埋点 | 做了什么 |
|---|---|
| A1 / B1 | `readAuthoritySnapshot`：读冷证明，取原文并解析配置（legacy 分支提交前再读一次） |
| A2 | 对 A1 拿到的原文再 `parse` 一次 |
| C1 / C5a / C5f | `loadColdProof`：写端读一致状态、激活前、激活后复核，各一次 |
| C2 | `digestCandidateConfig`：候选全文 YAML stringify → parse → 摘要 |
| C3a | 事务内 `readWalAccessDocument` + `canonicalAccessDocumentDigest`（同样 stringify → parse） |
| C3c | 候选再做一次 canonical 摘要 |
| C5b1 | `commitSplitReadOnlyPolicy(raw)`：全量解析并编译策略 |

## 证据

本目录 `evidence/` 下的文件：

- `r1-summary.json`、`r1.log`、`r1-rss-samples.tsv`：干净轮分段耗时与 100 ms 进程树 RSS 采样（表格数据来源）。
- `r2-arena2-summary.json`、`r2-arena2.log`：`MALLOC_ARENA_MAX=2` 对照轮，仅内存结论可用（耗时作废）。
- `cdp-mem-poll.ndjson`、`cdp-mem-poll-incontainer.mjs`：150 ms 粒度的 memoryUsage、V8 heap space 与 RssAnon。
- `cpu-profile-analysis.txt`：请求窗与响应后窗 CPU profile 的分析输出；响应后 12 s 主线程忙碌 < 100 ms。原始 cpuprofile 每份约 0.1–1.2 MB，共约 4 MB，未入仓，仍在 `inbox/req0172-t5/cdp-prof/`（临时目录，可能被清理）。
- `stage-probe.patch`：埋点补丁，只在剖析 worktree 与临时镜像 `project-lucy:v3p-profile` 中，未提交。
- `stage-profile.mjs`：单次 PATCH 分段采样脚本。
