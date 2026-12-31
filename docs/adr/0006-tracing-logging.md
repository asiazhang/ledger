# ADR-0006: 日志基础设施（tracing）与连接级 SQL 耗时观测

- 状态：已接受（已吸收原 ADR-0009）
- 日期：2026-08-23（合并收敛：2026-12-07）
- 关联：ADR-0017（`app_settings` 持久化配置）、ADR-0112（基础设施 `tracing-subscriber` 常规依赖）

## 现行决策

1. **采用 `tracing` 生态与 `INFO` 级隐私约定**：统一经 `tower_http::trace::TraceLayer`（HTTP `api_server`）与 `ledger-native` span 记录调用；`INFO` 级只记命令/路由名与资源 ID、**严禁落金额与备注**，完整参数与展开 SQL 仅进 `DEBUG`。
2. **日志等级优先级、启动窗口与 runtime reload**：优先级为 **`RUST_LOG` > 持久化档位（存 `app_settings` 随备份迁移） > `info`**。因 `logger::init_in` 早于开库运行，启动初段存在使用环境变量或默认档的短暂窗口，开库后经 `reload::Handle` 热替换生效；日志目录经 `NativeBridge::log_dir()` 暴露（早期内联 `log_plugin` 及 Tauri `logged_invoke_handler` 已退役）。
3. **连接级 `Connection::trace_v2` SQL 耗时 hook（原 ADR-0009）**：在建连入口统一挂载 PROFILE hook（> 100ms 升 `warn`；启动迁移等正当慢路径属预期信号）；不记影响行数（rusqlite `0.43` 无 `RowCount`/`RowsWritten`）；批次汇总结尾手动 `Instant` 打 `info`（回调为无状态 `fn` 指针，不做 hook 内聚合）。

## 备选与否决

- **`log` + `env_logger`**：缺少 `tokio` async span 与结构化字段，无法串联异步任务，否决。
- **在封装层计时而非连接 hook / 推迟 logger 初始化到开库后**：前者漏掉 50+ 直调 `conn` 点，后者丢失启动阶段日志，否决。
