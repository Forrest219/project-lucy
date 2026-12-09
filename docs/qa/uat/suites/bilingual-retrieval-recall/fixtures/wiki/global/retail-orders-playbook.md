---
visibility: private
summary: 零售订单数、销售额、利润率口径与同义词
allowed_roles:
  - demo_readonly
sl_refs:
  - fx-retail/fx/fx_orders
---

# 零售订单口径

> 适用：`fx_orders`。订单、销售额、利润率。

## 同义词与过滤规则

| 用户说法 | 实际处理 |
|---|---|
| 营收、销售额、GMV | 使用 `total_sales` |
| 单量、多少单 | 使用 `order_count` |
| 亏损订单 | 使用分段 `loss_rows`，亏损行不能为了好看而排除 |

## 核心口径

```text
订单数 = COUNT(DISTINCT order_id)
利润率 = SUM(profit) / SUM(sales)
```

## 常见错误

1. 订单数用 `COUNT(*)`。
2. 对逐行利润率取平均。
3. 忘记过滤逻辑删除行 `active_rows`。
