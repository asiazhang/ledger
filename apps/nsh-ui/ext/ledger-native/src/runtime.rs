use std::path::PathBuf;
use std::sync::Arc;

use ledger_app_core::app_info::app_build_info;
use ledger_app_core::ledger_backup::create_pre_update_backup;
use ledger_app_core::ledger_infra::db::run_db;
use ledger_app_core::ledger_infra::error::AppError;
use ledger_app_core::logger;
use ledger_app_core::runtime::{AppPaths, AppRuntime, BootPhase};
use nsh_core::JsonValue;
use nsh_core::prelude::*;

use crate::support::{
    check_gate, event_bus, finish_json, finish_string, set_runtime, to_js_error, to_json,
    try_runtime,
};

#[module]
pub struct NativeBridge;

#[module]
impl NativeBridge {
    pub fn crate_name() -> String {
        env!("CARGO_PKG_NAME").to_owned()
    }

    pub fn version() -> String {
        env!("CARGO_PKG_VERSION").to_owned()
    }

    pub async fn ping(echo: String) -> String {
        format!("pong:{echo}")
    }
}

#[module]
pub struct LedgerRuntime;

#[module]
impl LedgerRuntime {
    pub fn data_dir() -> Result<String, JsError> {
        if let Some(rt) = try_runtime() {
            return Ok(rt.default_data_dir().to_string_lossy().into_owned());
        }
        let dir = nsh_core::data_dir().ok_or_else(|| {
            to_js_error(AppError::coded(
                "runtime.data-dir-unavailable",
                "无法获取系统持久化数据目录",
            ))
        })?;
        Ok(dir.to_string_lossy().into_owned())
    }

    pub fn log_dir() -> Result<String, JsError> {
        if let Some(dir) = logger::maybe_log_dir() {
            return Ok(dir.to_string_lossy().into_owned());
        }
        let base = nsh_core::data_dir().ok_or_else(|| {
            to_js_error(AppError::coded(
                "runtime.log-dir-unavailable",
                "无法获取日志目录",
            ))
        })?;
        Ok(base.join("logs").to_string_lossy().into_owned())
    }

    pub fn app_build_info() -> Result<JsonValue, JsError> {
        finish_json(Ok(app_build_info()))
    }

    pub async fn bootstrap(
        override_data_dir: Option<String>,
        start_api_server: Option<bool>,
    ) -> Result<JsonValue, JsError> {
        let base_dir = match override_data_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(path) => PathBuf::from(path),
            None => nsh_core::data_dir().ok_or_else(|| {
                to_js_error(AppError::coded(
                    "runtime.data-dir-unavailable",
                    "无法获取系统持久化数据目录（严禁落入 cache_dir）",
                ))
            })?,
        };
        let bus = event_bus();
        let rt = match try_runtime() {
            Some(existing) => existing,
            None => {
                let paths = AppPaths {
                    log_dir: base_dir.join("logs"),
                    default_data_dir: base_dir,
                };
                let created = Arc::new(AppRuntime::new(
                    paths,
                    env!("CARGO_PKG_VERSION"),
                    bus.clone(),
                    bus.clone(),
                    bus.clone(),
                ));
                let init_rt = Arc::clone(&created);
                let phase = run_db("bootstrap", move || init_rt.initialize())
                    .await
                    .map_err(to_js_error)?;
                set_runtime(Arc::clone(&created)).map_err(to_js_error)?;
                if start_api_server.unwrap_or(true) {
                    let status_bus = bus.clone();
                    created.start_api_server(move |status| {
                        status_bus.push_api_server_status(status);
                    });
                }
                if phase == BootPhase::Ready {
                    created.start_core_background_services();
                }
                created
            }
        };
        finish_json(Ok(rt.get_boot_status()))
    }

    pub fn get_boot_status() -> Result<JsonValue, JsError> {
        let rt = check_gate("get_boot_status").map_err(to_js_error)?;
        finish_json(Ok(rt.get_boot_status()))
    }

    pub async fn restart_app() -> Result<JsonValue, JsError> {
        let rt = check_gate("restart_app").map_err(to_js_error)?;
        let phase = rt.restart().await.map_err(to_js_error)?;
        to_json(serde_json::json!({ "phase": phase.as_str() })).map_err(to_js_error)
    }

    pub async fn reset_after_startup_failure() -> Result<String, JsError> {
        let rt = check_gate("reset_after_startup_failure").map_err(to_js_error)?;
        finish_string(rt.reset_after_startup_failure().await)
    }

    pub fn get_ai_prompt() -> Result<String, JsError> {
        let rt = check_gate("get_ai_prompt").map_err(to_js_error)?;
        Ok(rt.assemble_ai_prompt())
    }

    pub fn get_api_server_status() -> Result<JsonValue, JsError> {
        let rt = check_gate("get_api_server_status").map_err(to_js_error)?;
        finish_json(Ok(rt.api_server_state.snapshot(rt.gate.is_locked())))
    }

    pub fn log_frontend_error(message: String) {
        logger::log_frontend_error(&message);
    }

    pub fn latest_event_seq() -> f64 {
        event_bus().latest_seq() as f64
    }

    pub async fn wait_events(
        after_seq: f64,
        timeout_ms: Option<f64>,
    ) -> Result<JsonValue, JsError> {
        let cursor = if after_seq.is_finite() && after_seq >= 0.0 {
            after_seq as u64
        } else {
            0
        };
        let timeout = timeout_ms
            .filter(|v| v.is_finite() && *v >= 0.0)
            .map(|v| v as u64)
            .unwrap_or(15_000);
        let batch = event_bus().wait_events_after(cursor, timeout).await;
        finish_json(Ok(batch))
    }

    pub async fn prepare_exit() -> Result<(), JsError> {
        let Some(rt) = try_runtime() else {
            return Ok(());
        };
        run_db("prepare_exit", move || {
            rt.prepare_exit();
            Ok(())
        })
        .await
        .map_err(to_js_error)
    }

    pub async fn create_pre_update_backup(current_version: String) -> Result<JsonValue, JsError> {
        let rt = check_gate("update.pre-update-backup").map_err(to_js_error)?;
        let db = rt.write_handle().map_err(to_js_error)?;
        let target_dir = rt.effective_db_dir();
        let res = db
            .run_raw("update.pre-update-backup", move |conn| {
                create_pre_update_backup(conn, &target_dir, &current_version)
            })
            .await;
        finish_json(res)
    }

    pub fn set_auto_update_enabled(enabled: bool) -> Result<(), JsError> {
        let rt = check_gate("set_auto_update_enabled").map_err(to_js_error)?;
        rt.set_auto_update_enabled(enabled);
        Ok(())
    }

    pub fn is_auto_update_enabled() -> Result<bool, JsError> {
        let rt = check_gate("is_auto_update_enabled").map_err(to_js_error)?;
        Ok(rt.is_auto_update_enabled())
    }

    pub fn get_update_surface() -> Result<JsonValue, JsError> {
        let _rt = check_gate("get_update_surface").map_err(to_js_error)?;
        let packaged = std::env::var_os("APPIMAGE").is_some();
        finish_json(Ok(serde_json::json!({
            "platform": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "appimage": packaged,
            "managedBy": "nsh/desktop",
        })))
    }
}
