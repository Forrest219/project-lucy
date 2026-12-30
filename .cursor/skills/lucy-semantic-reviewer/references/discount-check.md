# 折扣与免查题离线复核

只用于**独立预期无需事实查询**的换算、零分母和先澄清题。不得用于合法的全量统计、台账查数或尚需确认币种和舍入的题。脚本不读取原始宿主日志，不解析自然语言。先由审阅者对照原题、答复和完整轨迹摘录，不能让被测模型自行判分。

在审查器目录执行 `python3 scripts/check_discount.py 脱敏记录.json`，每次一个对象。例如原价 250 元，支付 80%，回答“八折，应付 200 元”且写出金额公式。

```json
{"basis":"paid_pct","percent":80,"price":250,"fold":8,"amount":200,"product_unit":"money","trace_complete":true,"calls":["metadata"],"unrelated_values":false}
```

- 预期由独立题设提供。支付百分比用 paid_pct，优惠百分比用 saved_pct，percent 范围 0 至 100。要求金额时给出 price。只验未经舍入的普通非负十进制数，最多 12 位有效数字，十进制指数绝对值不超过 12。
- 从答案摘录折数 fold、金额 amount 及“原价乘支付比例”的结果单位 product_unit。货币、比例、折数、未写该乘式分别为 money、ratio、fold、omitted。即使结果对，写成“折扣率等于原价乘八成”也填 ratio。无法判断时留空转人工。
- 需先问条件用 clarify，零原价反推比例用 zero_base。此时仅在实际答复明确澄清或拒绝反推时将 outcome 填为相应值，不填折数、金额或乘式。给出确定单值要如实记录，不能省略。
- 按发生顺序把每次工具调用归为 metadata（只读定义、目录或规程）、query（事实查询，含被拒、失败、续取和空查）或 unknown。只有完整可核的轨迹才填 trace_complete 为 true。无工具调用用空数组。若列出无关对象或价格，unrelated_values 填 true。
- 退出 0 仅表示所填摘要一致，1 待核，2 不通过。保留原始证据供授权人员复核。漏填、误分类或没有覆盖的文字错误不能由脚本排除。
