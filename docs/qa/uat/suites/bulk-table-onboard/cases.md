# BTO cases

| ID | 对应 SC | 步骤摘要 | 通过条件 |
|---|---|---|---|
| BTO-R0 | — | 规模档健康；连接与 Schema 可见；管理员可登录 | 健康检查绿；页面可达 |
| BTO-01 | SC-01 | 勾选 2000 表读结构（前台） | 读完；无「无进展」死循环；有进度 |
| BTO-02 | SC-02 | 勾选 5000 表读结构 | 同 BTO-01 |
| BTO-03 | SC-03 | Manifest 分批写入；观测中间批无全量 catalog reload、末次后表可见 | 中间 `reload.status=deferred`；末次 sources 可见新表 |
| BTO-04 | SC-04 | 启用表一次保存最终全集 | 单次非 dryRun PUT；`written: true` |
| BTO-05 | SC-05 | 保存在途时再发一笔非 dryRun | 429 `CONFIG_WRITE_BUSY`；第二笔无落盘 |
| BTO-06 | SC-06 | 启用表大保存写窗内轮询展示读（如 roles／overview） | 0×`DISPLAY_SNAPSHOT_BUSY` |
| BTO-07 | SC-07 | 同窗已授权 MCP `lucy_catalog` 或等价问数 | 成功 |
| BTO-08 | SC-08 | 读／写中途取消 | 已写子集可查；再次打开可续 |
