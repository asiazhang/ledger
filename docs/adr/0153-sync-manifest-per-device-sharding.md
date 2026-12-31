# ADR-0153: 多端同步 manifest 按设备双子分片与读时单调聚合

- 状态：已接受（#2558 裁决，2026-12-22；2026-12-31 同步现行 `row_sync` v3 单库实现口径——原 v2 OpLog / `applied_positions` / 截断水位已退场）
- 日期：2026-12-22（2026-12-31 修订为 `row_sync` v3 现行契约）
- 作者：Ledger 项目
- 关联：ADR-0091（兑现「谁产生谁写、他端只读」与单库行级增量）、ADR-0139（单库 `ledger.db` 与 `sync_dirty`）、ADR-0112（后端分层约束）、ADR-0120（轮次网络 I/O 出锁）、ADR-0151（LWW 时钟解耦）；issue #2558、#2594、#2595

## 背景

#2528 多端仿真探针与 #2558 暴露了共享单文件 `manifest.json` 在无 CAS 并发写下的 lost update 数据丢失缺陷：多端整文件读-改-写无条件覆写会静默丢失他端 `stream` 条目与检查点指针，且无设备隔离的 `checkpoint/cp-{gen:06}.enc` 会导致并发发布碰撞对象键。同时，沿用 ADR-0151 的前提：**个人多端同步无存量用户，不背旧 wire 格式向后兼容**。

## 决策

### 1. 按设备单写者双子分片与检查点键隔离（现行 `row_sync` v3）

将单一共享 `manifest.json` 拆分为每设备独占写、他端只读的双子分片，从结构上消除跨端写冲突（`backend/crates/sync-engine/src/row_sync/channel.rs`，`ROW_SYNC_MANIFEST_VERSION = 3`）：

- **流分片 `book-<space>/manifests/stream-<device_id>.json`**：仅由 `<device_id>` 写入（同端由 `RoundGate` 串行化）。`RowStreamShard` 含 `version: 3`、`device_id`、`segments`（写前与远端自身旧分片按段文件取并集）；现行 `row_sync` v3 **不再携带 `applied_positions`**（各端拉取游标仅存本地 `sync_peer_positions` 表）。
- **检查点分片 `book-<space>/manifests/checkpoint-<device_id>.json`**：仅由 `<device_id>` 写入。`RowCheckpointShard` 含 `version: 3`、`publisher_device_id` 与检查点指针（**无 `applied_positions`**）。
- **检查点载荷按发布者隔离**：载荷对象键为单库快照 `book-<space>/checkpoint/<device_id>/cp-{generation:06}.enc`（压缩后 `LSE1` 加密，无伴生 `-sync.enc`）。

### 2. 读时聚合：S3 `ListObjects` V1

- **前缀列举协议锁定 V1**：`Transport::list_prefix` 在 `S3Transport` 中锁定标准 **`ListObjects` V1**（`GET /?prefix=...&marker=...` 分页循环），禁用 `ListObjectsV2`（`list-type=2`，华为云 OBS 不支持）。
- **一次列举聚合**：读侧调用 `list_prefix("book-<space>/manifests/")` 列出全部 `stream-*.json` 与 `checkpoint-*.json`，随后逐个直读聚合；全部网络 I/O 维持在锁外执行（ADR-0120）。
- **Fail-Loud 校验**：解析各分片时校验清单版本（遇更高版本报 `sync-channel.manifest-version-newer`）及正文设备 ID 与文件名一致；任一分片 JSON 损坏 fail-loud 报 `sync-channel.manifest-corrupt`，严禁静默跳过。
- **首版不做列表 `ETag` 缓存**：避免引入列表 `ETag` 陈旧风险。

### 3. 检查点选取（`peek_latest_row_checkpoint`）

- 从所有有效 `checkpoint-*.json` 中按确定性三元组取最大者：
  `(created_at, generation, publisher_device_id)`。
- 现行 `row_sync` v3 采用「推完即清 `sync_dirty` + S3 数据段永不删除」策略，**不再维护 OpLog 截断安全水位、`ParkedOp` 钉住位点与写侧 `sync-channel.checkpoint-stale` 守卫**。新端引导从最新检查点还原单库快照后，按 `sync_peer_positions` 重放全部后续数据段即可收敛。

### 4. 空通道哨兵与版本校验

- 遇旧版或更高版本清单时 fail-loud（`sync-channel.manifest-version-legacy` / `sync-channel.manifest-version-newer`），**不做旧版本双读或自动迁移**。

### 5. `probe_connection` 纳入 `ListBucket` 权限探针

`SyncChannel::probe_connection` 针对 `manifests/` 执行只读 `list_prefix` 探针，在保存配置前暴露缺失 `s3:ListBucket` 权限并返回 `sync-channel.permission-denied`。

## 备选与否决

### 否决单文件 `manifest.json` + S3 `If-Match` 条件写 CAS

内置 5 家国内预设 S3 厂商（阿里云 OSS、腾讯云 COS、华为云 OBS、火山引擎 TOS、七牛云 Kodo）：阿里云 OSS 对 `PutObject` 携带 `If-Match` 直接返回 HTTP 400 `NotImplemented`；OBS/Kodo/COS 亦未承诺 S3 兼容条件写，路线在目标厂商面无解，且无法消除并发检查点键碰撞。

### 附带否决 `ListObjectsV2`（`list-type=2`）

华为云 OBS 不支持 `ListObjectsV2`，仅支持 `ListObjects` V1；而 V1 被 AWS S3、阿里云 OSS、腾讯云 COS、华为云 OBS、火山引擎 TOS、七牛云 Kodo、Cloudflare R2 与 MinIO 广泛兼容。

### 其余否决方案

- **不可变增量事件文件**：长期累积碎片抬高列举与读取成本，否决。
- **分片 + `If-Match` 混合双保险**：跨端已无共享写键，叠加 `If-Match` 零收益却重引 OSS 400 雷区，否决。
- **旧清单双读与自动迁移**：违背无存量用户定性，增加分脑与维护负担，否决。

## 后果与残余风险

- **零额外 schema 改动**：沿用单库 `V046__single_db_sync.sql` 既有同步表（`sync_peer_positions` 等），不触碰已发布 AI API 契约。
- **与旧实现注记**：原 v2 `sync_stream_positions`、写侧 `checkpoint-stale` 守卫、COS 已知对端直读补洞与 5 元组 `best_checkpoint` 均随 OpLog 引擎退场而未进入 `row_sync` v3；旧 `channel.rs` 仅留存仓内待后续清理。
- **极简 IAM 权限要求**：只授 `GetObject` + `PutObject` 的桶策略须补 `s3:ListBucket`（限定 `prefix/book-<space>/manifests/*`）。
- **跨物理机克隆同一 `device_id`**：手动复制同一 `ledger.db` 到两机并发运行仍会写同一分片，违反 ADR-0091 设备唯一身份前提。
