use rusqlite::Connection;

use ledger_infra::db::{DbReadHandle, DbWriteHandle};
use ledger_infra::error::Result;

pub async fn read_entry<T, F>(span: &'static str, db: DbReadHandle, f: F) -> Result<T>
where
    T: Send + 'static,
    F: FnOnce(&Connection) -> Result<T> + Send + 'static,
{
    db.run(span, f).await
}

pub async fn read_entry_on_write<T, F>(span: &'static str, db: DbWriteHandle, f: F) -> Result<T>
where
    T: Send + 'static,
    F: FnOnce(&Connection) -> Result<T> + Send + 'static,
{
    db.run_raw(span, f).await
}

#[cfg(test)]
mod tests {
    use ledger_infra::db::DbState;
    use ledger_infra::error::AppError;
    use std::sync::{Arc, Mutex};
    use tauri_app_lib::test_support::open;

    use super::*;

    fn fixture() -> DbState {
        let conn = Arc::new(Mutex::new(open()));
        DbState {
            conn: Arc::clone(&conn),
            read_conn: conn,
        }
    }

    #[test]
    fn poisoned_lock_maps_to_db_error() {
        let state = fixture();
        let poisoner = state.conn.clone();
        let _ = std::thread::spawn(move || {
            let _guard = poisoner.lock().expect("锁应可获取");
            panic!("持锁 panic 使互斥体中毒");
        })
        .join();
        assert!(state.conn.lock().is_err(), "互斥体应已中毒");

        let err = tauri::async_runtime::block_on(read_entry::<(), _>(
            "test",
            state.read_handle(),
            move |_conn| Ok(()),
        ))
        .unwrap_err();
        assert!(
            matches!(err, AppError::Db(_)),
            "锁中毒应归一化为 AppError::Db，实际 {err:?}"
        );
    }
}
