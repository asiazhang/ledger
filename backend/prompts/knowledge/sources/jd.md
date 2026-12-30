# 京东账单与订单快照导入

> 前置：先读 `GET /api/v1/knowledge`、`GET /api/v1/knowledge/sources` 与 `GET /api/v1/knowledge/orders`（涉及组合支付 `funding`、来源订单号 `source_order_no` 与购买项 `purchases`）。

## 数据获取（双通道）

| 通道 | 覆盖与粒度 | 获取方式 |
| --- | --- | --- |
| APP 交易流水回单（CSV） | 支付笔级，含 `收/付款方式`（真值源） | 京东 App「个人信息下载 / 交易流水证明」；**已知缺陷**：部分旧年（如 2017/2018）回单可能仅有元信息头、数据行为空，不必反复重导 |
| PC 订单中心快照（JSON） | 订单级，含逐件商品与拆单父子关系 | 补齐空回单年份，并为回单提供 `purchases` 与父子订单映射 |

### AI 抓取 PC 订单中心快照（无官方 JSON 导出）

1. 遵循总纲安全守则，有头打开 `https://order.jd.com/center/list.action`，由用户扫码登录（登录态很短命，尽量一次抓完）。
2. 在**已登录页面上下文**调用（鉴权仅认 Cookie，通常无需签名头）：
   - `POST https://api.m.jd.com/api?appid=order-jd-com&client=pc&clientVersion=1.0.0&loginType=3&t=<epoch-ms>&functionId=pcorder_center_list&source=pc_order_center`
   - 请求头 `Content-Type: application/x-www-form-urlencoded`
   - 请求体必须是表单字段 **`body=<urlencoded JSON>`**，例如 `body=%7B%22page%22%3A1%2C%22s%22%3A4096%2C%22d%22%3A2025%7D`（`d`=年份，`s=4096`=全部状态，每页固定 20 条）。
3. **关键陷阱**：直发裸 JSON（不包 `body=`）会被服务端忽略 `d` 年份参数，静默回落「近 3 个月」只返回十几单！翻页前先验证首年 `totalNum` 与 `dateSubmit` 落在目标年份。
4. 终止条件：`orderList` 为空或累计条数 ≥ `totalNum`；页间隔 ≥600ms；无订单年份 `data` 为 `null`；增量刷新只需重抓近期有变动的年份并按年合并。
5. 大 JSON 直接落盘，勿依赖 stdout 预览；检查 `count == totalNum`、订单号无重复。

## 关键字段与口径

- **订单快照 vs 回单**：快照 `itemPayInfo.totalPrice` 是订单应付，与回单支付笔金额在预售拆付、部分退款、合单时不等；逐笔资金以回单为准，快照只做单量/总额级核对与商品明细补全。
- **按订单组落账**：以 `交易订单号` 同月归组。组内出资腿 ≥2 且对应多个不同账本账户时，合并落**一条** `expense`（填 `funding[]`、`source_order_no`、`purchases[]`，组代表键取行号最小出资腿）；单账户组可逐腿落。
- **`purchases` 单价规则**：仅当子单恰含 1 种商品时可由 `shouldPay / 数量` 推导单价；多件合并子单的 `unit_price_cents` 留空。订单级分类取金额占比最大商品的分类。
- **退款渠道锁定**：子单退款可经快照父子关系或备注/商家单号内嵌原单号回溯；若原单为分解行且退款渠道与原腿不同，须显式传单条 `funding` 锁真实渠道（防止服务端按比例自动拆解）。
- **`不计收支` 四分法**：
  1. 白条还款 → `来源 → 京东白条` 的 `transfer`；
  2. 小金库转入 → `来源 → 绑定银行/钱包` 的 `transfer`；
  3. 退款 → `refund` 关联原单；
  4. 其余组合支付第二腿 / 白条消费腿 → 仍为 `expense`。
- **白条分期防双记**：回单已包含账单级「白条主动还款」与消费腿；**切勿再把每期分期额重复记为支出**。App 提示的白条费用说明仅指分期利息/手续费。
- **云闪付与净零**：云闪付笔需结合银行卡流水二次确认真实出资账户；同订单等额扣退净零对跳过；`≤￥1` 收益零头按策略与用户确认后跳过。
- **跨源防重**：快捷支付与银行流水只记一条腿；若订单走微信支付且存在对应记录，核对两侧避免重复入账。
