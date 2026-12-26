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
