# UAT-SUITE-WEBUI-PAGE-TREND — 2026-12-05 cursor B2 WPT 重确认

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-WEBUI-PAGE-TREND`（REQ-0146） |
| 跑次 | `2026-12-05-cursor-b2-wpt` |
| 批次 | S4 共享镜像编排 **B2**（Stack-L lean） |
| 环境 | 本机 Docker demo **lean**；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp` |
| 镜像 | `project-lucy:demo` → `sha256:6aa34bd80aecbe16a8d694ff19dd97fe2998375374c08f24ea27f9f9a208bec5` |
| 指纹 | 工作树 `gitSha=ea4e8da5e028e6dde98263da3ceb70c9b294f9f1`；`worktreeGitDirty=true`；`/api/health` `instanceGitSha` 同左、`instanceGitDirty=true` |
| 套件总判 | **NOT PASS**（与 r4 一致；不得主张整套 PASS） |
| 执行方 | Cursor tester |

## 本跑次范围（D2）

工作树仍 **dirty**（B4 文档 + 0183 跑次等未提交变更）。按编排 **不得**尝试正式 `baseline-seed` 晋升。本窗只做 **WPT-02 seed 拒脏重确认**；WPT-R0／01／03 **沿用** [2026-12-01-cursor-wpt-r4](2026-12-01-cursor-wpt-r4.md)。

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| WPT-R0 | **沿用 r4 PASS** | demo healthy；ktxRuntime.ready=true；见 r4 |
| WPT-01 | **沿用 r4 PASS** | `inbox/webui-page-trends/20261201-173348-63ed5f9/report.json` |
| WPT-02 | **拒脏 PASS／晋升 BLOCKED** | 见下节 |
| WPT-03 | **沿用 r4 PASS** | `inbox/webui-page-trends/writes-r4-20261201-190544/report.json` |

## WPT-02 seed 拒脏（2026-12-05 重跑）

对工作树脏的只读、写操作两份样本分别执行 `npm run perf:page-trend:seed`：

```bash
npm run perf:page-trend:seed -- --from inbox/webui-page-trends/20261201-173348-63ed5f9
npm run perf:page-trend:seed -- --from inbox/webui-page-trends/writes-r4-20261201-190544
```

| 样本 | 退出码 | 标准输出摘要 |
|---|---:|---|
| 只读 r3 报告 | 1 | `拒绝晋升：工作树脏的跑次不得晋升` |
| 写操作 r4 报告 | 1 | `拒绝晋升：工作树脏的跑次不得晋升` |

**判定**：seed 门禁按 SC-08 **正确拒绝** dirty 跑次 → WPT-02 半边 **PASS**。**正式** `docs/qa/perf-baselines/page-trends/` 晋升仍 **BLOCKED**（须干净工作树 + 可晋升样本）。本跑次 **未**重跑 20 轮 `perf:page-trend`（时间盒；r4 已覆盖 R0／01／03）。

## 不可主张

- 不得主张 `UAT-SUITE-WEBUI-PAGE-TREND` **PASS**
- 不得把 dirty 跑次写入 `docs/qa/perf-baselines`
- ≠ Spec S5；≠ 功能合同收口；≠ 可上线