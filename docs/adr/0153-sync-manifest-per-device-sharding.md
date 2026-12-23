# ADR-0153: 多端同步 manifest 按设备双子分片与读时单调聚合

- 状态：已接受（#2558 裁决，2026-12-22；修订 ADR-0091 与 ADR-0139 的单文件清单契约）
- 日期：2026-12-22
- 作者：Ledger 项目
- 关联：ADR-0091（兑现「谁产生谁写、他端只读」并修订通道无列举边界）、ADR-0139（修订单文件清单载体与检查点对象键隔离，保留通道段永不删除与保守安全水位）、ADR-0112（后端分层约束）、ADR-0120（轮次网络 I/O 出锁）、ADR-0151（沿用「无存量用户、不背向后兼容」定性与时钟解耦正交边界）；issue #2558、#2594、#2595

## 背景

#2528 多端仿真探针与 #2558 暴露了共享单文件 `manifest.json` 在无 CAS 并发写下的 lost update 数据丢失缺陷：

1. **多写者共享单文件与无条件覆写**：`sync-engine` 中 `transport::Transport` 仅提供 `ensure_dir` / `read_file` / `write_file`，无条件写 CAS 与前缀列举；`transport::s3::S3Transport` 执行无条件 `put_object` / multipart；`channel::ChannelManifest::normalize` 仅排序不合并丢失条目。`channel::run_round_with` 整文件读 `manifest.json`、把本端位点写进他端 `StreamManifest::applied_positions` 后整文件写回并触发本机 `sync_ops` 截断。
2. **检查点路径碰撞与无单调保护**：`channel::upload_checkpoint_with` 基于旧 `manifest.json` 计算全局 `generation + 1` 并写入无设备隔离的 `checkpoint/cp-{gen:06}.enc`（双端并发发布 `gen=1` 会直接碰撞同一对象键导致 `checkpoint-corrupt`），且无条件覆写 `manifest.checkpoint`——滞后设备顺序发布即可回退 `checkpoint.applied_positions`（#2528 第 3 项风险）。此外，壳层 `commands::sync_channel::publish_sync_checkpoint` 未经 `RoundGate`，同端手动发布检查点与后台 `run_auto_round` 也可并发覆写同一文件。
3. **三条仿真探针已稳定复现严重后果**：
   - `probe_manifest_lost_update_drops_peer_stream_and_positions`：A 读旧清单暂停，B 写入后 A 恢复覆写，B 的 `stream` 条目与 `applied_positions` 静默丢失；
   - `probe_manifest_lost_update_drops_checkpoint_pointer`：A 覆盖使 `manifest.checkpoint` 回退为 `None`；
   - `probe_manifest_lost_update_with_truncation_loses_op_for_new_device`：C 读空清单暂停期间，A 上传 `t1`、B 拉取声明并发布 `cp1`、A 触发截断清零本地 `sync_ops`，随后 C 覆写空流与 `checkpoint: None`，导致新设备 D 永久收不到 `t1`（数据丢失级缺陷）。

前置事实：仓库最新 tag `v0.12.0` 虽含 `manifest.json` v1 代码，但沿用 ADR-0151 已确立的前提——**多端同步功能当前尚无存量用户，无需考虑 wire 格式或检查点快照的向后兼容性**。本决策不改动任何 SQLite schema，也不触碰已发布 AI API 契约。

## 决策

### 1. 路线 B：按设备单写者双子分片与检查点键隔离

将单一共享 `manifest.json` 拆分为每设备独占写、他端只读的双子分片，从结构上消除跨端写冲突：

- **流分片 `book-<space>/manifests/stream-<device_id>.json`**：仅由 `<device_id>` 的 `run_round_with` 写入（同端已有 `RoundGate` 串行化）。字段包含 `version: 2`、`device_id`、`segments: Vec<SegmentEntry>`（写前与远端自身旧分片按 `file` 取并集，永不因本地截断丢失旧段指针）、`applied_positions: BTreeMap<String, i64>`（语义按 `observer` 归属反转：从「谁读了我的流」改为「我读了各端流到哪」，写前逐 `peer_id` 与远端自身旧分片取 `max`，保证单调不回退）。
- **检查点分片 `book-<space>/manifests/checkpoint-<device_id>.json`**：仅由 `<device_id>` 的 `upload_checkpoint_with` 写入（须增加进程内每账本互斥锁防止同端 UI 连点与并发发布）。字段包含 `version: 2`、`publisher_device_id`、`checkpoint: CheckpointPointer`。
- **检查点载荷按发布者隔离**：载荷对象键改为 `book-<space>/checkpoint/<device_id>/cp-{generation:06}.enc` 与 `cp-{generation:06}-sync.enc`（`generation` 为该发布者单调代数），根除多端并发发布 `gen=1` 碰撞同一对象键的问题。
- **写侧防回退守卫**：发布前读取本端旧 `checkpoint-<device_id>.json`；若新快照存在任一设备位点低于旧快照（如旧备份回滚后尚未追平），拒绝覆写高水位旧检查点，返回码化错误 `sync-channel.checkpoint-stale`。

