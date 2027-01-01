# ADR-0091: 多端同步——S3 哑通道、单库行级增量（LWW）、独立同步口令与触发编排

- 状态：已接受（2026-12-30 修订为个人多端同步 V2：去 `sync.db`、行级聚合增量、强制独立同步口令；2027-01-01 修订为 `LSE2` 按设备盐信封）
- 日期：2026-09-08（合并收敛：2026-12-07；V2 修订：2026-12-30）
- 关联：ADR-0016 / 0042（轮询与定时追补）、ADR-0067（余额重算）、ADR-0075（主口令与钥匙串门）、ADR-0089（按本同步）、ADR-0112（域不依赖壳）、ADR-0120（分段出锁）、ADR-0125（解锁 WAL 重审）、ADR-0139（修订为单库 `ledger.db` 与 `sync_dirty`）、ADR-0151（LWW 时钟与 `sync_row_stamps`）、ADR-0153（manifest 按设备双子分片与读时单调聚合）、ADR-0157（全量退役 Tauri）、ADR-0165（同步口令彻底解耦、单层 `LSE1` 检查点与通道配对二维码）

## 现行决策

1. **S3 兼容哑通道 + 共享 Rust 域引擎**：定位为**个人/家庭多端同步**（非多人实时协作），无自建服务端，无存量同步用户负担；v1 通道仅支持 HTTPS S3 兼容对象存储（不放行 `http://` 与自签证书），按 ADR-0153 单写者双子分片与 `ListObjects` V1 读时聚合搬运字节，桌面与 Android 共享同一 Rust 引擎。
2. **单库行级聚合增量 + 触发器 + LWW**：彻底移除独立 `sync.db` 与语义命令 `DomainCommand` OpLog 重放。主库 `ledger.db` 内仅增四张极轻元数据表（`sync_state`、`sync_peer_positions`、`sync_dirty`、`sync_row_stamps`），仅在 `sync_state.enabled = 1 AND sync_state.applying = 0` 时由 `AFTER INSERT/UPDATE/DELETE` 触发器捕获变更并去重入 `sync_dirty`（推完即删，单机与演示账本零负担）；附表变更反标顶层聚合根并整组打包/替换，防止“父新子旧”半套状态；拉取端在单写事务内置 `sync_state.applying = 1` 防回环 + `PRAGMA defer_foreign_keys = ON` 按 `(lww_clock, device_id)` 裁决合并，提交后统一重算余额/净值等派生缓存。新设备引导走 `row_sync` v3 检查点 bootstrap（`bootstrap_row_sync_from_channel`，见 ADR-0153）。
3. **幂等与同步边界**：定时计划期次触发保留确定性 `OccurrenceKey` 派生交易 UUID 防多端双扣；余额缓存与净值缓存永不同步；界面与设备偏好不同步，账本级语义设置仅按 `app_settings` 白名单同步（如 `DefaultCurrency`）。
4. **强制独立「同步口令」与端到端加密**：`row_sync` v3 强制经 `LSE2`（`53B` 头部作 `AAD`：`magic="LSE2"`、`version=1`、`iterations`、`device_salt` 16B、`envelope_salt` 16B、`nonce` 12B；`KEK = PBKDF2-HMAC-SHA512(passphrase, device_salt, iterations)` 256,000 次迭代 + `DEK = HKDF-SHA256(salt=envelope_salt, ikm=KEK, info="ledger-lse2-aes256gcm-v1")` + `AES-256-GCM` + 先压缩后加密）封装所有 `.enc` 数据段与快照。`device_salt` 随本机单写者分片（`stream-<device_id>.json` / `checkpoint-<device_id>.json`）持久化，同步轮次内经 `EnvelopeKeyCache` 按 `(passphrase_digest, device_salt, iterations)` 缓存 KEK，使上传/追平同一设备 N 段仅需 1 次 PBKDF2；读取端拒收明文包（`sync-channel.envelope-plaintext-rejected`）与旧版 `LSE1` 信封（`sync-channel.envelope-version-legacy`，不保留兼容；注：旧 v2 `EnvelopeMode::Plaintext` 等枚举仍留存旧路径待后续清理）。同步口令与本地数据库「主口令」彻底解耦（见 ADR-0165），同步口令与 S3 Secret Key 均按账本分户存于系统凭据存储，运行时载入内存，后台轮询严禁触碰钥匙串。
5. **触发编排**：写后经 5s 去抖合流推送 + 10 分钟低频兜底；桌面全量触发、Android 打开即同步；网络 I/O 维持在数据库锁外（ADR-0120）。

## 备选与否决

- **P2P / 自建服务端 / WebDAV / 纯整库快照覆盖**：分别因穿透、无服务端约束、国内云 WebDAV 不可得，或双端离线各自记账即弹冲突，全部否决。
- **`sync.db` 双库 + `DomainCommand` OpLog 重放 + `ParkedOp` 队列**：以多人协作数据库复杂度解决个人多端场景，迫使单机/演示账本背同步负担并锁死非 WAL；现已由单库行级聚合增量取代，否决延续。
- **明文同步模式**：财务数据明文存公有云对象存储风险过高，否决延续。
- **后台读钥匙串 / 写后逐笔直传 / 合并备份与同步线程**：分别触发系统生物认证弹窗、放大网络请求数、或让同步慢网络拖垮备份日界判定，全部否决。
