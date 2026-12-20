# 投资交易与基金申赎

> 前置：先读 `GET /api/v1/knowledge`（基座）。子模块（按需）：`convert`（转换）/ `split`（折算送缩股）/ `dividend`（分红与红利再投）→ `GET /api/v1/knowledge/investment/{name}`。

投资流水一律用 5 个专属 `kind`：`buy`、`sell`、`convert`、`split`、`dividend`（**禁落** `income` / `expense` / `transfer`）。

## 标的解析三步法（股票 / 场外基金）

| 步骤 | 股票（沪深港） | 场外基金（6 位代码） |
| --- | --- | --- |
| 1. 查询 | `GET /api/v1/stocks/{code}`（`market` 可选） | `GET /api/v1/funds/{code}` |
| 2. 建标的 | `POST /api/v1/instruments`，填查询返回的 `symbol`/`type`/`market` | `POST /api/v1/instruments`，真实 6 位 `symbol`、`type: "fund"` |
| 3. 落账 | 用返回标的 `id` 填 `instrument_id` | 同左 |

- 查无此码（400 中文报错）：核对代码或跳过该行；同码异类型经查询端点天然分流。
- 行情源临时不可达时，股票建行会自动降级保留市场并成功，直接继续落账。
- **场外基金仅用真实 6 位代码**（禁名称充代码，币种恒 `CNY`）。名称充代码仅限源数据确无代码的非基金兜底（不进行情通道）。
- `GET /api/v1/instruments` 支持省略或空 `query` 列出全部标的（受 `limit` 封顶），携带 `query` 时作模糊搜索消歧（空白切词 AND，匹配子串或拼音首字母如 `gzmt`）。
- 标的维护：`GET /api/v1/instruments/{id}` 单查；`PUT /api/v1/instruments/{id}` / `DELETE /api/v1/instruments/{id}` 仅限 `source=manual` 手动标的（同步来源拒绝改删，已有买卖流水的标的拒绝删除）。

## 投资交易（`buy` / `sell`）

- `account_id` 须为投资账户。
- 直扣/直付（如银行卡扣款买基金）传 `funding_account_id`（现金类、同币种、非投资账户）；场内余额买卖省略。
- **金额/价格重算方向**（与下节相反）：

| 类型 | 传入 | 服务端计算 |
| --- | --- | --- |
| 股票 / 场内 | `price_cents`（万分之一元） | 重算覆盖 `amount_cents`（预填公式值即可） |
| 场外基金 | `amount_cents`（确认单整分） | 省略 `price_cents`，按金额与份额反算净值 |

- **对账**：读回认行上 `source`（`kind: "instrument"`、`entity_id`、`display_name`），无 `instrument_id` / `quantity`；需买卖明细调 `GET /api/v1/transactions/{id}/trade`；带 `funding_account_id` 时现金腿记出资账户、投资账户现金腿为 0；标的名称以回填权威名称为准；子集核对用 `kinds=buy,sell`。
- **纠错**：`sell` 数量 ≤ 当前持仓；已有部分卖出的 `buy` 不可 `PUT`，仅可 `DELETE`（级联软删关联卖出并回补持仓，返回 `200 OK` JSON `{ deleted_id, cascaded_sell_ids }`）；删 `sell` 会回补持仓并清空匹配。

## 基金申赎（`buy` / `sell`，场外基金）

- 申购 → `buy`、赎回 → `sell`：`quantity` = 确认份额、`amount_cents` = 确认单整分金额（**权威事实**：申购含费、赎回减费）、`fee_cents` = 手续费（分）。
- **省略 `price_cents`**，防止净值舍入污染行金额。
- **对账**：行金额与确认单金额逐行相等；现金流与标的名称口径同上节。
