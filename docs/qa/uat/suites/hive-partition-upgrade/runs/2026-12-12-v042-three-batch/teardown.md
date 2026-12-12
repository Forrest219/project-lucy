# Compose 会话清理

2026-12-12 10:12 北京时间完成。原始命令及退出码见[evidence/teardown.json](evidence/teardown.json)。

- 本次候选项目 `lucy-v042-three-batch` 执行显式 compose 文件、项目名及 `down --remove-orphans`，退出 0。
- 本轮启动的数据项目 `lucy-orc-uat` 通过坚果云维护入口 `02-site.sh down` 清理，退出 0；未使用 `-v`。
- 两项目残留容器为 0，核对的 11 个 named volume 均保留，含原数据卷和测试状态卷。
- 宿主 `vm.max_map_count` 原值 262144 已恢复，临时状态文件已移除；验证使用 Compose `run --rm`。
- 用户 demo 保留，`127.0.0.1:55176/api/health` 返回 200；未停止其他项目。

失败的初次克隆状态卷与成功的 r2 测试卷均未删除，便于后续只读复核。此清理不撤回本轮授权补齐的专用 ORC 夹具，数据仍在 named volume 中。
