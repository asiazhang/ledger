# 雪球基金（蛋卷）账单导入

> 前置：先读 `GET /api/v1/knowledge/sources`、`GET /api/v1/knowledge/sources/investment-common` 与 `GET /api/v1/knowledge/investment`。

## 数据获取（AI 抓取 `/djapi/*`）

雪球基金官网无对账单下载，需从 `/djapi/*` 接口抓取快照：

1. 遵循总纲安全守则，有头打开 `https://danjuanfunds.com/trade-record?biz_type=fund`，由用户登录（手机号验证码或密码）。
2. **认证陷阱（极易踩错）**：
   - 必须携带 Cookie 中的 **`accesstoken`**；雪球主站常见的 `xq_a_token` 单独或组合都会返回 `result_code: 300001`（请重新登录）。
   - 裸 `curl` 无浏览器 UA 会被 WAF 拦截（HTTP 403）；Cookie 仅在进程内存或页内使用，严禁打印/落盘。
3. **核心端点清单**：
   - `GET /djapi/fundx/usercenter/invest/account/list?invest_account_id=`：投顾账户列表
   - `GET /djapi/order/p/list?page=N&size=20&type=all`：全量订单列表
   - `GET /djapi/fundx/ic/fe/adapter/trade/order/detail?order_id=`：投顾订单策略级详情
   - `GET /djapi/fundx/ic/fe/adapter/trade/order/convert/order_detail?order_id=`：调仓基金腿（仅名称）
   - `GET /djapi/fundx/trade_fe/fund/order?parent_order_id=`：直销基金完整确认单
   - `GET /djapi/fundx/profit/holding/ic/plan/position/items?ic_plan_code=&fund_num=All[&invest_account_id=]`：当前持仓明细（含份额/净值/持仓成本单价，**仅最新时点**）
   - `GET /djapi/moneyfund/orders?page=N&size=20&type=all`：现金宝（货基钱包）流水

## 分页陷阱（按常规 REST 必错）

- **`total_items` / `total_pages` 不可信**：订单列表里它们与真实分页不符，现金宝里恒为 0；**唯一可靠终止判据是返回空页**。
- **`size` 硬上限 20**：传更大值不会报错，但返回条数不可信（如传 1000 只回 10 条），必须固定 `size=20`。
- **`/djapi/moneyfund/orders` 不认纯 `page`**：只递增 `page` 会永远返回第 1 页；必须同时带上**上一页末条的 `id` 游标**，以空页或「首条 id 未推进」终止。

## 数据粒度差异（决定落账形态）

按订单 `ttype` 区分，粒度截然不同：

- **直销基金 `ttype=ia`**：`trade_fe/fund/order` 提供完整基金级确认单（确认金额/份额/净值/净值日/确认日/手续费，转换含转出与转入两端），可直接按 `investment-common` 逐笔落账。
- **投顾账户 `ttype=ic`**（策略级下单，无公开组合单位净值）：
  - **买入/定投/预约买入**：只有确认金额、日期与手续费，**没有底层基金份额与净值**。注意：预约买入是母单，子单可能部分混在 `/order/p/list` 中——**母单与子单不可同时求和**，否则重复计费。
  - **调仓**：接口常只返回部分订单的基金腿，且仅有基金名称、无代码与净值。
  - **分红**：为基金级，基金代码藏在跳转链接（如 `right.url` 的 `funding/<code>`）中，带确认份额与净值。
  - **推荐口径（须向用户确认）**：因历史基金级分配不可还原，投顾账户建议走**「基金级一次性持仓初始化」**（拉取当前 `position/items` 按投顾账户拆分），而非伪造历史申赎或自建无净值组合标的；现金宝视作过路钱包，其银行充值腿在缺银行记录时按 `transfer` 补足。
  - **当前持仓时点限制**：`position/items` 忽略一切日期参数，永远只返回当前时点且不含已清仓基金。
- **货币基金行情留意**：部分渠道会把货基「万份收益」误当成单位净值（远小于 1.0）；导入持仓后务必复核货基现价是否接近 `1.0000`。
