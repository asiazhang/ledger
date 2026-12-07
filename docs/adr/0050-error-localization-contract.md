# ADR-0050: 错误本地化契约——`AppError` 码化只增不改，前端按码插值、无码透传

- 状态：已接受（含原 ADR-0108 `db.integrity-check-failed` 归类注记）
- 日期：2026-09-02（收敛：2026-12-07）
- 关联：ADR-0049（i18n 与双语 key 全等守门）

## 现行决策

1. **wire 契约只增不改、手写 `Serialize`**：在既有 `kind` / `message`（`message` 恒为中文权威文本，保住日志、调试与既有中文断言测试）外仅条件追加 `code`（`<域>.<条件>` 全小写 kebab-case）与可选 `params`（按动态值出现顺序）；无码错误不输出新字段；`Coded` 携带 `class` 映射 `Invalid→400` / `NotFound→404`。
2. **系统错误与域前缀边界**：`Db` / `Parse` / `Io` 三类系统错误在序列化层统一带 `db.error` / `parse.error` / `io.error`，底层驱动原文不进码表；`db.integrity-check-failed` 刻意归 `db.*` 而非 `boot.*`（启动、备份、同步三域共用且仅 `boot.schema-drift` 触发恢复优先，#1072）。
3. **前端唯一接缝 `errorMessage(e)` 按码插值、降级透传**：命中码表则用 `params` 插值渲染（zh 模板与后端消息同源，仅 `transaction.investment-hook-unregistered` 与 `balance.cache-row-missing` 两处取等义主干），无码、未知码或未配翻译一律透传后端中文原文，**绝不暴露 key 代号**；`check-i18n-keys.ts` 守门静态枚举码全覆盖。

## 备选与否决

- **后端按请求 locale 返回翻译**：破坏 IPC/HTTP 无语言假设与既有中文测试/日志基线，且把翻译资源拆进后端，否决。
- **使用 `serde` derive 代替手写 `Serialize` / 缺模板时显示 key 代号**：分别无法表达字段条件性缺席或暴露开发期内部标识符给用户，否决。
