# UAT-SUITE-BULK-TABLE-ONBOARD 跑次 2026-12-06-cursor-bto-r1

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0162 大批量选表导入／启用写韧性 UAT 跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Cursor Composer（S-scale Phase 2／REQ-0162） |
| Suite | `UAT-SUITE-BULK-TABLE-ONBOARD` |
| 环境 | Docker demo **规模档**（开跑前 `uat:scale-baseline` **PASS**；MySQL 夹具 **3201**）；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp`；compose 项目 `compose`；镜像 digest **D** `sha256:467d92300beabe4c219964238c2fc8309c83e3814a812a464116ebb8a5c1a48c`（未换镜像／未 rebuild）；账号自本机凭据文件读入（不复述）；真实前台 Chromium／Playwright **1920×1080**；浏览器与接口耗时分列 |
| 结果 | **FAIL**（必做 BTO-01 失败：2000 表读结构超时风暴；BTO-02 **BLOCKED**；BTO-R0／03／04／05／06／07／08 有绿证） |

## 总判

| 判定 | 说明 |
|---|---|
| **FAIL** | SC-01／BTO-01 在规模档真实前台勾选 **2000** 后，`schema-structure` 读列进入持续 timeout（约 30 min 窗口内 **0×ok／165×timeout**），按「产品缺陷停跑报障」中止该臂。BTO-02 因可选表水位 **3201＜5000** 且 XL 臂不可用 → 诚实 **BLOCKED**（未 lean／缩表冒充）。写路径其余合同臂（Manifest 分批 defer、取消续跑、启用表单次 PUT、429 单飞、展示读零 busy、MCP catalog）有前台／同窗证据。≠ 功能合同收口；≠ 可上线；**开发台仍 S4**（本跑次只更新测试台）。 |

## 可选表实测水位

| 来源 | 实测 | 判定 |
|---|---|---|
| `uat_scale_mysql` live-tables | **3201** | ≥2000 → BTO-01 可开；＜5000 |
| `uat_scale_mysql_xl` live-schemas 计数 | 宣称 12000 | live-tables **0**（status=error／channel unavailable）；names-only structure **400 READ_FAILED**（超过一次可读取上限）→ **不可作 BTO-02 可选表** |
| 刷新抽屉可选表（BTO-08／01 开跑时） | **2701／2901** | 满足 BTO-01 勾选水位 |

证据：`water-level.json`。

## 用例结果

| 用例 | 判定 | 证据摘要 |
|---|---|---|
| BTO-R0 | **PASS** | health 200／ktx ready；登录后连接卡 `uat_t3m_scale` 可见；browserMs≈753／healthMs≈4；`bto-r0-connections.png` |
| BTO-01 | **FAIL** | 前台 refresh→勾选 **2000**；随后读列超时风暴，窗口内 **0** 次 `read_columns` ok；`bto01-timeout-storm.json`／`bto01-schema-structure-ops.log`／`bto-01-selected.png`。产品缺陷停跑 |
| BTO-02 | **BLOCKED** | 可选表 max 可用路径 **3201＜5000**；XL 不可用。未缩表冒充 |
| BTO-03 | **PASS** | 勾选 **250** 完整写完；uploads=4；中间 3×`reload.status=deferred`；末次 `success`；browserMs≈299619；`bto03-network.json`／`bto-03-done.png` |
| BTO-04 | **PASS** | 启用表范围前台反选脏稿后 **单次**非 dryRun PUT：`written:true`；saveBrowserMs≈8547；`bto04-puts.json`／`bto-04-*.png` |
| BTO-05 | **PASS** | 写在途第二笔非 dryRun → **429** `CONFIG_WRITE_BUSY`（22ms）；`bto05-second-put.json` |
| BTO-06 | **PASS** | 写窗内轮询 sources／roles／project：**0×**`DISPLAY_SNAPSHOT_BUSY`；`bto06-display.json` |
| BTO-07 | **PASS** | 同实例已授权 MCP `lucy_catalog` 成功（demo_agent；36ms）；`bto07-mcp.json` |
| BTO-08 | **PASS** | 勾选 300；写入 Manifest 进度出现后点取消；文案「已取消写入…可再次打开继续」；uploads 含 defer；再开可读；browserMs≈320920；`bto08-network.json`／`bto-08-after-cancel.png` |

## 分列计时（摘录）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| BTO-R0 连接卡可见 | 前台 | 753 ms | health 4 ms |
| BTO-08 取消臂（含读＋写至取消） | 前台 | 320920 ms | 见 uploads／schema-structure 网络 |
| BTO-03 完整分批写 | 前台 | 299619 ms | 末次 sources 8 ms |
| BTO-04 启用表保存 | 前台 | ready 278 ms／save 8547 ms | PUT 同窗；第二笔 429＝22 ms |
| BTO-07 MCP catalog | MCP | — | 36 ms |

## 阻塞项／产品缺陷

1. **BTO-01／SC-01（FAIL）**：规模档下一次勾选 2000 表读字段时，服务端 `schema_structure_read` 连续 `reason_code=timeout`（~10.5–11s／次），客户端未见有效表进度收敛；属产品／运行时读结构韧性问题，**未改运行码**，移交 fixer。
2. **BTO-02（BLOCKED）**：编排 D8 预期——无可用 ≥5000 可选表臂（XL 发现计数有、可读臂无）。

## 污染与复位建议（本波不强制 `down -v`）

- 跑前 Manifest 备份：`backup/uat_scale_mysql.yaml.pre`（容器三树同源拷贝）。
- 本跑次写入／取消／完整分批写扩大了 `uat_t3m_scale`／`uat_scale_mysql` Manifest；BTO-04 反选保存使可见 Manifest 行启用集变为 0／550，当前连接 `enabledTables` 约 **2650**（自 `t_00551` 起）。
- 建议后续复位（择一，非本跑次强制）：启用表范围对该连接 **全选可见 Manifest 表并保存**；或自 `backup/uat_scale_mysql.yaml.pre` 恢复 Manifest 三树后再校对 enabled_tables；严重时再评估 named-volume 复位（需编排授权）。

## 产物

- Drivers：`driver.mjs`／`driver-part2.mjs`／`driver-part3c.mjs`（及失败中途 part3／3b 日志）
- `observations*.jsonl`／`summary.json`／`env-meta.txt`／`image-digest.txt`／`health-pre.json`／`water-level.json`
- Network／ops：`bto01-timeout-storm.json`／`bto01-schema-structure-ops.log`／`bto03-network.json`／`bto08-network.json`／`bto04-puts.json`／`bto05-second-put.json`／`bto06-display.json`／`bto07-mcp.json`
- 截图：`bto-r0-connections.png`／`bto-01-selected.png`／`bto-08-after-cancel.png`／`bto-03-done.png`／`bto-04-before-save.png`／`bto-04-after-save.png`

## 备注

- 未改产品运行代码；未 buildx／demo:upgrade／换 digest；未并行 0143／0170／0191；未 git commit；开发台 **不升 S5**。
- Phase 3a（0143iso 独占）与本写窗无强制依赖；本套件总判 FAIL，**不得**据此主张 REQ-0162 功能合同收口。
