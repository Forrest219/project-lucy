# REQ-0246 跑次目录

每次执行写一个 `<RUN_ID>/report.md`，模板见
[`../run-record-template.md`](../run-record-template.md)。

- `RUN_ID` 建议：`<YYYY-MM-DD>-<operator>-req0246`。
- 本目录的 `README.md` 不是跑次报告；不得作为 PASS 依据。
- 跑次必须写明镜像 ID、`gitSha`、`gitDirty`、KTX 版本、Compose 项目、
  端口、是否复用卷、受控载荷使用情况。
- 自动子集报告只覆盖确定性探针；`NOT RUN` 用例须按
  [`../cases.md`](../cases.md) 手工执行后另写跑次。
