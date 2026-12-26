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

pub use ledger_accounts;
pub use ledger_app_core::api_server;
pub use ledger_app_core::gates::{BOOT_FAILURE_ALLOWED_COMMANDS, LOCKED_ALLOWED_COMMANDS};
pub use ledger_backup;
pub use ledger_budget;
pub use ledger_categories;
pub use ledger_currencies;
pub use ledger_dashboard;
pub use ledger_investment;
pub use ledger_item;
pub use ledger_loan;
pub use ledger_market_sync;
pub use ledger_merchants;
pub use ledger_physical_asset;
pub use ledger_policy;
pub use ledger_reports;
pub use ledger_scheduled;
pub use ledger_sync_engine;
pub use ledger_transaction;
pub mod app_update;
#[cfg(test)]
mod blocking_client_guard;
pub mod commands;
pub mod cross_book_summary;
#[cfg(test)]
mod db_slot_guard;
pub mod shell_support;
#[cfg(test)]
mod signals_cross_check;
#[cfg(test)]
mod sync_trigger_guard;
#[cfg(any(test, feature = "test-utils"))]
#[doc(hidden)]
pub mod test_support;
pub mod transaction_wiring;
#[cfg(test)]
mod webkit_render_env_guard;

use crate::shell_support::redact::redact_passphrase_payload;
use ledger_infra::db;
use tauri::Manager;
use tauri::ipc::Invoke;
#[cfg(desktop)]
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

use crate::commands::boot::{boot_sequence, recover_boot_failure};
use ledger_infra::db::boot::BootFailureGate;
use ledger_infra::db::encryption::EncryptionGate;

include!(concat!(env!("OUT_DIR"), "/commands_registry.rs"));

pub(crate) fn start_background_services<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    ledger_tauri_adapter::start_scheduler(app);
    ledger_tauri_adapter::start_triggers(app);
    ledger_tauri_adapter::start_history_backfill(app);
    ledger_tauri_adapter::start_daily_price_refresh(app);
    ledger_tauri_adapter::start_daily_fx_sync(app);
    crate::app_update::start_auto_update_check(app);
}

fn try_init_database(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    tracing::info!("开始初始化数据库");
    match boot_sequence(app) {
        Ok(phase) => {
            tracing::info!(phase = phase.as_str(), "启动引导序列完成");
            Ok(())
        }
        Err(e) => {
            recover_boot_failure(app, &e)?;
            Ok(())
        }
    }
}

#[cfg(not(test))]
fn app_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

#[cfg(test)]
fn app_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!(test = true)
}

#[cfg(desktop)]
fn focus_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(all(target_os = "linux", not(target_os = "android")))]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        // SAFETY（Rust 2024 起 set_var 为 unsafe）：run() 由 main() 同步首调，
        unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") };
    }
    let gate = EncryptionGate::new(false);
    let ipc_gate = gate.clone();
    let boot_gate = BootFailureGate::new();
    let ipc_boot_gate = boot_gate.clone();
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        focus_main_window(app);
    }));
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_window_state::Builder::default().build());
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    #[allow(clippy::expect_used)]
    builder
        .setup(move |app| {
            let api_token = api_server::ApiToken::new(api_server::generate_api_token());
            app.manage(api_token.clone());
            let api_server_state = api_server::ApiServerState::default();
            app.manage(api_server_state.clone());
            shell_support::logger::init(app.handle());
            ledger_app_core::hooks::bootstrap_runtime_hooks();
            app.manage(commands::window_close::WindowCloseApproved::default());
            app.manage(gate.clone());
            app.manage(boot_gate.clone());
            app.manage(app_update::AutoUpdateSwitch::default());
            #[cfg(desktop)]
            app.manage(app_update::DownloadedUpdate::default());
            try_init_database(app.handle()).map_err(|e| {
                #[cfg(desktop)]
                app.dialog()
                    .message(format!("数据库初始化失败：\n\n{e}"))
                    .title("启动失败")
                    .kind(MessageDialogKind::Error)
                    .blocking_show();
                #[cfg(mobile)]
                tracing::error!(error = %e, "数据库初始化失败，带错误退出");
                std::process::exit(1);
            })?;
            let locked = app.state::<EncryptionGate>().is_locked();
            let boot_failed = app.state::<BootFailureGate>().is_failed();
            #[cfg(desktop)]
            {
                let status_app = app.handle().clone();
                let emitter: std::sync::Arc<dyn ledger_infra::events::SignalEmitter> =
                    std::sync::Arc::new(ledger_tauri_adapter::TauriEmitter(app.handle().clone()));
                api_server::start_http_server_with(
                    app.state::<db::DbState>().conn.clone(),
                    app.state::<db::DbState>().read_conn.clone(),
                    EncryptionGate::clone(&app.state::<EncryptionGate>()),
                    BootFailureGate::clone(&app.state::<BootFailureGate>()),
                    api_token,
                    api_server_state,
                    emitter,
                    move |payload| {
                        use tauri::Emitter;
                        let handle = status_app.clone();
                        ledger_tauri_adapter::post_emit_with(&status_app, move || {
                            let _ = handle.emit(api_server::API_SERVER_STATUS_EVENT, payload);
                        });
                    },
                );
            }
            if !locked && !boot_failed {
                start_background_services(app.handle());
            }
            ledger_tauri_adapter::init_event_sink(app.handle());
            Ok(())
        })
        .invoke_handler(logged_invoke_handler(
            ipc_gate,
            ipc_boot_gate,
            tauri_commands_handler(),
        ))
        .build(app_context())
        .expect("error while building tauri application")
        .run(|app, event| match event {
            tauri::RunEvent::Exit => {
                ledger_tauri_adapter::flush_pending_write_round(app);
                ledger_tauri_adapter::exit_fallback(app);
            }
            #[cfg(desktop)]
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::CloseRequested { api, .. },
                ..
            } => {
                use tauri::Emitter;
                let approved = app
                    .try_state::<commands::window_close::WindowCloseApproved>()
                    .map(|state| state.is_approved())
                    .unwrap_or(false);
                if !approved {
                    api.prevent_close();
                    let _ = app.emit_to(
                        &label,
                        commands::window_close::WINDOW_CLOSE_REQUESTED_EVENT,
                        (),
                    );
                }
            }
            _ => {}
        });
}

