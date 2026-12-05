# REQ-0146 — 干净树晋升窗（2026-12-05）

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-WEBUI-PAGE-TREND` |
| 跑次 | `2026-12-05-cursor-wpt-clean-window` |
| 顺序 | 委托人批准：0146 → 0192 → 0183 |
| 环境 | 本机 `compose-lucy-1`／`project-lucy:demo` `sha256:467d9230…`；WebUI `:55176` |
| 判定 | **WPT-02 正式晋升仍 BLOCKED**（干净树已开，但可晋升样本未产出） |

## 做了什么

1. **干净工作树**：`git stash push -u`（`wpt-0146-clean-window-20261205-221121`）；HEAD=`ea4e8da5…` 与 `/api/health.gitSha` 一致。
2. **旧 inbox 样本不可 seed**：`20261201-173348-63ed5f9`／`writes-r4-…` 报告内已写死 `worktreeGitDirty:true`。
3. **重跑 `perf:page-trend --rounds 20`**（凭据仅环境变量）共 3 次：

| 尝试 | 结果 |
|---|---|
| r1 ~6min | `page.reload` → `ERR_CONNECTION_RESET`；无 `report.json` |
| r2 ~52s | `page.goto /admin/audit` → `ERR_CONNECTION_RESET` |
| r3（`restart lucy` 后）~48s | 同左，稳复现打在 **`/admin/audit`** |

日志期间容器出现 `webui-replace: … reason=confirmed_stall`，health 一度 `degraded`／`ktxRuntime.ready=false`。当前卷带规模水位（enabledTables 三千级），与 audit／大目录热路径叠加。

4. **已 `git stash pop` 恢复**原 dirty 工作内容（本窗不留下空树）。

## 结论

| 子项 | 状态 |
|---|---|
| 干净树窗可开 | **PASS**（stash 证明） |
| 产出 `worktreeGitDirty=false` 可晋升报告 | **BLOCKED**（规模 Demo 上 audit 页打穿 WebUI） |
| `docs/qa/perf-baselines/page-trends/` 首次 seed | **未执行** |
| 套件总判 | 仍 **NOT PASS**（≠ S5） |

## 下一步（不改 Spec 合同前提下）

1. **推荐**：另开 **无规模水位** 的 lean Demo 卷（或临时去掉 audit 热路径压力的隔离栈）再跑满 20 轮 → seed → compare。  
2. 或先修／降压 `/admin/audit` 在大目录下的 stall（产品／运维），再回本卷重跑。  
3. **禁止**伪造改写旧报告的 `worktreeGitDirty` 冒充晋升。

## 不可主张

- 不得主张 WPT-02 晋升 PASS／套件 PASS／S5  
- 不得把本窗 stash 实验写成「功能失败」
