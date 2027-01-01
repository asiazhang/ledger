mod accounts;
mod agent;
mod analytics;
mod demo;
mod investment;
mod planning;
mod records;
mod reference;
mod runtime;
mod support;
mod system;
mod transactions;

use nsh_core::prelude::*;

#[native_module("ledger-native")]
fn native(registry: &mut Registry) {
    registry.module::<runtime::NativeBridge>();
    registry.module::<runtime::LedgerRuntime>();
    registry.module::<agent::LedgerAgent>();
    registry.module::<accounts::LedgerAccounts>();
    registry.module::<reference::LedgerCategories>();
    registry.module::<reference::LedgerMerchants>();
    registry.module::<reference::LedgerCurrencies>();
    registry.module::<transactions::LedgerTransactions>();
    registry.module::<analytics::LedgerDashboard>();
    registry.module::<analytics::LedgerReports>();
    registry.module::<analytics::LedgerBudget>();
    registry.module::<analytics::LedgerSavingsGoal>();
    registry.module::<analytics::LedgerCrossBook>();
    registry.module::<analytics::LedgerFinancialFreedom>();
    registry.module::<investment::LedgerInvestment>();
    registry.module::<investment::LedgerSync>();
    registry.module::<planning::LedgerScheduled>();
    registry.module::<planning::LedgerLoan>();
    registry.module::<records::LedgerInsurer>();
    registry.module::<records::LedgerPolicy>();
    registry.module::<records::LedgerItem>();
    registry.module::<records::LedgerPhysicalAsset>();
    registry.module::<records::LedgerPension>();
    registry.module::<system::LedgerEncryption>();
    registry.module::<system::LedgerBook>();
    registry.module::<system::LedgerDataLocation>();
    registry.module::<system::LedgerBackup>();
    registry.module::<system::LedgerSyncChannel>();
    registry.module::<system::LedgerSettings>();
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::runtime::NativeBridge;
    use super::support::{NativeEventBus, to_js_error};
    use ledger_app_core::gates::{
        BOOT_FAILURE_ALLOWED_COMMANDS, LOCKED_ALLOWED_COMMANDS, check_command_gate,
    };
    use ledger_app_core::ledger_infra::db::DbState;
    use ledger_app_core::ledger_infra::db::boot::BootFailureGate;
    use ledger_app_core::ledger_infra::db::encryption::EncryptionGate;
    use ledger_app_core::ledger_infra::error::AppError;
    use ledger_app_core::ledger_infra::events::{EventSink, LEDGER_CHANGED, SignalEmitter};
    use ledger_app_core::ledger_infra::signals::WriteOp;
    use ledger_app_core::write_entry::{Outcome, write_entry};
    use nsh_core::prelude::JsError;

    #[test]
    fn exposes_crate_metadata() {
        assert_eq!(NativeBridge::crate_name(), "ledger-native");
        assert_eq!(NativeBridge::version(), "0.1.0");
    }

    #[test]
    fn exposes_pinyin_initials_from_transaction_crate() {
        assert_eq!(NativeBridge::pinyin_initials("招商银行".to_owned()), "zsyh");
        assert_eq!(
            NativeBridge::pinyin_initials("星巴克咖啡".to_owned()),
            "xbkkf"
        );
        assert_eq!(
            NativeBridge::pinyin_initials("山姆会员商店".to_owned()),
            "smhysd"
        );
        assert_eq!(
            NativeBridge::pinyin_initials("苹果直营店".to_owned()),
            "pgzyd"
        );
        assert_eq!(NativeBridge::pinyin_initials("万科物业".to_owned()), "wkwy");
        assert_eq!(
            NativeBridge::pinyin_initials("ABC银行-123".to_owned()),
            "abcyh123"
        );
        let cq = NativeBridge::pinyin_initial_groups("重庆".to_owned());
        assert_eq!(cq.len(), 2);
        assert!(cq[0].contains('c') && cq[0].contains('z'));
        assert!(cq[1].contains('q'));
    }

    #[test]
    fn app_error_preserves_code_kind_and_params_in_js_error() {
        let err = AppError::codedp_not_found("loan.not-found", "贷款不存在: L-1", &["L-1"]);
        let js = to_js_error(err);
        assert_eq!(js.code(), Some("loan.not-found"));
        assert_eq!(js.message(), "贷款不存在: L-1");
        let JsError::Fields(fields) = js else {
            panic!("coded error must preserve fields");
        };
        assert_eq!(
            fields.field("kind").and_then(|v| v.as_str()),
            Some("NotFound")
        );
        assert_eq!(fields.field("params"), Some(&serde_json::json!(["L-1"])));
    }

    #[test]
    fn gate_allowlists_enforced_identically_to_backend() {
        assert_eq!(LOCKED_ALLOWED_COMMANDS.len(), 11);
        assert_eq!(BOOT_FAILURE_ALLOWED_COMMANDS.len(), 9);
        let locked = EncryptionGate::new(true);
        let boot = BootFailureGate::new();
        assert_eq!(
            check_command_gate("list_accounts", &locked, &boot)
                .unwrap_err()
                .code(),
            Some("encryption.locked")
        );
        assert!(check_command_gate("get_api_server_status", &locked, &boot).is_ok());

        let unlocked = EncryptionGate::new(false);
        boot.set_failed(Some("boot.db-unreadable"));
        assert!(check_command_gate("list_accounts", &unlocked, &boot).is_err());
        assert!(check_command_gate("reset_after_startup_failure", &unlocked, &boot).is_ok());
        assert!(check_command_gate("list_books", &unlocked, &boot).is_ok());
        assert!(check_command_gate("switch_book", &unlocked, &boot).is_ok());
    }

    #[test]
    fn event_bus_pushes_signals_with_monotonic_seq_and_wakes_waiter() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let bus = std::sync::Arc::new(NativeEventBus::new());
        let waiter_bus = std::sync::Arc::clone(&bus);
        let task = rt.spawn(async move { waiter_bus.wait_events_after(0, 2_000).await });
        bus.post(LEDGER_CHANGED);
        bus.emit_usize("ledger:scheduled-catch-up", 3);
        let batch = rt.block_on(task).unwrap();
        assert!(!batch.events.is_empty());
        assert_eq!(batch.events[0].event, LEDGER_CHANGED);
        assert_eq!(batch.events[0].seq, 1);
        let follow = bus.events_after(1);
        assert_eq!(follow.events.len(), 1);
        assert_eq!(follow.events[0].event, "ledger:scheduled-catch-up");
        assert_eq!(follow.events[0].payload, serde_json::json!(3));
    }

    #[test]
    fn write_entry_emits_signal_into_native_event_bus() {
        ledger_app_core::hooks::bootstrap_runtime_hooks();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let db = DbState::open_in_memory().unwrap();
        let bus = NativeEventBus::new();
        let handle = db.write_handle();
        let id = rt
            .block_on(write_entry(
                "create_account",
                handle,
                Some(&bus),
                WriteOp::CreateAccount,
                |conn| {
                    let input: ledger_app_core::ledger_accounts::AccountInput =
                        serde_json::from_value(serde_json::json!({
                            "name": "测试现金",
                            "type": "cash",
                            "currency_code": "CNY",
                            "initial_balance_cents": 12345,
                        }))
                        .map_err(|e| AppError::Invalid(e.to_string()))?;
                    ledger_app_core::ledger_accounts::create_account(conn, input)
                        .map(Outcome::Silent)
                },
            ))
            .unwrap();
        assert!(!id.is_empty());
        let events = bus.events_after(0);
        assert_eq!(events.events.len(), 1);
        assert_eq!(events.events[0].event, LEDGER_CHANGED);
    }

    #[test]
    fn event_bus_coalesces_message_deltas_and_preserves_approval_events() {
        let bus = NativeEventBus::new();
        bus.push(
            "ledger:agent-approval-request",
            serde_json::json!({ "approvalId": "ap-1", "sessionId": "s1" }),
        );
        for i in 0..320 {
            bus.push(
                "ledger:agent-event",
                serde_json::json!({
                    "type": "message_delta",
                    "session_id": "s1",
                    "text": format!("c{i}-"),
                    "channel": "assistant",
                }),
            );
        }
        bus.push(
            "ledger:agent-event",
            serde_json::json!({
                "type": "done",
                "session_id": "s1",
                "reason": "completed",
            }),
        );

        let batch = bus.events_after(0);
        assert_eq!(batch.events.len(), 3);
        assert_eq!(batch.events[0].event, "ledger:agent-approval-request");
        assert_eq!(batch.events[0].payload["approvalId"], "ap-1");
        assert_eq!(batch.events[1].payload["type"], "message_delta");
        let text = batch.events[1].payload["text"].as_str().unwrap();
        assert!(text.starts_with("c0-"));
        assert!(text.ends_with("c319-"));
        assert_eq!(batch.events[2].payload["type"], "done");
    }

    #[test]
    fn event_bus_never_evicts_non_delta_events_for_interleaved_deltas() {
        let bus = NativeEventBus::new();
        bus.push(
            "ledger:agent-approval-request",
            serde_json::json!({ "approvalId": "ap-keep", "sessionId": "s1" }),
        );
        for i in 0..160 {
            bus.push(
                "ledger:agent-event",
                serde_json::json!({
                    "type": "message_delta",
                    "session_id": "s1",
                    "text": format!("d{i}"),
                    "channel": "assistant",
                }),
            );
            bus.push(
                "ledger:agent-event",
                serde_json::json!({
                    "type": "tool_result",
                    "session_id": "s1",
                    "call_id": format!("c{i}"),
                    "tool_name": "read",
                    "output": "ok",
                    "is_error": false,
                }),
            );
        }

        let batch = bus.events_after(0);
        assert!(
            batch
                .events
                .iter()
                .any(|e| e.event == "ledger:agent-approval-request"
                    && e.payload["approvalId"] == "ap-keep")
        );
    }

    #[test]
    fn event_bus_does_not_coalesce_already_served_delta() {
        let bus = NativeEventBus::new();
        bus.push(
            "ledger:agent-event",
            serde_json::json!({
                "type": "message_delta",
                "session_id": "s1",
                "text": "hello ",
                "channel": "assistant",
            }),
        );
        let first = bus.events_after(0);
        assert_eq!(first.events.len(), 1);
        assert_eq!(first.events[0].payload["text"], "hello ");

        bus.push(
            "ledger:agent-event",
            serde_json::json!({
                "type": "message_delta",
                "session_id": "s1",
                "text": "world",
                "channel": "assistant",
            }),
        );
        let second = bus.events_after(first.seq);
        assert_eq!(second.events.len(), 1);
        assert_eq!(second.events[0].payload["text"], "world");
    }

    #[test]
    fn event_bus_delivers_message_deltas_after_256_served_non_delta_events() {
        let bus = NativeEventBus::new();
        let mut cursor = 0;
        for i in 0..260 {
            bus.push(
                "ledger:agent-event",
                serde_json::json!({
                    "type": "tool_result",
                    "session_id": "s1",
                    "call_id": format!("c{i}"),
                    "tool_name": "bash",
                    "output": "ok",
                    "is_error": false,
                }),
            );
            let served = bus.events_after(cursor);
            cursor = served.seq;
        }

        bus.push(
            "ledger:agent-event",
            serde_json::json!({
                "type": "message_delta",
                "session_id": "s1",
                "text": "final answer",
                "channel": "assistant",
            }),
        );
        bus.push(
            "ledger:agent-event",
            serde_json::json!({
                "type": "done",
                "session_id": "s1",
                "reason": "completed",
            }),
        );

        let batch = bus.events_after(cursor);
        assert_eq!(batch.events.len(), 2);
        assert_eq!(batch.events[0].payload["type"], "message_delta");
        assert_eq!(batch.events[0].payload["text"], "final answer");
        assert_eq!(batch.events[1].payload["type"], "done");
        cursor = batch.seq;

        bus.push(
            "ledger:agent-event",
            serde_json::json!({
                "type": "message_delta",
                "session_id": "s1",
                "text": "second answer",
                "channel": "assistant",
            }),
        );
        bus.push(
            "ledger:agent-event",
            serde_json::json!({
                "type": "done",
                "session_id": "s1",
                "reason": "completed",
            }),
        );
        let second = bus.events_after(cursor);
        assert_eq!(second.events.len(), 2);
        assert_eq!(second.events[0].payload["type"], "message_delta");
        assert_eq!(second.events[0].payload["text"], "second answer");
        assert_eq!(second.events[1].payload["type"], "done");
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    #[test]
    fn bootstrap_and_api_server_auth_isolation() {
        use axum::body::Body;
        use axum::http::{Request, StatusCode};
        use ledger_app_core::api_server::build_router;
        use ledger_app_core::runtime::{AppPaths, AppRuntime, BootPhase};
        use tower::ServiceExt;

        let tmp = std::env::temp_dir().join(format!("ledger-native-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let paths = AppPaths {
            default_data_dir: tmp.clone(),
            log_dir: tmp.join("logs"),
        };
        let bus = std::sync::Arc::new(NativeEventBus::new());
        let app_rt = AppRuntime::new(paths, "0.1.0", bus.clone(), bus.clone(), bus.clone());
        let phase = app_rt.initialize().unwrap();
        assert_eq!(phase, BootPhase::Ready);

        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let state = app_rt.api_state().unwrap();
            state
                .session_tokens
                .set_active_book_fingerprint(Some("bootstrap-test-book".to_owned()));
            let token = state
                .session_tokens
                .issue("bootstrap-test-session", "bootstrap-test-book");
            assert_eq!(token.len(), 64);
            let router = build_router(state);

            let unauth = router
                .clone()
                .oneshot(
                    Request::builder()
                        .uri("/api/v1/accounts")
                        .header("Host", "127.0.0.1:9527")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

            let bad_origin = router
                .clone()
                .oneshot(
                    Request::builder()
                        .uri("/api/v1/accounts")
                        .header("Host", "127.0.0.1:9527")
                        .header("Origin", "http://evil.example")
                        .header("Authorization", format!("Bearer {token}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(bad_origin.status(), StatusCode::FORBIDDEN);

            let authed = router
                .clone()
                .oneshot(
                    Request::builder()
                        .uri("/api/v1/accounts")
                        .header("Host", "127.0.0.1:9527")
                        .header("Authorization", format!("Bearer {token}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(authed.status(), StatusCode::OK);

            app_rt
                .session_tokens
                .revoke_session("bootstrap-test-session");
            let revoked = router
                .oneshot(
                    Request::builder()
                        .uri("/api/v1/accounts")
                        .header("Host", "127.0.0.1:9527")
                        .header("Authorization", format!("Bearer {token}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(revoked.status(), StatusCode::UNAUTHORIZED);
        });

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
