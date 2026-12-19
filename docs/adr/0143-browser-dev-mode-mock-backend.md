# ADR-0143: 浏览器开发模式（Mock Backend）

- 状态：已采纳
- 关联：`ADR-0118`、`ADR-0087`

## 背景与决定

为支持前端脱离 Tauri 容器在浏览器内快速调试 UI 与主路径交互，新增 `packages/mock-backend`（`dev:mock` 脚本）在内存运行：

1. **构建期编译剔除（Vite `--mode mock`）**：通过 Vite mode 条件别名替换 IPC 桥接层，生产构建由 dead-code elimination 彻底剔除替身代码；禁止同一生产包内嵌入运行时开关。
2. **内存可写闭环与确定性夹具**：维护固定确定性初始夹具（每次 reload 重置，不写 `localStorage` 以免引入脏状态排查负担），写入操作内存闭环生效并派发 `ledger:changed` 与 `ledger:prices-changed` 事件驱动 UI 刷新。
3. **独立成包**：`packages/mock-backend` 独立于 `@ledger/test-support`，避免把 Vitest 测试依赖拖入应用构建图。
4. **渐进覆盖而非强类型全量对齐**：不要求类型层穷举全部 Tauri handler 或保持 Rust 端行为全量等价，按需渐进补齐命令。

## 已知简化与纯桩边界

- **重实现域近似边界**：`pension`、`scheduled` 等重实现域聚合仅用于 UI 演示与交互调试，不保证与真后端全量等价（例如 `investment_aggregates` 采用均价成本与累计收益率简化口径，不重实现批次 FIFO、XIRR 与周度历史汇率回溯）。
- **纯桩模块**（常量态应答或仅做入参校验，不包含域计算）：`app-update`、`data-location`、`books`、`dashboard`、`encryption`、`settings`、`backup`、`sync`。
- **确定性排序与汇率缺口**：`packages/mock-backend/src/` 生产代码字符串排序统一使用 `cmpCodepoint`（码点序，对齐 Rust `str::cmp` 与 SQLite `BINARY` 序，禁止依赖区域设置的 `localeCompare`，根治 #2004 同根因）；`investment_aggregates` 的 `convertLegToNative` 遇到缺汇率或非正汇率时抛出与真后端 `convert_to_native_current` 一致的码化错误（`fx.rate-missing`、`fx.rate-non-positive`、`fx.reverse-rate-non-positive`），不再静默将外币当本位币裸加。
- **已知微小差异**：`listMerchantTransactionCounts` 受限于前端 `Merchant` 类型不含 `created_at`，同名次级排序暂用 `updated_at`（真后端为 `ORDER BY m.name, m.created_at`）。

## 备选与否决

- 否决纯静态固定夹具（写不落状态）、类型层全表编译期强制对齐、运行时开关打进生产包、顺势收口全部直连点、域层 HTTP 化以及扩展 `@ledger/test-support`、`localStorage` 持久化。
