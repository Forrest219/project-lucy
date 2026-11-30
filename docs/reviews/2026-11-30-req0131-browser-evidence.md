# REQ-0131 浏览器验证证据（Role 详情交互合同）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0131 浏览器验证证据（/admin/roles/:roleId 交互合同元素） |
| 文档类型 | Other（测试证据记录） |
| 版本 | v1.0 |
| 撰写日期 | 2026-11-30 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | UAT-PDS-08 跑次 docs/qa/uat/suites/page-dom-scale/runs/2026-11-30-cursor-pds08-pass.md；收口记录 docs/reviews/2026-11-30-req0131-s5-closure-record.md |
| 适用范围 | Spec「交互合同／元素清单」的浏览器验证证据槽；收口见 docs/reviews/2026-11-30-req0131-s5-closure-record.md |
| 输出位置 | docs/reviews/2026-11-30-req0131-browser-evidence.md |

路由：/admin/roles/:roleId
视口：1920×1080（真实前台 Chrome，target-3m＋2C／2Gi）

- E1：通过（大授权 Role 详情主工作区可交互；DOM 542–589、Long Task 0）
- E2：失败（未验——未构造未选表空态窗口）
- E3：失败（未验——未构造模板批量加载中窗口；batch×5 完成态已验）
- E4：失败（未验——未构造模板读取失败态）
- E5：失败（未验——未构造搜索无命中态）
- E6：通过（勾选反馈 max 2ms，10 次翻转样本；行内 flushSync 乐观勾选）
- E7：失败（未验——写窗 503／协调器忙恢复提示归 REQ-0132／0134，外挂）
- E8：失败（未验——未做保存按钮 primary 排他点击验证）
- E9：通过（草稿集合与 UI 一致；draft 2792＝body selectors 2792）

「未验」表示该元素未在浏览器跑次中单独断言，不表示产品缺陷判定；性能与规模证据见 UAT-PDS-08 跑次与收口记录。
