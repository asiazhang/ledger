use std::future::Future;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use rusqlite::Connection;

use ledger_infra::db::DbWriteHandle;
use ledger_infra::db::{probe_lock_hold, run_db};
use ledger_infra::error::{AppError, Result};
use ledger_infra::events::SignalEmitter;
use ledger_infra::signals::{WriteEvidence, WriteOp, emit_for};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome<T> {
    Silent(T),
    Evidenced(T, WriteEvidence),
}

pub async fn write_entry<T, F>(
    span: &'static str,
    db: DbWriteHandle,
    emitter: Option<&dyn SignalEmitter>,
    op: WriteOp,
    f: F,
) -> Result<T>
where
    T: Send + 'static,
    F: FnOnce(&Connection) -> Result<Outcome<T>> + Send + 'static,
{
    let (value, evidence) = db
        .run(span, move |conn| match f(conn)? {
            Outcome::Silent(value) => Ok((value, WriteEvidence::None)),
            Outcome::Evidenced(value, evidence) => Ok((value, evidence)),
        })
        .await?;
    if let Some(emitter) = emitter {
        emit_for(emitter, op, evidence);
    }
    Ok(value)
}

pub struct SegmentLock<'a> {
    conn: &'a Arc<Mutex<Connection>>,
}

impl<'a> SegmentLock<'a> {
    pub fn new(db: &'a DbWriteHandle) -> SegmentLock<'a> {
        SegmentLock {
            conn: db.write_slot(),
        }
    }

    pub fn with_connection<R, F>(&self, use_connection: F) -> Result<R>
    where
        F: FnOnce(&Connection) -> Result<R>,
    {
        let hold_started = Instant::now();
        let conn = self.conn.lock().map_err(|e| AppError::Db(e.to_string()))?;
        let result = use_connection(&conn);
        probe_lock_hold(hold_started.elapsed());
        result
    }
}

#[derive(Debug)]
pub struct SegmentedFailure {
    pub error: AppError,
    pub evidence: WriteEvidence,
}

impl From<AppError> for SegmentedFailure {
    fn from(error: AppError) -> Self {
        Self {
            error,
            evidence: WriteEvidence::None,
        }
    }
}

fn segmented_normalize<T>(
    result: std::result::Result<Outcome<T>, SegmentedFailure>,
) -> (Result<T>, WriteEvidence) {
    match result {
        Ok(Outcome::Silent(value)) => (Ok(value), WriteEvidence::None),
        Ok(Outcome::Evidenced(value, evidence)) => (Ok(value), evidence),
        Err(failure) => (Err(failure.error), failure.evidence),
    }
}

fn segmented_needs_dirty_job<T>(result: &Result<T>, evidence: &WriteEvidence) -> bool {
    result.is_ok() || evidence.price_written()
}

fn segmented_emit_after_verdict(
    emitter: Option<&dyn SignalEmitter>,
    op: WriteOp,
    evidence: WriteEvidence,
) {
    if let Some(emitter) = emitter {
        emit_for(emitter, op, evidence);
    }
}

pub async fn write_entry_segmented<T, F>(
    span: &'static str,
    db: DbWriteHandle,
    emitter: Option<&dyn SignalEmitter>,
    op: WriteOp,
    f: F,
) -> Result<T>
where
    T: Send + 'static,
    F: FnOnce(&SegmentLock<'_>) -> std::result::Result<Outcome<T>, SegmentedFailure>
        + Send
        + 'static,
{
    let (result, evidence) = run_db(span, move || {
        let lock = SegmentLock::new(&db);
        let (result, evidence) = segmented_normalize(f(&lock));
        if segmented_needs_dirty_job(&result, &evidence) {
            db.run_blocking(span, |_| Ok(()))?;
        }
        Ok((result, evidence))
    })
    .await?;
    segmented_emit_after_verdict(emitter, op, evidence);
    result
}

pub async fn write_entry_segmented_async<T, Fut>(
    span: &'static str,
    db: DbWriteHandle,
    emitter: Option<&dyn SignalEmitter>,
    op: WriteOp,
    f: Fut,
) -> Result<T>
where
    Fut: Future<Output = std::result::Result<Outcome<T>, SegmentedFailure>> + Send,
{
    let (result, evidence) = segmented_normalize(f.await);
    if segmented_needs_dirty_job(&result, &evidence) {
        db.run(span, |_| Ok(())).await?;
    }
    segmented_emit_after_verdict(emitter, op, evidence);
    result
}