fn logged_invoke_handler(
    gate: EncryptionGate,
    boot_gate: BootFailureGate,
    handler: impl Fn(Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
) -> impl Fn(Invoke<tauri::Wry>) -> bool + Send + Sync + 'static {
    move |invoke: Invoke<tauri::Wry>| {
        let cmd = invoke.message.command().to_string();
        if let Err(err) = ledger_app_core::gates::check_command_gate(&cmd, &gate, &boot_gate) {
            if boot_gate.is_failed() {
                tracing::warn!(command = %cmd, "启动失败期间拒绝 IPC 调用");
            } else {
                tracing::warn!(command = %cmd, "应用锁定期间拒绝 IPC 调用");
            }
            invoke.resolver.reject(err);
            return true;
        }
        let payload = invoke.message.payload();
        let id_hint = match payload {
            tauri::ipc::InvokeBody::Json(value) => {
                let id_hint = extract_resource_id(value);
                tracing::info!(command = %cmd, %id_hint, "IPC 调用");
                tracing::debug!(command = %cmd, payload = %redact_passphrase_payload(value), "IPC 参数");
                id_hint
            }
            _ => {
                tracing::info!(command = %cmd, "IPC 调用");
                String::new()
            }
        };
        let span = tracing::info_span!("command", command = %cmd, %id_hint);
        let _entered = span.enter();
        handler(invoke)
    }
}

fn extract_resource_id(payload: &serde_json::Value) -> String {
    if let serde_json::Value::Object(map) = payload {
        for key in ["id", "account_id", "category_id", "occurrence_id"] {
            if let Some(val) = map.get(key) {
                if let Some(s) = val.as_str() {
                    if s.len() > 8 {
                        return format!("{}…", &s[..8]);
                    }
                    return s.to_string();
                }
                if let Some(n) = val.as_i64() {
                    return n.to_string();
                }
            }
        }
        if let Some(input) = map.get("input") {
            return extract_resource_id(input);
        }
    }
    String::new()
}

#[cfg(test)]
mod single_instance_guard_tests {
    #[test]
    fn single_instance_plugin_is_first_and_desktop_gated() {
        let src = crate::test_support::scan::mask_non_code(include_str!("lib.rs"));
        let single_at = src
            .find(".plugin(tauri_plugin_single_instance::init(")
            .expect("must register tauri_plugin_single_instance");
        let first_plugin_at = src.find(".plugin(").expect("must register plugins");
        assert_eq!(
            single_at, first_plugin_at,
            "tauri_plugin_single_instance must be the very first plugin"
        );
        let cfg_at = src[..single_at]
            .rfind("#[cfg(desktop)]")
            .expect("tauri_plugin_single_instance must be gated by #[cfg(desktop)]");
        assert!(
            single_at - cfg_at < 80,
            "#[cfg(desktop)] must directly gate tauri_plugin_single_instance"
        );
        assert!(
            src.contains("focus_main_window(app)"),
            "single-instance callback must focus the existing main window"
        );
        assert!(
            crate::LOCKED_ALLOWED_COMMANDS.contains(&"get_api_server_status"),
            "get_api_server_status must be allowed while locked"
        );
    }

