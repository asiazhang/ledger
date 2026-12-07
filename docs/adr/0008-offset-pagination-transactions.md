# ADR-0008: 交易列表服务端分页（Offset 页码模式）

- 状态：已采纳
- 关联：`ADR-0027`、`ADR-0050`、`ADR-0135`

## 背景与决定

交易流水长期积累至数万条后，前端全量加载切片成为性能瓶颈。交易列表采用服务端 **offset 页码分页**：

1. **查询契约与确定性排序**：过滤模型支持 `from` / `to` / `account_id` / `kind` / `page`（从 1 起，缺省 1）/ `page_size` / `limit`，返回 `{ items, total }`。`total` 与 `items` 共用同一 `WHERE` 过滤条件；排序恒为 `ORDER BY date DESC, created_at DESC, id DESC`——`id` 是必要 tiebreaker，防止同批导入同 `created_at` 交易翻页漂移。
2. **IPC 与 HTTP 通道分界（`#1631`）**：两者共用底层 `list_transactions_internal`，但通道边界明确分离：
   - **IPC 通道**：不传 `page_size` 时返回全部满足条件的流水（兼容既有内部调用）。
   - **HTTP 通道（`GET /api/v1/transactions`）**：缺省等价第 1 页 × 上限 100；显式 `page_size > 100` 或 `limit` 超范围（`> 100` 或负值）由壳层 `enforce_http_page_bounds` 返回 400 码化错误（`transaction.page-size-over-cap` / `transaction.limit-out-of-range`），拒绝静默截断以免 AI 读回少行不自知。
3. **已知边界**：并发写入期间 offset 翻页出现条目重复或遗漏属已知固有限制；`total` 与 `items` 两次查询在个人账本规模下可接受。

## 备选与否决

- 否决游标（cursor/keyset）分页（无法任意跳页与低成本展示总数，且与标的列表 `{ items, total }` 先例不一致）以及 HTTP 端静默截断超限参数。
