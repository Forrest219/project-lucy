# REQ-0123 浏览器验证证据（Tokens 页交互合同）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0123 浏览器验证证据（/admin/tokens 交互合同元素） |
| 文档类型 | Other（测试证据记录） |
| 版本 | v1.0 |
| 撰写日期 | 2026-11-29 |
| 撰写人 | Cursor Agent（DS123 席／tester） |
| 委托人 | xingchen |
| 基于材料 | 正式浏览器 UAT 跑次 docs/qa/uat/suites/design-system-enforcement/runs/2026-11-29-cursor-ds123-formal.md；Batch A/B/C/D 浏览器抽检 |
| 适用范围 | Spec「交互合同／元素清单」的浏览器验证证据槽；收口见 docs/reviews/2026-11-29-req0123-s5-closure-record.md |
| 输出位置 | docs/reviews/2026-11-29-req0123-browser-evidence.md |

路由：/admin/tokens
视口：1920×1080（真实前台浏览器，约 1920×1080）

- E1：通过（Tokens 列表就绪 1550 行；主操作工具条经原语 Button 呈现，ConfirmDialog 打开即时）
- E2：失败（未验——lean 档位有数据页，未构造加载中空态窗口）
- E3：失败（未验——未构造清单读取失败态）
- E4：通过（ConfirmDialog 打开／取消即时，z=60；危险操作确认走原语对话框）
- E5：失败（未验——未做浏览器级 primary 排他点击验证；静态门禁 lint:design-system R 规则已覆盖主按钮形态）
- E6：失败（未验——未做确认框后果文案逐字核对；确认框文案已在 Batch A 实现中落地）

「未验」表示该元素未在浏览器跑次中单独断言，不表示产品缺陷判定；静态门禁与实现证据见跑次与抽检记录。