    #[test]
    fn api_token_generated_before_server_start() {
        let lib_rs = crate::test_support::scan::mask_non_code(include_str!("lib.rs"));
        let generate_at = lib_rs.find("generate_api_token()").expect("应生成令牌");
        let manage_at = lib_rs.find("app.manage(api_token.clone())");
        assert!(
            manage_at.is_some() && manage_at.unwrap() > generate_at,
            "生成后应注册为 Tauri 状态供 get_ai_prompt 读取"
        );
        let serve_at = lib_rs
            .find("start_http_server_with(")
            .expect("应启动 HTTP 服务");
        assert!(generate_at < serve_at, "令牌生成点须在 HTTP 服务启动之前");
    }

    #[test]
    fn api_server_router_and_quote_seams_stay_clean() {
        let router_src = crate::test_support::scan::mask_non_code(include_str!(
            "../crates/app-core/src/api_server/router.rs"
        ));
        let prod = &router_src[..router_src.find("#[cfg(test)]").unwrap_or(router_src.len())];
        assert!(!prod.contains(".expect("));
        assert!(!prod.contains(".unwrap("));

        let funds = crate::test_support::scan::mask_non_code(include_str!(
            "../crates/app-core/src/api_server/handlers/funds.rs"
        ));
        let stocks = crate::test_support::scan::mask_non_code(include_str!(
            "../crates/app-core/src/api_server/handlers/stocks.rs"
        ));
        assert!(!funds.contains("spawn_blocking"));
        assert!(!stocks.contains("spawn_blocking"));
        assert_eq!(funds.matches("fetch_fund_quote_production(").count(), 1);
        assert_eq!(stocks.matches("fetch_stock_quote_production(").count(), 1);
    }

    #[tokio::test]
    async fn api_server_reports_failed_and_locked_and_unlocked_states() {
        use crate::api_server::{
            ApiServerRunState, ApiServerState, ApiState, ApiToken, serve_on_addr,
        };
        use ledger_infra::db::boot::BootFailureGate;
        use ledger_infra::db::encryption::EncryptionGate;
        use std::sync::{Arc, Mutex};

        let make_state = |locked: bool| {
            let conn = Arc::new(Mutex::new(crate::test_support::open()));
            ApiState {
                read_conn: Arc::clone(&conn),
                conn,
                emitter: None,
                fund_fetch: None,
                stock_fetch: None,
                lock_gate: EncryptionGate::new(locked),
                boot_gate: BootFailureGate::new(),
                auth_token: ApiToken::new("test-token".to_string()),
            }
        };

        let occupied = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = occupied.local_addr().unwrap().to_string();
        let server_state = ApiServerState::new();
        let emitted = Arc::new(Mutex::new(Vec::new()));
        let emitted_clone = Arc::clone(&emitted);
        serve_on_addr(
            &addr,
            make_state(false),
            server_state.clone(),
            move |status| {
                emitted_clone.lock().unwrap().push(status);
            },
        )
        .await;
        assert!(matches!(
            server_state.get(),
            ApiServerRunState::Failed { .. }
        ));
        assert_eq!(emitted.lock().unwrap().len(), 1);
        drop(occupied);

        for locked in [true, false] {
            let probe = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = probe.local_addr().unwrap().to_string();
            drop(probe);
            let server_state = ApiServerState::new();
            let (tx, rx) = tokio::sync::oneshot::channel();
            let tx = Arc::new(Mutex::new(Some(tx)));
            let handle = tokio::spawn({
                let addr = addr.clone();
                let server_state = server_state.clone();
                async move {
                    serve_on_addr(&addr, make_state(locked), server_state, move |status| {
                        if let Some(sender) = tx.lock().unwrap().take() {
                            let _ = sender.send(status);
                        }
                    })
                    .await;
                }
            });
            let status = tokio::time::timeout(std::time::Duration::from_secs(2), rx)
                .await
                .unwrap()
                .unwrap();
            handle.abort();
            assert_eq!(status.run_state, ApiServerRunState::Running);
            assert_eq!(status.locked, locked);
        }
    }
}
