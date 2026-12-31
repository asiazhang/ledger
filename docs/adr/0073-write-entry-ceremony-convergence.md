# ADR-0073: 壳层读写入口仪式收敛——`write_entry` 与 `read_entry`

- 状态：已接受（已吸收原 ADR-0104，翻案原「读侧不跟进」条款）
- 日期：2026-09-04（合并收敛：2026-12-07）
- 关联：ADR-0006（span 归因）、ADR-0016（连接层默认置脏）、ADR-0044（`signals_for` 单点）、ADR-0105（域写协议）、ADR-0112（壳层机制住 `backend/crates/app-core/`）、ADR-0125（门面读写句柄与 2 个懒写命令）

## 现行决策

1. **壳层统一写入口 `write_entry`（含分段变体）**：将调度、门面写锁与错误映射、提交点置脏、以及 `signals_for` 发射全部收进 `backend/crates/app-core/src/write_entry.rs`（含 `write_entry`、`write_entry_segmented` 与 `write_entry_segmented_async`）；命令与 handler 只传 `&'static str` span 名、`WriteOp` 身份与返回 `Outcome<T>`（`Silent` / `Evidenced`）的业务闭包，**不设 `bypass-dirty` 参数**（置脏豁免由内层单点裁决，ADR-0016）。
2. **壳层统一读入口 `read_entry` 与 `read_entry_on_write`（原 ADR-0104）**：统一内化门面调度、取锁失败映射（锁中毒 → `Db`，panic → `Io`）与 span 归因，消除 60+ 处手抄锁行；`read_entry_on_write` 专承 ADR-0125 甄别的懒写读命令（2 个）。保留这 11 行薄转发层而非迁掉 61 处调用点（#1683 裁决：避免 `next.run(` 扫描盲区与不必要改动，直呼句柄亦合法）。
3. **身份单点声明与测试期源码扫描守门**：彻底删除两张手工同步声明表，改为测试期从 `write_entry` / `read_entry` 调用点扫描提取与反向拦截（命令体绕过入口写库或手抄锁行即红），辅以各自动机显式登记例外白名单；域层写路径不纳入。

## 备选与否决

- **双写入口（区分有无证据）或 `WriteEvidence` 提取回调**：会引入模仿分叉或让条件信号误用静默入口静默漏发，否决。
- **`build.rs` 编译期扫描函数体 / 从 `WriteOp` 派生 span 名 / 保留缩窄版手写表**：分别将脆弱文本扫描抬到编译期无益、破坏 HTTP 端点归因格式、或保留第二份事实源，全部否决。
- **泛型统一两壳、把 `read_entry` 并入 `write_entry` 或变深为连接池/事务壳**：双壳句柄类型已同一，代码零共享且事务闭包归域层，否决。
