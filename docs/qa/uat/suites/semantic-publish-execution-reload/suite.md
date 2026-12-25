# UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION 语义正式发布后问数面装载

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION |
| 文档类型 | Test Report |
| 版本 | v0.6 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| Suite ID | `UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION` |
| 总账 | REQ-0148 |
| 关联 | [Spec](../../../../specs/lucy-20261201-semantic-publish-execution-reload-spec.md) · [Plan](../../../../plans/lucy-20261201-semantic-publish-execution-reload-plan.md) · [用例](cases.md) · [夹具](fixtures.md) |
| 环境 | 本机 Docker **`target-3m`**。开跑前 `npm run uat:scale-baseline:check:target-3m` 退出码 0。容器 CPU ≤ 2 核、内存 ≤ 4Gi。伴随 `stability-sentinel.mjs --mode=gate`。lean 与未达 `target-3m` 的 scale 不能主张通过 |
| 测试台 | [INDEX](../../INDEX.md)。[2026-12-02-cursor-spx-waveb](runs/2026-12-02-cursor-spx-waveb.md) |
| 结果 | **BLOCKED**（SPX-04 缺可核验的前台与分列计时证据，见 [INDEX](../../INDEX.md)） |
| 历史结果 | [Wave B](runs/2026-12-02-cursor-spx-waveb.md) 原判定 **PASS**（R0／01–07），保留原跑次与功能收口登记。 |

SPX-04 记录了「索引已生效」「问数面待确认」两个状态，但跑次引用的 `spx-04-waveb-browser.json` 未随报告归档。需找回可核验的原始前台记录和浏览器、接口分列耗时，或按上述 `target-3m` 条件以真实前台 Chrome 1920×1080 补跑并归档。

## 判定

- 身份是大容量池里已有的三个正式角色、三枚不同 Token：宽角色能读被改源，窄角色不能读该源，对照角色能读另一个未改源。一枚 Token 轮换角色，整次失败。
- `semanticExecutionStatus=confirmed` 的证据是内部读回的度量定义，且定义写在独立源文件里。只比名字不算。治理面 GET 先看到新 YAML，不算问数面已装载。描述已更新，也不能把只写在 Schema Manifest 里的度量确认成已装载。
- 重载窗内至少命中一次对得上 `reloadRequestId` 的 `EXECUTION_RUNTIME_RELOADING`。停止前已受理的旧请求不能代替这次 503。release 记录的窗之外出现 503，随后重试成功，整次失败。
- 失败期间，改过的源返回 `SEMANTIC_EXECUTION_STALE`，不返回旧数。
- 发布工作台和发布记录必须用前台浏览器看两枚状态。只验 HTTP 不能主张页面通过。
- 本套件不改写任何历史跑次，也不把 ksc 那一次现场发布记成已修复。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| SPX-R0 | SC-06 | `target-3m` 检查退出码 0，2C／4Gi，三个角色三枚 Token 的身份核对。未达则整套 `BLOCKED`，不得改跑 lean |
| SPX-01 | SC-01 | 新度量只写入独立源文件并正式发布。确认前内部读回的定义一致。再只改过滤，SQL 带上新过滤后才可确认。宽角色可问；窄角色的 `lucy_query` 仍被拒；对照角色对未改源得到事实行 |
| SPX-02 | SC-02 | 窗内至少一次 503 的 `requestId` 对上这条 release。在途旧请求不能代替它。窗后未改源恢复。记下窗长和窗后第一次成功的耗时 |
| SPX-03 | SC-03 | 无定义且无描述变化的校验、上传、刷新、重建都不重启。冷启动没有结果文件时，操作后仍没有。有定义变化的「同步索引并生效」和恢复走到索引确认时，进入同一套装载 |
| SPX-04 | SC-04 | 两枚状态都是与 `/admin/agents` 相同的 `StatusPill`，文案是「索引已生效」。中栏和收尾句不出现单独的「已生效」。这一步通过后 Q5 才改为通过 |
| SPX-05 | SC-05 | 失败期间改过的源得到 `SEMANTIC_EXECUTION_STALE`，未改源仍有事实行。可装载的 release 在护栏内重试到已装载。非失败是 409，冷却内是 429，在途是 `already_running`。全局重载仍 403 |
| SPX-06 | SC-06 | 跑次写明档位。低于 `target-3m`、单 Token、窗外 503 后重试成功，都记失败 |
| SPX-07 | SC-07 | 内部读回看到新描述且没有新度量名，问数面是未装载。宽角色对外读取得到 `SEMANTIC_EXECUTION_STALE`。写入独立源文件并再次发布到已装载后，该源拦截解除 |

## 跑次

- [2026-12-01-cursor-spx-r0-07.md](runs/2026-12-01-cursor-spx-r0-07.md) — **FAIL**
- [2026-12-01-cursor-spx-r1-after-fix.md](runs/2026-12-01-cursor-spx-r1-after-fix.md) — **FAIL**（读回修复后复跑）
- [2026-12-01-cursor-spx-r2-after-bakein.md](runs/2026-12-01-cursor-spx-r2-after-bakein.md) — **FAIL**（WPT-03 结束后 bake-in；SPX-02 窗内 503 对齐 PASS）
- [2026-12-01-cursor-spx-r3-spx07-bakein.md](runs/2026-12-01-cursor-spx-r3-spx07-bakein.md) — **FAIL**（SPX-07 settle/defs bake-in；07 PASS；04／05／06 仍挡）