### 2. 读时聚合：S3 `ListObjects` V1 与最终一致性补洞

- **前缀列举协议锁定 V1**：`Transport` 新增 `list_prefix` 能力；`S3Transport` 必须使用标准 **`ListObjects` V1**（`GET /?prefix=...&marker=...` 分页循环），明确禁用 `ListObjectsV2`（`list-type=2`）。
- **一次列举聚合**：读侧调用 `list_prefix("book-<space>/manifests/")` 一次列出全部 `stream-*.json` 与 `checkpoint-*.json`（个人账本通常 2–5 台设备、4–10 个键、单页小于 2 KB），随后逐个直读聚合；全部网络 I/O 维持在锁外执行（ADR-0120）。
- **Fail-Loud 校验**：解析各分片时校验 `version == 2`（遇更高版本报 `sync-channel.manifest-version-newer`）以及正文 `device_id` / `publisher_device_id` 与文件名一致；任一分片 JSON 损坏必须 fail-loud 报 `sync-channel.manifest-corrupt`，严禁静默跳过以免误判参与端集合并过早截断。
- **应对列表最终一致性**：针对腾讯云 COS（及部分场景下的七牛云 Kodo）`ListObjects` 对新建键可能短暂最终一致、而单对象 `GetObject` 全厂商强一致的特性：
  - 新建 `stream-C.json` 短暂未入列时，因 S3 数据段与 `stream-A.json` 永不删除（ADR-0139），C 仍可完整拉取，下一轮入列后自动收敛；
  - **已知对端直读补洞**：凡出现在本机 `sync_stream_positions` 或任一已读 `checkpoint-*.json` 的 `peer_id`，若不在本次 `list_prefix` 返回中，额外经 `read_file` 直读 `manifests/stream-<peer_id>.json`。
  - 首版不做基于 `ETag` 的列表缓存优化，避免引入列表 `ETag` 陈旧风险。

### 3. 单调合并语义、`best_checkpoint` 全序与截断安全水位

- **`applied_positions` 单调合并**：`observer` 的位点仅存于 `stream-<observer>.json`，他端无权改写；写侧逐对端取 `max` 保证单调不回退。
- **`best_checkpoint` 支配保序全序**：从所有有效 `checkpoint-*.json` 中按确定性五元组取最大者：
  `(sum(applied_positions.values()): u128, non_zero_streams: usize, created_at, publisher_device_id, generation)`。
  - **保序性**：若检查点 A 支配滞后检查点 B（对所有设备 `A[d] >= B[d]` 且至少一端严格大于），必有 `sum(A) > sum(B)`，故 A 严格胜出；滞后设备 C 晚于 B 发布也无法覆写或劫持 `best_checkpoint`。
  - **互不支配情形**：如离线设备 C 本地产生更多 op 但未包含 A 的新流，取覆盖总 op 数多者以最小化新端引导后的增量重放量；因各端 `stream-*.json` 与 S3 数据段永不删除，新端从任一 `best_checkpoint` 引导后再执行增量轮次均可完整收敛。
- **截断安全水位**：
  - `participants = (所有 stream-*.json 设备 ∪ 所有 checkpoint-*.json 发布者 ∪ 所有 declared keys) \ { self }`；单端（空集）永不截断；
  - `declared_min = min_{p ∈ participants} max(stream_p.applied_positions[self], cp_p.applied_positions[self]).unwrap_or(0)`；
  - `covered = best_checkpoint.applied_positions.get(self)?`；
  - `watermark = min(declared_min, covered)`（`> 0` 时生效）。
  - 存在 `ParkedOp` 时钉住位点禁止截断的约束不变；延续 ADR-0139 既定边界，v1 不做设备退场，退役设备分片留存（仅数 KB）并使水位保守冻结不误截。

### 4. 空通道 v2 哨兵与新旧端混跑 Fail-Loud（不做 v1 双读）

