#![cfg_attr(
    test,
    allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::todo,
        clippy::unimplemented,
        clippy::unreachable
    )
)]

use std::sync::Arc;

use ledger_app_core::runtime::{AppPaths, AppRuntime};
use ledger_infra::db;
use ledger_infra::events::{EventSink, SignalEmitter};
use ledger_infra::test_utils::{
    FOREIGN_RESERVED_BYTES, read_reserved_byte, write_foreign_form_plaintext_db,
};
use ledger_integration_test_support::{ScratchDir, isolate_home};
use ledger_market_sync::{BackfillProgressEmitter, ProgressEmitter, SyncProgress};

struct NoopSink;

impl SignalEmitter for NoopSink {
    fn post(&self, _event: &'static str) {}
}

impl EventSink for NoopSink {
    fn emit_usize(&self, _event: &'static str, _payload: usize) {}
}

impl ProgressEmitter for NoopSink {
    fn emit_progress(&self, _progress: SyncProgress) {}
}

impl BackfillProgressEmitter for NoopSink {
    fn emit_backfill_progress(&self, _progress: SyncProgress) {}
}

fn new_runtime(tag: &str) -> (Arc<AppRuntime>, ScratchDir) {
    ledger_accounts::balance::install_balance_refresh_hook();
    ledger_app_core::hooks::install_transaction_wiring();
    let dir = ScratchDir::new(tag);
    let sink = Arc::new(NoopSink);
    let rt = Arc::new(AppRuntime::new(
        AppPaths {
            default_data_dir: dir.path().to_path_buf(),
            log_dir: dir.join("logs"),
        },
        env!("CARGO_PKG_VERSION"),
        sink.clone(),
        sink.clone(),
        sink,
    ));
    (rt, dir)
}

#[tokio::test(flavor = "multi_thread")]
async fn boot_normalizes_foreign_form_plaintext_ledger() {
    isolate_home();
    let (rt, dir) = new_runtime("boot-normalize-it");
    let db_path = dir.join(db::data_location::DB_FILE_NAME);
    write_foreign_form_plaintext_db(&db_path, 3);
    assert_eq!(
        read_reserved_byte(&db_path),
        FOREIGN_RESERVED_BYTES,
        "前置：库文件应是外来形态（保留字节 12）"
    );

    rt.restart().await.expect("原位重引导应成功");

    let status = rt.get_boot_status();
    assert_eq!(status.phase, "ready", "归一化后应落到主界面相位");
    assert_eq!(status.error_code, None);
    assert_eq!(
        read_reserved_byte(&db_path),
        0,
        "启动归一化应把库文件的每页保留字节归零（删除该接线即在此变红）"
    );
    let state = rt.db_state().expect("数据库状态应已初始化");
    {
        let conn = state.conn.lock().unwrap();
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM fixture_probe", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 3, "归一化后的库存应完整保留夹具数据");
    }
    let snapshot = dir.join("snapshot.db");
    {
        let conn = db::open_connection(&db_path).unwrap();
        conn.execute_batch(&format!("VACUUM INTO '{}'", snapshot.display()))
            .expect("归一化后的库应能产出快照（备份可用）");
    }
    assert_eq!(
        read_reserved_byte(&snapshot),
        0,
        "备份产物应是干净形态，不把污染传给下一份库"
    );
}
