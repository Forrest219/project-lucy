# REQ-0174 分离权限库恢复与接手

## 原镜像首次失败

[首轮脱敏记录](first.json)。2026-12-27，上海时间。镜像标识见 JSON。隔离 SQLite lean 源端先准备合成角色、凭据和退款样本，经正常入口迁入分离权限库。只读复核迁移状态为 completed。五个身份均通过源端复问或工具检查。停机捕获、导出独立基线和目标卷恢复完成。启动目标时被拒，应用入口记录 `stage-access-wal failed`，原因为 `completed_for_different_source`。未进入目标端接手或复问。两个项目均保卷下线，首批源端测试凭据未逐项核销，卷不得作为可服务实例重启。

## 复现与修复

归档以 DELETE 日志模式存放，保持不可写的单文件快照。此前复制到隔离目标后仍为 DELETE。分离权限入口会将不可用的 WAL 库识别为迁移待完成，再次导入时遇到来源冲突。新增断言确认归档为 delete、恢复库为 wal，修正前 26/27，实际为 delete。现只在通过摘要、安全核对和会话吊销后为目标权限库恢复 WAL，失败保留隔离。未绕过原迁移校验。修正后 27/27。

在仓库根以原镜像复跑。源端和目标服务均使用原镜像，离线 restore 容器单独只读挂载修复模块，SHA-256 为 `8b0f123bac1bad4c1f3b4a44612b67cc3e3ef5d26397cb961f9f8691c94b8122`。本次非纯镜像验收。私有材料仅留专属卷，脚本退出保卷下线。

```sh
export IR_WAL=1 IR_TAKEOVER=1 IR_IMAGE=project-lucy:ops-s5-unified
export IR_REVISION=5e129ce0a93486d14e55972d1c9602eacf276430
export IR_IMAGE_ID=sha256:3f7b947adcb767d30c91d6f5a20741da2d02d400eab3a7172c8ed45c909fff9a
node scripts/uat/req0174/partial.mjs
```

## 第二轮与更新的撤权

[第二轮](cutoff.json) 使用提交 373a49abf 的脚本。源端与目标权限库完成迁移，匹配基线时原登录 Cookie 失效，核验前拒用历史凭据，重新装载后原华东、华南身份通过真值及隔离对照。源端随后停用一人、吊销另一枚旧凭据。缺基线且无可信所有者时，旧登录和业务凭据均拒绝，初始化入口未重开。核对所有者后可以登录，但过早签发返回 409。清退前三人成功，第四人 ir_revoke 返回 503 WAL_TOKEN_WRITE_ROLLED_BACK。首两轮均中途退出，项目 down，未完成最终凭据清理。保留的合成数据卷仅限隔离取证。

恢复合并了源端较新的拒绝记录，旧快照的绑定仍需清退。在真实 WAL 写入端口预置同样的撤权后，旧实现移除绑定再插同一主键，事务回滚。仅对 token_hash 的重复拒绝记录保留原行。仍需精确匹配旧绑定和写入版本、首次只能删除一行，保留原撤销时间和原因。同键重放与运行确认均核验。新增用例修正前 unavailable，修正后 split-wal-write-runtime 与 wal-joint-rows 共 34/34。

第三轮在第二轮基础上给目标运行容器增加一个只读文件 wal-joint-rows.ts，SHA-256 为 `4208ba18f07045fd2b8f3c2ce6e19e638e70c77bf015c3d0f2030a8f6e5963f3`。其余启动与验证逻辑仍使用原镜像。