- **空通道首写 v2 哨兵**：新客户端在空通道首次落盘时幂等写入 `book-<space>/manifest.json`，内容恒定为 `{"version":2,"streams":[],"checkpoint":null}`。多端并发写入同一常量内容完全幂等。
- **旧端遇新通道**：`v0.12.0` 等 v1 客户端解析 `version == 2` 时立即报 `sync-channel.manifest-version-newer` 并拒绝对账/写入，阻断静默分脑。
- **新端遇旧通道**：若 `manifests/` 为空但存在 `version == 1` 的 `manifest.json`，显式报码化错误 `sync-channel.manifest-version-legacy`（提示升级或重建通道）。
- **不做 v1 双读或自动迁移**：沿用 ADR-0151 无存量用户定性，不背长期脆弱的双读兼容逻辑。

### 5. `probe_connection` 纳入 `ListBucket` 权限探针

路线 B 新增 `s3:ListBucket` 权限要求（可限定到 `prefix/book-<space>/manifests/*`）。实施票（#2595）须在 `SyncChannel::probe_connection` 中纳入针对 `manifests/` 的只读 `list_prefix` 探针（不写入垃圾对象），在保存通道配置前即时暴露缺少 `ListBucket` 权限并返回 `sync-channel.permission-denied`，错误文案须明确提示检查「读取、写入与列举权限」。本 ADR 仅固化该要求，具体实现由 #2595 承接。

## 备选与否决

### 否决路线 A：单文件 `manifest.json` + S3 `If-Match` 条件写 CAS

OpenLedger 内置 5 家国内预设 S3 厂商（阿里云 OSS、腾讯云 COS、华为云 OBS、火山引擎 TOS、七牛云 Kodo，见 `packages/utils` 的 `s3-vendors` 预设表，当前均 `verified: false`）。路线 A 在目标厂商面上无解：

| 厂商 | `PutObject` 条件写 `If-Match` 支持情况 | 一手/官方依据 |
|---|---|---|
| AWS S3（对照基线） | 2024-08 仅上线 `If-None-Match: *`，2024-11 才扩充 `PutObject` / `CompleteMultipartUpload` 的 `If-Match`（冲突返回 `412 PreconditionFailed` 或 `409 ConditionalRequestConflict`） | [Amazon S3 Conditional Writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) |
| 阿里云 OSS（预设首位） | **明确不支持**：携带 `If-Match` / `If-None-Match` / `If-Modified-Since` / `If-Unmodified-Since` 直接返回 HTTP 400 `NotImplemented`（原生仅提供创建防覆盖头 `x-oss-forbid-overwrite`，非 ETag CAS） | 阿里云 OSS 官方文档《PutObject上传指定条件参数报NotImplemented错误的解决方法》（`help.aliyun.com`，内部错误编号 `0017-00000245`） |
| 华为云 OBS / 七牛云 Kodo / 腾讯云 COS | 公开官方资料显示 `If-Match` 主要覆盖 `GetObject` / `CopyObject`，S3 兼容 `PutObject If-Match` 不支持、未承诺或可能被网关静默忽略（注：COS / 火山引擎 TOS / Kodo 近期灰度状态未经真桶实测，但阿里云 OSS 的 400 `NotImplemented` 已构成硬阻塞） | 各厂商 S3 兼容接口公开文档（待 `real_bucket_acceptance` 复核） |

由此带来无解二选一：遇 `NotImplemented` 若降级为无条件写，国内主流用户仍暴露在 Probe 3 永久丢数据风险下（静默忽略 `If-Match` 的网关更造成虚假安全感）；若硬拒绝同步，则直接排除预设首位阿里云 OSS。同时，路线 A 也无法自动消除并发发布 `cp-000001.enc` 的对象键碰撞。

### 附带否决 `ListObjectsV2`（`list-type=2`）

