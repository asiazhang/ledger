#![allow(clippy::unreachable)]

use tauri::{AppHandle, Runtime, State};

use crate::shell_support::read_entry::read_entry;
use crate::shell_support::write_entry::{Outcome, write_entry};
use ledger_infra::db::DbState;
use ledger_infra::error::Result;
use ledger_infra::signals::WriteOp;
use ledger_pension::{
    self as pension_domain, PensionEstimate, PensionProfile, PensionProfileInput,
    PensionProfileSnapshot,
};

#[tauri::command]
pub async fn get_pension_profile(db: State<'_, DbState>) -> Result<PensionProfileSnapshot> {
    let conn = db.read_handle();
    read_entry(
        "get_pension_profile",
        conn,
        pension_domain::get_pension_profile_snapshot,
    )
    .await
}

#[tauri::command]
pub async fn estimate_pension(
    db: State<'_, DbState>,
    input: PensionProfileInput,
) -> Result<PensionEstimate> {
    let conn = db.read_handle();
    let today = chrono::Local::now().date_naive();
    read_entry("estimate_pension", conn, move |conn| {
        pension_domain::estimate_pension(conn, &input, today)
    })
    .await
}

#[tauri::command]
pub async fn save_pension_profile<R: Runtime>(
    db: State<'_, DbState>,
    app: AppHandle<R>,
    input: PensionProfileInput,
) -> Result<PensionProfile> {
    let conn = db.write_handle();
    write_entry(
        "save_pension_profile",
        conn,
        Some(&ledger_tauri_adapter::TauriEmitter(app.clone())),
        WriteOp::SavePensionProfile,
        move |conn| pension_domain::save_pension_profile(conn, &input).map(Outcome::Silent),
    )
    .await
}
