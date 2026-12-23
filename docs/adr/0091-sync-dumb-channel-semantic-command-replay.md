# ADR-0091: 多端同步——S3 哑通道、语义命令 OpLog 重放与触发编排

- 状态：已接受（已按 S3 收敛并吸收原 ADR-0098）
- 日期：2026-09-08（合并收敛：2026-12-07）
- 关联：ADR-0016 / 0042（轮询与定时追补）、ADR-0067（余额重算）、ADR-0074（Android 对等）、ADR-0075（主口令与钥匙串门）、ADR-0089（按本同步）、ADR-0112（域不依赖壳）、ADR-0120（分段出锁）、ADR-0139（`sync.db` 拆库与截断）、ADR-0151（LWW 时钟解耦与主体戳记表）、ADR-0153（manifest 按设备双子分片与读时单调聚合）

## 现行决策

1. **S3 兼容哑通道 + 共享 Rust 域引擎**：v1 通道仅支持 HTTPS S3 兼容对象存储（WebDAV 已删，无自建服务端；不放行 `http://` 与自签证书）；通道仅按设备流搬运字节不做合并，桌面与 Android 共享同一 Rust 域引擎本地重放。真桶验收在用户自有桶经 `LEDGER_S3_TEST_*` 手动跑 `real_bucket_acceptance`（`#[ignore]`），仓库绝不持凭据，厂商 `verified` 状态仅实测全绿后翻转。ADR-0153 将共享单文件 `manifest.json` 拆为按设备单写者双子分片（`manifests/stream-<device_id>.json`、`manifests/checkpoint-<device_id>.json`），仅经 S3 `ListObjects` V1 列举 `manifests/` 并读时单调聚合，数据段仍精确取段。
2. **语义命令 OpLog + 源端折算 + 全序 LWW**：各端随写事务追加 `DomainCommand` op，重放经既有写入接缝执行以保不变量（否决行同步与 CRDT）；折算与基准币 `DefaultCurrency` 随 op 携带（解耦本地汇率顺序）；按 `(Lamport 逻辑时钟, DeviceId)` 全序 LWW（败者在截断前留存 OpLog、不做冲突裁决 UI；ADR-0151 将全序键与连续流序号解耦为独立 Lamport `lww_clock`，并新增主体戳记表保住截断后 LWW 证据）。
3. **幂等、挂起与信封边界**：定时期次触发用 `OccurrenceKey` 防多端双扣；外键缺失/版本偏斜走 `ParkedOp` 挂起待裁决（不静默复活已删行）；通道整包走 `SyncEnvelope`（与备份同构加密，界面与设备偏好不同步；`Checkpoint` 负责引导与截断）。
4. **触发编排与密文轮询约束（原 ADR-0098）**：
   - 写后上传挂在本地 op 产出单点 `sync_engine::ops::record_local`（覆盖定时追补且免重放自触发，经 5s 去抖合流；单笔同样跑一轮）+ 10 分钟低频兜底；桌面全量触发、Android 仅打开即同步（与自动备份由壳层 `start_background_services` 成对拉起）；自动轮询绝不做新端 `bootstrap_from_checkpoint`，短取锁横向复用 `backup::lock_conn_with_timeout`；
   - **密文轮询只读进程级 `SessionEnvelope`，严禁后台读钥匙串**（防触发 Touch ID 弹窗）；**设置页「启用自动解锁」传入未经校验的口令严禁写入 `SessionEnvelope`**（防错口令污染封包）。

## 备选与否决

- **P2P / 自建服务端 / WebDAV / 全库快照轮替 / 行级或 CRDT 存储层**：分别因穿透、无服务端约束、国内云 WebDAV 不可得、并发损库丢数据、或存储层重写代价过高，全部否决。
- **后台读钥匙串 / 写后逐笔直传 / 合并备份与同步线程**：分别触发系统生物认证弹窗、放大网络请求数、或让同步慢网络拖垮备份日界判定，全部否决。
