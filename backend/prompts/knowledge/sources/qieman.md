# 且慢投资账单导入

> 前置：先读 `GET /api/v1/knowledge/sources`、`GET /api/v1/knowledge/sources/investment-common` 与 `GET /api/v1/knowledge/investment`（转换/份额调整/分红按需再补读对应子模块）。

## 数据获取（AI 抓取官网 GraphQL API）

且慢官网早期无月度对账单 PDF，需从官网 GraphQL 接口抓取全量快照：

1. 遵循总纲安全守则，有头打开 `https://qieman.com/user/signup`，由用户登录（短信验证码或密码）。
2. **接口与最小请求头**：
   - `POST https://qieman.com/alfa/v1/graphql`
   - 最小头：`Accept: application/json`、`content-type: application/json`、`x-broker: 0008`、`authorization: <登录 token>`（不依赖 Cookie 也能通，`x-sign`/`x-request-id` 实测可省略）。
3. **获取 token 陷阱**：优先在页内劫持 `window.fetch` 并点击「交易记录/分红记录」tab 捕获 `authorization` 请求头；**若页面未触发 GraphQL 请求，兜底检查 `document.cookie` 中的 `access_token`（非 httpOnly）**。切勿打印或落盘 token。
4. **三个核心查询**（`filter = {beginDate, endDate}` 带 `+08:00` 时区，`page: {size, cursor}` 看 `pageInfo.hasMore/cursor`）：
   - `getProductOrders`：产品/组合订单列表
   - `getDividendOrders`：分红记录列表
   - `getOrderDetail`：单笔详情（`PO`/`DO`/组合子单通用；组合明细在 `detail.subOrdersGroup[].subOrders[]`，须再逐个查子单详情）
5. **GraphQL 语法坑**：
   - `FundOrder` 独有字段（`nav`、`tradingFee`、`convertAmount`、`undistributeMonetaryIncome`、`relatedOrder`、`tradingTarget`）**必须放在 `... on FundOrder { ... }` 片段内**，放顶层会被误导性报「服务器开小差了」。
   - 从浏览器复制查询字符串时警惕首尾残留引号导致 HTTP 400（易误判为 token 失效）。
6. **断点落盘**：SPA 刷新会丢失内存变量；每批 ≤100 笔以 base64 输出并本地解码落盘，按 `orderId` 去重续抓。

## 核心字段与类型映射

- **权威数值位置**：份额、净值、手续费、确认日与金额取 `confirmInfoList` + `applicationInfoList`（`successShare`、`nav`、`fee`、`successAmount`、`confirmDate`/`transactionCfmDate`）。**资金渠道只读订单级 `capitalInfoList`**，禁用子单 `bankcard`。
- **订单前缀**：`PO…` 产品/组合订单；`DO…` 分红单；纯数字 = 直购基金单。
- **状态过滤**：仅 `statusCode == SUCCESS` 落行（`FAIL`/`CANCEL` 跳过）。
- **子单/直购 `typeCode`**：
  - `A22` → 基金申购（`buy`）；`A24` → 基金赎回（`sell`）；
  - `A36` / `A363` → 基金转换（`convert`，转入端见 `tradingTarget`）；
  - `A29` → 修改分红方式（非交易行为，丢弃）；
  - `144` → 年度份额结转（有份额无金额/净值）→ 落 `split`（带符号份额增量、金额 0）。
- **订单级类型**：跟投/调仓/定投/组合申赎/补仓/投顾服务费/分红（现金分红 vs 红利再投）。

## 常见陷阱

- **货基钱包别名**：展示名不一定含「货币」二字（如「盈米宝」「宜投宝」「货币三佳」等），转换时漏判货基会在转出自洽校验处失败（货基 `nav` 恒为 1，转换转出额可能含当日收益）。
- **池内结算边界**：盈米宝/现金宝账户流水走独立 REST 接口 `/pmdj/v2/super-wallet/history/uma-list`，默认不导出为交易标的；跨银行卡充值/赎回腿若平台侧无对应行，由借记卡流水源补落 `transfer`。