华为云 OBS 官方支持文档明确说明 OBS **不支持 `ListObjectsV2`（`list-type=2`）协议**，仅支持 `ListObjects` V1（`GET /?prefix=...&marker=...`，见 [OBS ListObjects API 参考](https://support.huaweicloud.com/intl/en-us/api-obs/obs_04_0036.html)）。而 `ListObjects` V1 被 AWS S3、阿里云 OSS、腾讯云 COS、华为云 OBS、火山引擎 TOS、七牛云 Kodo、Cloudflare R2 与 MinIO 广泛兼容。

### 其余否决方案

- **路线 C-1（不可变增量事件文件）**：个人账本运行数月即可累积数千碎片，抬高分页列举与 `GetObject` 成本，且最终仍被迫设计压缩/GC 并发协议，否决。
- **路线 C-2（分片 + `If-Match` 混合双保险）**：跨端已无共享写键，同端已有进程内门锁串行化；叠加 `If-Match` 零收益却重引入阿里云 OSS 400 兼容性雷区，否决。
- **v1 → v2 双读与自动迁移**：违背 ADR-0151 无存量用户定性，增加分脑与长期维护负担，否决。

## 后果、关联 ADR 与验收映射

### 迁移与兼容边界

- **零 SQLite migration**：不修改主库或 `sync.db` 任何表结构，不触碰已发布 AI API 契约。
- **回滚与发布记录**：通道路径 `manifests/*` 与 `checkpoint/<device_id>/*` 独立于 v1，发布前若需回滚清理测试桶即可无损退回；实施合入时在 `CHANGELOG.md` 的 `Unreleased` 登记清单格式 v1 → v2 变更说明。

### 与既有 ADR 的关系

- **ADR-0091**：真正兑现「谁产生谁写、他端只读」单写者原则，并将通道「无列举」边界修订为仅在 `manifests/` 前缀使用 `ListObjects` V1 列举聚合（已同步修订 `docs/contexts/CONTEXT-sync.md`）。
- **ADR-0139**：修订单文件清单载体与检查点对象键命名（按发布者隔离），保留 `sync.db` 闭集、通道段永不删除与保守安全水位契约。
- **ADR-0112（后端分层）**：`Transport::list_prefix`、分片读写、单调聚合与写侧防回退全部收敛在 `sync-engine`；壳层 `commands::sync_channel` 仅负责编排入口、错误码透传与触发测试连接，不引入新的业务规则或反向依赖。
- **ADR-0151（时钟解耦与无兼容定性）**：本决策与 `lww_clock` 全序及 `sync_subject_stamps` 正交，不改变流序号与全序裁决；沿用其「无存量用户、不背向后兼容」定性。
- **ADR-0120（轮次网络 I/O 出锁）**：`list_prefix` 与分片读取均在锁外执行，维持用户无感知迟滞。

### 残余风险

- **预设厂商真桶实测缺口**：5 家国内预设厂商目前均为 `verified: false`，`ListObjects` V1 的 `NextMarker` 省略、`EncodingType` 与空桶 XML 细节须在 #2595 落地后通过 `real_bucket_acceptance` 逐家真桶验证。
- **极简 IAM 权限变更**：只授 `GetObject` + `PutObject` 的存量桶策略须补 `s3:ListBucket`（限定 `prefix/book-<space>/manifests/*`），由 `probe_connection` 在配置保存前暴露。
- **跨物理机克隆同一 `device_id`**：手动复制 `sync.db` 到两机并发运行仍会写同一分片，但该场景本就违反 ADR-0091 设备唯一身份前提（CAS 亦无法解决其段文件碰撞）。
- **互不支配检查点切换瞬间**：离线设备 C 产生大量本地 op 后先发检查点再同步时，`best_checkpoint` 可能切到 C，使新端引导后需额外拉取少量差量段；因 S3 段永不删除，绝不丢数据。

### 验收映射（实施票 #2595 承接，本 ADR 票零代码改动）

1. **三探针翻转为「不丢失」断言（底线）**：
   - `probe_manifest_lost_update_drops_peer_stream_and_positions` → 断言双端 `stream` 条目与 `applied_positions` 俱全；
   - `probe_manifest_lost_update_drops_checkpoint_pointer` → 断言检查点指针仍为 `Some`；
   - `probe_manifest_lost_update_with_truncation_loses_op_for_new_device` → 断言截断后新设备 D 完整收到 `t1` 且四端快照一致。
2. **新增负向与并发验收**：
   - `probe_connection` 缺失 `ListBucket` 权限即报 `sync-channel.permission-denied`（删除列举探针即红）；
   - `ListObjects` V1 覆盖 PathStyle / VirtualHost / 多页翻页 / 前缀隔离与模拟 COS 漏新建键经已知对端 `read_file` 直读补洞；
   - 双端并发发布 `gen=1` 检查点不碰撞对象键；
   - 滞后设备发布检查点不回退 `best_checkpoint` 与水位，同端并发 `run_round` 与 `upload_checkpoint` 不互覆分片；
   - v1 客户端读 v2 哨兵报 `sync-channel.manifest-version-newer`，v2 客户端遇纯 v1 清单报 `sync-channel.manifest-version-legacy`。
