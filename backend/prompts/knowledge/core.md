# Ledger 记账知识（基座）

## 刻度、币种与日期

- 金额字段（`_cents`）：**分**（元 × 100 取整，如 45.50 → 4550）。
- **价格刻度例外**：成交单价与标的现价为**万分之一元**（元 × 10000，如 1.2345 → 12345）；行金额与手续费仍为分。
- `currency_code`：人民币 `CNY`、港币 `HKD`；完整清单查 `GET /api/v1/currencies`，账本本位币只读查 `GET /api/v1/currencies/base`。
- 外币刷卡：按**入账账户币种**记卡组织折算后金额（后端不做汇率折算）；换汇拆为两笔各自同币种记录或余额调整。
- 日期：`YYYY-MM-DD`。

## 每行拆解（确定性）

| 条件 | 处理 |
| --- | --- |
| 流入 > 0、流出 = 0 | `income`，金额取流入 |
| 流出 > 0、流入 = 0 | `expense`，金额取流出 |
| 流入 > 0 且流出 > 0 | `transfer`，金额任取一列 |
| 两列均为 0 | 跳过该行 |
| 资金账户含 ` → ` | `transfer`：左侧 `account_id`，右侧 `to_account_id` |
| 资金账户 = `无`（或转账任一侧为无） | 映射黑洞账户 `无(CNY)` / `无(HKD)`（`is_hidden=true`） |

- 黑洞信号**只看资金账户列**（`收支大类=无` 按正常分类处理）。
- `备注` → `note`；`标签` 可省略或并入 `note`。
- 通用行落 `income` / `expense` / `transfer`；**涉及专项类型时，先查下方模块索引，拉取对应知识与契约后再落账。**

## 商户

- 同一商户复用同一名称：先查 `GET /api/v1/merchants`，按名提交 `merchant_name`（后端精确匹配复用，未命中即建）。
- 退款自动继承原支出商户（提交的商户会被忽略）。

## 账户归档（只读）

- `is_archived=true` 仅表示用户已归档收纳（余额、净资产、落账与对账口径均不变）。
- 该标记对 AI **只读**，保持原值忽略即可。

## 幂等与去重

- 账户、分类按自然键幂等创建，重复创建返回已有 `id`。
- **每行必带稳定 `idempotency_key`**（如 `{源文件名}:{行号}`；一行拆多笔用 `{源文件名}:{行号}:{序号}`），并固定拆行口径（否则键与哈希同时漂移）：
  - 同键重跑 → 跳过（`duplicate: true`，视为成功）；
  - 同键异内容 → 跳过并返回已有 `id`；改内容走 `PUT /api/v1/transactions/{id}`；
  - 异键同内容 → 视为不同交易，均保留。
- 无键行回退 `sha256(date|kind|amount_cents|currency_code|account_id|to_account_id)`（排除 `note` / 分类；分解出资账户参与哈希；命中返回 `duplicate: true` 且 `id: null`）。

## 对账与分页（完成条件）

- **全量拉取**：`GET /api/v1/transactions` 返回 `{items, total}`，缺省只返首页（上限 100）。核对时传 `page_size=100`，从 `page=1` 逐页拉取至 **累计条数 = `total`**；`len(items)` 仅代表本页，累计达到 `total` 后才可判定「已读全 / 不存在」。
- **子集过滤**：优先用服务端过滤（`kinds`、`involving_account_id`、`category_id`、`merchant_id`、`uncategorized_only=true`）；`limit` 与分页互斥。
- **余额一致**：调 `GET /api/v1/accounts/balances`（**含黑洞账户**），逐户核对期末余额等于源数据；疑有缓存漂移调 `/balances/audit`。
- **预演写入**：大批量导入前可对 `POST /api/v1/transactions/batch` 传 `dry_run: true`（事务内走真实校验并强制回滚，零副作用）。

## 纠错

- 写错单笔 → 就地 `PUT /api/v1/transactions/{id}` 全字段替换（保留原 `idempotency_key`）；**禁做「删后重导」**。
- 误录行或误建账户/分类/商户 → 软删：`DELETE /api/v1/transactions/{id}`（返回 `200 {deleted_id, cascaded_sell_ids}`）、`/accounts/{id}`、`/categories/{id}`、`/merchants/{id}`（软删释放去重位）。
- 商户改名 → `PUT /api/v1/merchants/{id}`，即时生效并自动作用于历史交易。
- 余额调账 → `POST /api/v1/accounts/{id}/balance-adjustments`（自动与黑洞账户补差额转账）。

## 第三方账单来源

- 导入支付宝（含淘宝）、微信、京东、拼多多、银行流水/账单或投资平台账单，或需由 AI 协助导出/抓取账单时，先读 `GET /api/v1/knowledge/sources` 获取跨源总纲、导出安全守则与来源目录。

端点与字段契约见 `GET /api/v1/contract`。
