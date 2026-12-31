use std::path::Path;

use rusqlite::Connection;

use ledger_infra::db;
use ledger_infra::db::tx_scope::ensure_transaction;
use ledger_infra::error::{AppError, Result};
use ledger_infra::fs_util;
use ledger_infra::settings::{self, SettingKey};
use ledger_sync_protocol::{device, dirty, position, stamps};

use crate::channel::ChannelLayout;
use crate::checkpoint::{
    BootstrapConnSegments, BootstrapOutcome, SNAP_ALIAS, attach_snapshot, library_has_user_data,
    read_snapshot_version, rebuild_main_from_snapshot, temp_snapshot_path,
};
use crate::transport::Transport;

use super::channel::{RowCheckpointShard, download_latest_row_checkpoint};

pub fn row_sync_bootstrap_preflight(conn: &Connection) -> Result<()> {
    for (table, empty) in [
        ("sync_peer_positions", position::is_empty(conn)?),
        ("sync_dirty", dirty::is_empty(conn)?),
        ("sync_row_stamps", stamps::is_empty(conn)?),
    ] {
        if !empty {
            return Err(AppError::codedp(
                "sync-engine.bootstrap-not-fresh",
                format!("本机已参与同步（{table} 非空），拒绝整库引导以免覆盖既有同步状态"),
                &[table],
            ));
        }
    }
    if library_has_user_data(conn)? {
        return Err(AppError::coded(
            "sync-channel.bootstrap-library-not-empty",
            "本机已有账本数据，不能从通道引导（引导将以快照整库替换本机账本）；请改用备份恢复合并数据，或在本机是全新空账本时重试",
        ));
    }
    Ok(())
}

pub fn bootstrap_row_sync_from_channel<S: BootstrapConnSegments>(
    segments: &S,
    db_path: &Path,
    transport: &dyn Transport,
    layout: &ChannelLayout,
    passphrase: Option<&str>,
) -> Result<BootstrapOutcome> {
    segments.with_conn(|conn| row_sync_bootstrap_preflight(conn))?;
    let passphrase = passphrase
        .filter(|p| !p.is_empty())
        .ok_or_else(|| AppError::coded("sync-channel.passphrase-required", "请输入同步口令"))?;
    let (shard, raw_sqlite) = download_latest_row_checkpoint(transport, layout, passphrase)?;
    segments.with_conn(|conn| {
        bootstrap_apply_row_snapshot(conn, db_path, &shard, &raw_sqlite, passphrase)
    })
}

struct OwnSyncIdentity {
    device_id: String,
    next_seq: i64,
    lww_clock: i64,
}

struct PreparedBootstrap {
    reencrypted: bool,
    identity: OwnSyncIdentity,
}

fn bootstrap_apply_row_snapshot(
    conn: &mut Connection,
    db_path: &Path,
    shard: &RowCheckpointShard,
    raw_sqlite: &[u8],
    passphrase: &str,
) -> Result<BootstrapOutcome> {
    row_sync_bootstrap_preflight(conn)?;
    let snapshot_path = temp_snapshot_path("row-restore");
    std::fs::write(&snapshot_path, raw_sqlite)?;
    let result = (|| -> Result<PreparedBootstrap> {
        let local_encrypted =
            db::encryption::probe_file_kind(db_path)? == db::encryption::DbFileKind::Encrypted;
        let snapshot_encrypted = db::encryption::probe_file_kind(&snapshot_path)?
            == db::encryption::DbFileKind::Encrypted;
        if snapshot_encrypted && local_encrypted {
            if db::encryption::verify_source_passphrase(db_path, passphrase).is_err() {
                return Err(AppError::coded(
                    "sync-channel.bootstrap-passphrase-mismatch",
                    "输入的主口令与本机主口令不一致：密文库引导须以本机主口令进行（通道上的快照以同一主口令封包）",
                ));
            }
        } else if !snapshot_encrypted && local_encrypted {
            return Err(AppError::coded(
                "sync-channel.bootstrap-form-mismatch",
                "通道上的检查点为明文，本机为密文库：请先在设置中关闭加密，或让来源端开启加密后重新发布检查点",
            ));
        }
        let reencrypted = snapshot_encrypted && !local_encrypted;
        attach_snapshot(conn, SNAP_ALIAS, &snapshot_path, Some(passphrase))?;
        let rebuild = (|| -> Result<OwnSyncIdentity> {
            let snapshot_version = read_snapshot_version(conn)?;
            let local_version = db::schema_version(conn)?;
            if snapshot_version > local_version {
                return Err(AppError::codedp(
                    "sync-engine.checkpoint-schema-newer",
                    format!(
                        "检查点快照来自更高版本的应用（快照 schema v{snapshot_version} > 当前 v{local_version}），请升级应用后再引导"
                    ),
                    &[
                        snapshot_version.to_string().as_str(),
                        local_version.to_string().as_str(),
                    ],
                ));
            }
            let identity = OwnSyncIdentity {
                device_id: device::device_id(conn)?,
                next_seq: device::current_next_seq(conn)?,
                lww_clock: device::current_lww_clock(conn)?,
            };
            rebuild_main_from_snapshot(conn, snapshot_version)?;
            Ok(identity)
        })();
        let detach = conn.execute(&format!("DETACH DATABASE {SNAP_ALIAS}"), []);
        let identity = rebuild?;
        detach?;
        Ok(PreparedBootstrap {
            reencrypted,
            identity,
        })
    })();
    fs_util::cleanup(&snapshot_path);
    let prepared = result?;

    db::init_db(&mut *conn)?;
    db::check_integrity(conn)?;
    ensure_transaction(conn, || {
        device::reseed_after_bootstrap(
            conn,
            &prepared.identity.device_id,
            prepared.identity.next_seq,
            prepared.identity.lww_clock,
        )?;
        dirty::clear_all(conn)?;
        settings::clear(conn, SettingKey::SyncLastSyncAt)?;
        Ok(())
    })?;
    if prepared.reencrypted {
        db::encryption::enable_encryption_for_file(db_path, passphrase)?;
    }
    tracing::info!(
        device = %prepared.identity.device_id,
        generation = shard.generation,
        size = shard.size,
        reencrypted = prepared.reencrypted,
        "已从 row_sync v3 检查点完成新端引导"
    );
    Ok(BootstrapOutcome {
        generation: shard.generation,
        size: shard.size,
        reencrypted: prepared.reencrypted,
    })
}
