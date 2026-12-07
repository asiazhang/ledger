# ADR-0044: 失效信号发射收单点、push-first 语义与主线程非阻塞投递

- 状态：已接受（已吸收原 ADR-0012、ADR-0031、ADR-0054 及原 ADR-0123 失败边界）
- 日期：2026-08-31（合并收敛：2026-12-07）
- 关联：ADR-0073（`write_entry` 内化发射与 `WriteOp` 扫描）、ADR-0081 / 0130（价格写路径）

## 现行决策

1. **事件驱动 push-first + stale-while-revalidate（原 ADR-0012 / 0031 / 0123）**：前端唯一失效驱动为无 payload 粗粒度 `ledger:*` 事件族（无轮询或挂载 `ensureFresh` 兜底），收到后保留旧数据直至整体替换；**写后重拉失败绝不反转已落库写动作的成败**（避免弹出虚假「保存失败」提示，`status=error` 为唯一重拉失败信号）。参考变更发 `ledger:changed`，价格/标的名称实际写入另发独立 `ledger:prices-changed`（防止参考 store 误重拉且覆盖 `display-directive="show"` 隐藏页签）；分段提交写路径（如行情同步）中途失败前若有落库仍按实际写入发射信号（#1277）。
2. **判定收口单点 `signals_for(WriteOp, WriteEvidence)`**：由强类型 `WriteOp` + 小型结果证据枚举（承载商户即建、黑洞新建、写价 > 0 等条件）穷尽裁决全部三种信号，彻底消灭 IPC/HTTP 双壳各自手写条件分支的漂移；由 `write_entry` 统一收口执行与测试期源码扫描交叉核对（ADR-0073）。
3. **主线程非阻塞投递（原 ADR-0054，#364 死锁事故）**：Tauri `app.emit` 在开启 `tracing` feature 下持 `webviews_lock` 同步等待主线程回执，与 WebKit URL scheme 回调互等成环导致永久死锁；全部信号与进度发射必须通过 `SignalEmitter` 经 `AppHandle::run_on_main_thread` 投递队列并即刻返回，投递/发射失败静默忽略且不影响写结果。

## 备选与否决

- **按资源粒度拆分事件 / 乐观更新 / 挂载 `loadAll` 兜底 / 移除 `tracing` feature**：分别割裂级联失效订阅、分裂 HTTP 外部写路径、浪费无谓 IPC、或破坏异步调用链可观测性且未消除回执死锁前提，全部否决。
- **写线程同步 `app.emit` / 纯静态映射表或行为层直接持有 `AppHandle`**：分别触发 #364 死锁、无法表达结果证据条件或违背后端分层边界，否决。
