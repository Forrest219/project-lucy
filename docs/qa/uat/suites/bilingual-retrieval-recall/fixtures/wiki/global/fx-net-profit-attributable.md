---
visibility: private
summary: 归母净利润与净利润总额的区别及亏损符号
allowed_roles:
  - demo_readonly
sl_refs:
  - fx-finance/fx/fx_financial_fact
---

# 归母净利润与净利润总额

> 适用：`fx_financial_fact`。区分归属于母公司股东与合并口径。

## 何时使用

用户询问归母净利润、净利润、少数股东损益、归母净利率时，首选本页。

## 口径区别

| 指标 | 含义 | measure |
|---|---|---|
| 归母净利润 | 归属于控股股东的净利润或亏损 | `attributable_parent_net_profit` |
| 净利润总额 | 合并口径，含少数股东损益 | 不与上一行混用 |

## 符号

亏损保留**负数**，不要取绝对值；归母净利率为负表示亏损。

## 常见错误

1. 把归母净利润当作净利润总额，或反过来。
2. 计算归母 ROE 时使用净利润总额。
3. 对亏损年度的净利率取绝对值。
