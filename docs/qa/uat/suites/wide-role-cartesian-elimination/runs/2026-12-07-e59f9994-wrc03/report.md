# WRC-03 性能硬门与 fix6／fix7 回归对照

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-07（UTC+8） |
| 需求／套件 | REQ-0172／UAT-SUITE-WIDE-ROLE-CARTESIAN |
| WRC 候选 | `e59f9994193ae39d6f366ac60ec422ad55ec1c25`，`gitDirty=false` |
| 镜像 | `project-lucy:req0161-e59f9994`，`sha256:b8d4c0318323c1bf9f0aea018edb9e2f268b0462485b6876ea220af1208a2551` |
| 环境 | 独立项目 `lucy-wrc03-e59`，克隆 Gate A 卷及 MySQL 卷，split WAL，Lucy 2 CPU／4 GiB，`target-3m` |
| 分项结论 | 暖预览延迟硬门通过。快确认锁内延迟硬门 **BLOCKED**，有效样本 0。WRC-03 整项尚未通过 |

## WRC-03 两道硬门

| 场景 | 有效样本／采样尝试 | P50 | P95 | 合同与判定 |
|---|---:|---:|---:|---|
| 暖预览，仅确认响应 | 40／45 | 620.03 ms | **908.05 ms** | ≤ 1,500 ms，通过 |
| 暖预览，完整展示响应 | 40／40 | 622.06 ms | **988.04 ms** | ≤ 1,500 ms，通过 |
| 快确认，锁内基线复核至 RACS 验证 | 0 | — | — | ≤ 100 ms，**BLOCKED** |

- 从已通过 Gate A 的数据卷克隆，先校验镜像身份及 WAL。原 200 表与另一宽角色重叠，预探测影响 41 个 Agent。通过候选原生角色预览和保存入口，把专项角色的共享谓词组移到同库 `t_02801`～`t_03000`，保存收到运行确认。每个正式样本的影响范围均为 200 表、20 个可达 Agent。 [候选身份](evidence/wrc03/health-identity.json) · [WAL 分母](evidence/wrc03/wal-check.json) · [夹具配置](evidence/wrc03/fixture-setup.ndjson)
- 规模预检退出 0。产品追踪保留上限为 50 万行，低于 `target-3m` 的 55 万行下限。采样前向本跑次克隆库补齐，并在每个五样本批次前后读回行数。仅确认响应的一批在采样窗口内被清理至 50 万行，该批 5 个 HTTP 200 原样保留，全部从正式分母排除并补采。 [规模预检](evidence/wrc03/scale-recheck.log) · [原始样本](evidence/wrc03/wrc03.ndjson)
- 两种响应各独立预热 3 次，串行计 HTTP 请求至读完整响应，P95 用最近秩。完整展示最大 1,646.98 ms，计入分布。此处验证服务端暖预览延迟，前台 Chrome 的既有 Gate A 证据见[前次跑次](../2026-12-07-e59f9994-gate-a/report.md)。[样本摘要](evidence/wrc03/wrc03-summary.json)
- `e59f9994` 普通预览入口会签发客户端 `previewProof`，但没有传入快确认需要的服务端 `authorityProof` 或 `authorityMint`。签发器在两个输入均缺失时返回空证明，保存按严格复算执行。受保护内容夹具可在模块测试中显式提供可信围栏，候选的真实 Docker 产品入口尚无这条接线。本次沿用生产路径，快确认有效样本为 0。同镜像的 B-2 模块测试用项目模板作有效根目录复跑 32/32 通过，首跑沿用镜像默认空数据卷根目录导致 5 条失败。模块覆盖不用于锁内 P95 判定。 [生产签发调用](../../../../../../../webui/server/admin/row-policy-routes.ts#L270) · [证明生成](../../../../../../../webui/server/proxy/row-policy-preview.ts#L1883) · [模块复跑](evidence/wrc03/authority-unit-retest.log)

- 另在相同 200×20 夹具上走了一次真实预览后保存，HTTP 200，WAL 持久化与运行确认均成立。严格复算诊断有局部 `verifyMs=910.9`，它只覆盖现有的中间计时段。 [保存记录](evidence/wrc03/strict-control.ndjson) · [服务端计时](evidence/wrc03/strict-causal.jsonl)

## fix6／fix7 失败用例对照

候选为 `b92d1a8d`。对照从同一提交抽掉 `f5d4c955` 和 `d07a06ed` 的变更，保留 fix5、相同主线合入内容和主线的 `project.ts`。对照 Git 树为 `a00e08d771657689fdd9eb04801bf92adf474100`。两侧复用同一套本地依赖，固定 Node v24.13.1 与 Vitest v4.1.9。原始日志 42 个失败段落对应 41 个用例，MCP ACL 用例同时有断言和清理错误。每轮重跑覆盖这些失败所在的 **18 个文件／361 个测试**。 [对照树](evidence/fix67/compare-identity.txt) · [反向补丁](evidence/fix67/control-revert.patch) · [原始失败清单](evidence/fix67/unique-41.txt)

| 复跑方式 | 41 项两侧均失败 | 两侧均通过 | 仅 fix6／fix7 侧失败 | 全部 361 项失败数（对照／候选） |
|---|---:|---:|---:|---:|
| 单 worker，对照先跑 | 32 | 9 | 0 | 32／32 |
| 4 workers，对照先跑 | 33 | 7 | 1 | 34／36 |
| 4 workers，候选先跑 | 32 | 7 | 2 | 38／34 |

[逐项单 worker](evidence/fix67/comparison-41.tsv) · [逐项 4 workers](evidence/fix67/comparison-41-parallel.tsv) · [逐项反转顺序](evidence/fix67/comparison-41-reverse.tsv)

| 并发单轮出现的候选侧失败 | 定向四轮对照失败数 | 定向四轮候选失败数 | 观察 |
|---|---:|---:|---|
| Agent 拒绝空角色集，响应断言读取不到 `error.code` | 1/4 | 0/4 | 对照复现相同异常 |
| Token 拒绝 `expires_in=7d`，响应断言读取不到 `error.code` | 0/4 | 0/4 | 单轮差异未复现 |
| 禁用 Agent 后撤权流，临时目录清理 `ENOTEMPTY` | 3/4 | 3/4 | 两边重现相同清理竞态 |
| 幽灵角色／禁用 Agent 的 403 用例，临时目录清理 `ENOTEMPTY` | 2/4 | 3/4 | 两边均可复现，样本不足以判定失败率变化 |

[定向复跑逐项证据](evidence/fix67/suspects.tsv)

**纳入判断**：41 个原失败范围和追加并发复测中，未确认 fix6／fix7 新增的产品回归。基线与候选仍有失败，包括双侧可复现的清理竞态及一个未复现的单轮响应断言异常。fix6／fix7 可以进入下一版验证候选，合并集成候选应重验 Gate A 和受影响的 WRC 分项。本轮使用原定 `e59f9994`，未合入 fix6／fix7。快确认仍需真实的权威证明签发和锁内全段计时，接通后补齐 40 个有效样本。
