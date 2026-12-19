# 投资交易与基金申赎

> 先读基座 `GET /api/v1/knowledge`；专项子模块：`investment/convert`、`investment/split`、`investment/dividend`。

## 通用禁令

- 投资流水只用 5 个专属 `kind`：`buy`、`sell`、`convert`、`split`、`dividend`（不落 `income` / `expense` / `transfer`）。
- **投资 kind 一律不带商户**（不传 `merchant_name` / `merchant_id`）。

## 标的解析三步法（股票 / 场外基金）

| 步骤 | 股票（沪深港） | 场外基金（6 位代码） |
| --- | --- | --- |
| 1. 查询 | `GET /api/v1/stocks/{code}`（`market` 可选） | `GET /api/v1/funds/{code}` |
| 2. 建标的 | `POST /api/v1/instruments`，填查询返回的 `symbol`/`type`/`market` | `POST /api/v1/instruments`，真实 6 位 `symbol`、`type: "fund"`，**不传 `market`** |
| 3. 落账 | 用返回标的 `id` 填 `instrument_id` | 同左 |

- 查无此码（400 中文报错）请核对代码或跳过该行；同码异类型（基金 vs 股票）经查询端点天然分流。
- 行情源临时不可达时股票建行仍成功（降级保留市场），无需重试、不阻塞导入。
- **基金禁走「查无此码 → 名称充代码」**；基金 `market` 恒 `unknown`、币种恒人民币。
- 仅源数据确无代码时才以名称充代码兜底建行（不进行情通道）。`GET /api/v1/instruments` 仅作名称消歧辅助（空白切词 AND，匹配子串或拼音首字母如 `gzmt`）。

## 投资交易（`buy` / `sell`）

- `account_id` 必须是投资账户；`price_cents` 为万分之一元刻度。
- 直扣/直付（如银行卡扣款买基金）传 `funding_account_id`：现金类、同币种、非投资账户；场内余额买卖不传。
- 行金额按公式预填即可（服务端重算覆盖）；场外基金见下节。
- **读回与对账**：认行上 `source`（`kind: "instrument"`、`entity_id`、`display_name`），读回无 `instrument_id` / `quantity`；带 `funding_account_id` 时现金腿记出资账户、投资账户现金腿为 0；标的名称以回填权威名称为准；子集核对用 `kinds=buy,sell`。
- **纠错**：`sell` 不得超持仓；已有部分卖出的 `buy` **禁改但可删**（级联软删关联卖出并回补持仓，204 无清单）；删 `sell` 回补持仓并清空匹配。

## 基金申赎（`buy` / `sell`，场外基金）

- 申购 → `buy`、赎回 → `sell`；`quantity` = 确认份额、`amount_cents` = 确认单整分金额（**权威事实**：申购含费、赎回减费）、`fee_cents` = 手续费（分）。
- **不传 `price_cents`**：服务端按金额与份额反算净值（与上节重算方向相反），防止净值舍入污染行金额。
- 对账：行金额与确认单金额逐行核对，现金流与标的名称口径同上节。
