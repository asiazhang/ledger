# Ledger 记账知识（基座）

- 金额字段（`_cents`）一律以**分**存储：元 × 100 取整（45.50 → 4550）。
- **价格刻度例外**：成交单价与标的现价以**万分之一元**存储（元 × 10000，如 1.2345 → 12345）；行金额与手续费仍为分。
- 币种名 → `currency_code`：人民币 `CNY`、港币 `HKD`；完整清单 `GET /api/v1/currencies`。
- **落账币种必须等于目标账户币种**（转账两侧同币种）：先 `GET /api/v1/accounts` 核对后再定币种。外币刷卡按**入账账户币种**记卡组织折算后金额（后端不折算）；换汇拆为两笔各自同币种记录或余额调整，禁落异币种行。
- 日期严格 `YYYY-MM-DD`。

## 每行拆解（确定性）

| 条件 | 处理 |
| --- | --- |
| 流入 > 0、流出 = 0 | `income`，金额取流入 |
| 流出 > 0、流入 = 0 | `expense`，金额取流出 |
| 流入 > 0 且流出 > 0 | `transfer`，金额任取一列 |
| 两列均为 0 | 跳过该行 |
| 资金账户含 ` → ` | `transfer`：左侧转出 `account_id`，右侧转入 `to_account_id` |
| 资金账户 = `无`（或转账任一侧为无） | 映射黑洞账户 `无(CNY)` / `无(HKD)`（`is_hidden=true`） |

- 黑洞信号**只看资金账户列**；`收支大类=无` 不是黑洞信号。
- `备注` → `note`；`标签` 可忽略或并入 `note`。
- 通用行只落 `income` / `expense` / `transfer`；专项类型须先按下方模块索引拉取对应知识后再落账。

## 商户

- 同一商户始终用**同一名字**；复用已有名先 `GET /api/v1/merchants`，按名提交 `merchant_name`（后端精确匹配复用、未命中即建）。
- 仅基础收支与转账可带商户；退款自动继承原支出商户，携带的商户会被忽略。

## 账户归档（只读披露）

- 账户读面 `is_archived=true` 仅表示用户已归档收纳（余额与净资产口径不变，照常可落账、可对账）。
- AI **无归档写权限**，不得尝试修改该标记。

## 幂等与去重

- 账户、分类按自然键幂等创建，重复创建返回已有 id。
- 每行交易**必带稳定 `idempotency_key`**（如 `{源文件名}:{行号}`；一行拆多笔派生 `{源文件名}:{行号}:{序号}`）：
  - 同键重跑 → 跳过（`duplicate: true`），不算错误、无需重试；
  - 同键异内容 → 仍跳过并返回已有 id；改内容走 `PUT /api/v1/transactions/{id}`；
  - 异键同内容 → 视为不同交易，均保留。
- 无键行回退 `sha256(date|kind|amount_cents|currency_code|account_id|to_account_id)`（排除 note/category；出资分解账户也参与哈希；命中返回 `duplicate: true` 且 `id: null`）。
- 拆行口径须固定不变，否则键与哈希同时漂移导致去重失效。

## 对账与分页纪律

- **读回核对**：`GET /api/v1/transactions` 响应为 `{items, total}`，单请求上限 100，**缺省只返第一页**。必须带 `page_size=100` 从 `page=1` 逐页拉取直到累计条数 = `total`。
- **分页禁令**：`total` 为满足过滤条件的总条数，`len(items)` 仅本页条数；未核对 `total` 前**禁止**下「不存在 / 已读全」结论，也不得以首页 100 条截断。
- 子集核对优先用服务端过滤（`kinds`、`involving_account_id`、`category_id`、`merchant_id`、`uncategorized_only=true`）；`limit` 与分页互斥。
- **余额核对**：`GET /api/v1/accounts/balances`（**含黑洞账户**）核对各账户期末余额与源数据一致。

## 纠错纪律

- 写错单笔 → `PUT /api/v1/transactions/{id}` 全字段替换（保留 `idempotency_key`），**禁止「删后重导」**。
- 误录行或误建账户/分类 → 软删：`DELETE /api/v1/transactions/{id}`、`/accounts/{id}`、`/categories/{id}`（软删不占去重位）。
- 商户名写错 → `PUT /api/v1/merchants/{id}` 改名即时生效，历史交易自动引用，无需重导。

端点与字段契约见 `GET /api/v1/contract`。
