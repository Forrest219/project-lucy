# REQ-0327 外部漏跑巡检

`watchdog.py` 在独立观察端读取已同步的本地只读镜像，不能启用定时、访问网络、改变现服或补发任务。当前仅验证离线输入与告警记录，未配置传输、现场心跳生产者、值守通知及人工签收。启用前须另行授权，验明镜像来源、时钟、链路、值守处置与独立恢复能力。

## 输入与执行

使用本地真实绝对路径，拒绝符号链接。时间按 Asia/Shanghai 的 UTC+8 计算。调度授权日历由外部观察端独立保管，例如 `{"enabled":{"2026-12-27":"v0.5"}}`。仅列明确获准运行的日期和控制器合同版本，保留历史日期。此日历不签发执行授权。

- 镜像 `heartbeats/YYYY-MM-DD.json` 是按巡检当日单独同步的心跳，含 day 字符串和 Unix 毫秒 atMs。缺失、无效、未来或超过五分钟视为 OFFLINE，表示外部观察端无法确认在线，不能证明具体断网根因。
- 镜像 `runs/YYYY-MM-DD/<runId>/` 来自受审日报。核对 intent.jsonl、checks.jsonl、summary.json、report.md 的 SHA256SUMS，校验第 5 版 schema、意图、定时触发、开始时间、结果和检查计数。摘要可检测不完整同步，来源真实性由上游镜像渠道保证。
- 本地回执目录应独立于镜像，仅当前用户可用，权限 0700。缺失时只创建该目录，不创建上级目录。回执库 receipts.sqlite 逐次追加，不记录原始内容。按日查 receipts 表的 id、day 和 payload 即可复核，firstAlertId 关联第一次告警，previousId 关联上一观察。记录仅证明本地观察，不能代替值守人的确认。

```sh
python3 -I -B /opt/lucy-daily/watchdog.py \
  --mirror /srv/lucy-mirror --state /var/lib/lucy-watch \
  --schedule /etc/lucy-watch/calendar.json --day 2026-12-27
```

未启用日返回 DISABLED，当日 03:35 前返回 WAITING，两者不接触镜像或回执库。到点后按指定日期对账。心跳正常且无定时报告记 MISSING，未定稿或摘要不一致记 UNFINALIZED，重复定时记 DUPLICATE。未能确认在线时，不能根据空镜像断言任务缺报。手动运行不能顶替定时。补报即使完整也保留首告及缺口。已定稿的同轮内容变化、跨日复用 runId、迟到、异版和非绿结果均可告警。退出码 2 表示 ALERT 或 LATE，1 表示本地配置或落盘失败，0 表示未到期、未启用或本次完整收到。

七日窗口固定取截至指定日的七个连续自然日。区分启用、巡检、收到定时报告、无告警 GREEN 各自的天数，单日多次巡检不增加分母。七天同合同版本且逐日无缺口、无首败才有 consecutiveGreen。另列 CHANGE 与 SAME / REVERIFY 数量。窗口结果不签发整套 UAT，实际升级、同版与其他专项按 [验收套件](../../../docs/qa/uat/suites/req0327-tencent-daily-qa/suite.md) 逐项核对。

## 禁用模板

`templates/lucy-daily.timer.in` 与 `templates/lucy-daily.service.in` 仅供评审。模板没有安装声明，未创建启用标记，没有启用或安装逻辑。两者均要求独立的 timer.enabled 文件，控制器另行核验逐次许可、现场冻结与宿主锁。调度使用每日 02:00 上海时间，关闭自动补跑、自动重试及服务启停超时。恢复由独立获准的值守单元接续，不能靠超时终止恢复再启动下一轮。

离线自测使用 `python3 -B scripts/qa/daily/test_watchdog.py -v`，仅生成本地临时镜像和临时回执，并静态检查模板。
