# REQ-0393 A1 D2 焦点交接与可访问复制四臂前台 Chrome 实测

2027-01-01 · 桌面 Chrome 159.0.8154.113 · 1440×900 · 真实本机回环 HTTP（沿用 `webui/server/web-security.ts` CSP 与安全响应头）· 原始记录见 [d2-focus-compare.json](d2-focus-compare.json)。

## 对照设计

固定使用同一份 `v2-kimi-1` 静态样本与空权限 `sandbox=""` `srcdoc` `iframe`，关闭 Playwright 焦点模拟（`Emulation.setFocusEmulationEnabled=false`），逐一比较四组配置在以下场景的行为：
1. 点击报告正文后切离至另一页面（350ms）→ 模拟撤权 → 切回；
2. 点击报告正文后切离（300ms）→ 保持有效授权 → 切回（验证合法恢复）；
3. 点击报告正文后快速切离（40ms，小于 100ms 轮询间隔）→ 模拟撤权 → 切回；
4. 键盘 `Tab` 序列导航与切离返回；
5. 复制与滚动可用性（iframe 选字长度、外层「复制核准汇总」按钮输出长度、外层滚轮滚动位移）。

## 实测结论

| 对照臂 | 40ms 快切撤权返回 | 正常切离撤权返回 | 合法切回恢复 | 键盘焦点 | 复制与滚动 |
|---|---|---|---|---|---|
| `baseline-iframe`（对照） | **FAIL**（旧内容仍可见，`active=IFRAME` 丢外层 blur） | 隐藏重验拒绝 | 可恢复 | 未锁死但易进入 iframe | iframe 选字 4 字符 |
| `selectable-sentinel`（允许选字 + 100ms `hasFocus` 哨兵） | 本轮捕获拒绝（但存在 `<100ms` 轮询窗口与后台节流理论风险） | 隐藏重验拒绝 | 可恢复 | 同上 | iframe 选字 4 字符 |
| `pointer-only`（仅 `pointer-events:none`） | 同步 0ms blur → 隐藏重验拒绝 | 隐藏重验拒绝 | 可恢复 | 仍可被可聚焦元素侵入且无外层复制替代 | 无复制、无外层滚动 |
| `locked-iframe-with-outer-copy`（`pointer-events:none` + `tabIndex:-1` + `aria-hidden="true"` + 外层可滚动容器 + 外层「复制核准汇总」 + `sr-only` 结构化摘要） | **PASS**（同步 0ms blur → 首帧隐藏 → 重验拒绝） | **PASS**（隐藏重验拒绝） | **PASS**（首帧隐藏 → 重验通过 → 揭示） | **PASS**（Tab 在外层按钮与外层滚动容器间有序循环，不落入 iframe） | **PASS**（外层一键复制 268 字符核准汇总；长内容滚轮外层 `scrollTop=300`） |

## 选型裁定（D2 闭合）

正式采纳 `locked-iframe-with-outer-copy` 并在外层叠加 `visibilitychange` + `pagehide` + 低频 `document.hasFocus()` 兜底监测：
- 保留空权限 `sandbox=""` `srcdoc` `iframe` 的独立不透明来源隔离；
- 消除跨文档焦点黑洞，任何鼠标点击或 40ms 极速切窗均由外层同步触发 `window.blur` 并立刻隐藏卸载；
- 通过外层可信壳提供的「复制核准汇总」按钮（单键复制服务端核准指标、期界与来源声明）及 `sr-only` 结构化摘要，满足销售晨会复制数字与键盘/屏幕阅读器无障碍访问需求；
- 外层容器承担滚动，iframe 按预测量高度展开，避免内层滚动条失效或内容截断。
