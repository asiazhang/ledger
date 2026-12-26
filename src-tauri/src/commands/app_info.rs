pub use ledger_app_core::app_info::AppBuildInfo;

#[tauri::command]
pub fn app_build_info() -> AppBuildInfo {
    ledger_app_core::app_info::app_build_info()
}
