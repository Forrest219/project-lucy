# Token 凭据反馈

## UX-ADMIN-TOKENS-001 · 跨 Agent 同名凭据的吊销确认无法区分目标

Status: Verified
Route: `/admin/tokens`
Reported: 2026-12-27 · REQ-0322 阶段 0 · `282c0aefb`

### Feedback

在浏览器端构造两行同名 desk-07，所属 Agent 和设备不同。列表可区分，逐行打开的确认框文案完全相同，均未显示所属 Agent。仅按 Esc 退出，没有提交吊销。

### Expected

确认时能核对授权范围内的 Agent、凭据标签与影响，不回显凭据值。关闭后回到原触发处。

### Browser Check

分别从两行用键盘打开确认，核对主体、标签、设备提示与不可逆后果。取消或 Esc 后验证原行焦点、未发删除请求。另用受限身份检查不可见信息。

### Evidence

[两条记录](../assets/admin-tokens/UX-ADMIN-TOKENS-001-list.png) · [第一行确认](../assets/admin-tokens/UX-ADMIN-TOKENS-001-a.png) · [第二行确认](../assets/admin-tokens/UX-ADMIN-TOKENS-001-b.png) · [复现范围及计时](../../reviews/evidence/2026-12-27-v045-ui-interaction-audit/phase0-readouts.json)

**2026-12-27 复测**　已修复并通过[前台浏览器复核](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)。
