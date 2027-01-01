use super::desktop::{AgentService, register_builtin_adapters};
use super::parse::parse_write_approval_decision;
use crate::support::{AGENT_APPROVAL_REQUEST_EVENT, AGENT_EVENT_NAME, NativeEventBus};
use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use ledger_app_core::agent::{
    AgentAdapter, AgentAvailability, AgentEvent, AgentEventSink, AgentManager, AgentProvider,
    AgentSessionHandle, ApprovalMode, BoxFuture, DoneReason, ExecutableSource,
    LaunchSessionRequest, MessageChannel, ProviderStatus, SendTurnRequest, SessionMetaEvent,
    SessionSandbox, SessionStore,
};
use ledger_app_core::api_server::{WriteApprovalDecision, build_router};
use ledger_app_core::ledger_infra::error::Result as AppResult;
use ledger_app_core::runtime::{AppPaths, AppRuntime, BootPhase};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tower::ServiceExt;

fn scratch_dir(label: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "ledger-native-agent-{label}-{}-{nanos}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

struct FakeHandle {
    session_id: String,
    provider: AgentProvider,
    alive: AtomicBool,
    cancelled: AtomicBool,
    shutdown_called: AtomicBool,
    sink: Arc<dyn AgentEventSink>,
    env: Vec<(String, String)>,
    cwd: PathBuf,
}

impl AgentSessionHandle for FakeHandle {
    fn session_id(&self) -> &str {
        &self.session_id
    }

    fn provider(&self) -> AgentProvider {
        self.provider
    }

    fn native_session_id(&self) -> Option<String> {
        Some("native-cli-1".to_owned())
    }

    fn send_turn(&self, req: SendTurnRequest) -> BoxFuture<'_, AppResult<()>> {
        let sid = req.session_id;
        Box::pin(async move {
            self.sink.emit(AgentEvent::SessionMeta {
                session_id: sid.clone(),
                meta: SessionMetaEvent {
                    native_session_id: Some("native-cli-updated".to_owned()),
                    model: Some("model-v2".to_owned()),
                    title: None,
                    supports_model_switch: Some(true),
                    ..SessionMetaEvent::default()
                },
            });
            self.sink.emit(AgentEvent::MessageDelta {
                session_id: sid,
                text: "reply".to_owned(),
                channel: MessageChannel::Assistant,
            });
            Ok(())
        })
    }

    fn cancel_turn(&self) -> BoxFuture<'_, AppResult<()>> {
        Box::pin(async move {
            self.cancelled.store(true, Ordering::SeqCst);
            self.sink.emit(AgentEvent::Done {
                session_id: self.session_id.clone(),
                reason: DoneReason::Cancelled,
            });
            Ok(())
        })
    }

    fn shutdown(&self, _grace_timeout: Duration) -> BoxFuture<'_, AppResult<()>> {
        Box::pin(async move {
            self.shutdown_called.store(true, Ordering::SeqCst);
            self.alive.store(false, Ordering::SeqCst);
            Ok(())
        })
    }

    fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }
}

struct FakeAdapter {
    provider: AgentProvider,
    executable: PathBuf,
    handles: Mutex<Vec<Arc<FakeHandle>>>,
}

impl AgentAdapter for FakeAdapter {
    fn provider(&self) -> AgentProvider {
        self.provider
    }

    fn probe(&self, custom_path: Option<&Path>) -> BoxFuture<'_, ProviderStatus> {
        let provider = self.provider;
        let exe = custom_path
            .map(Path::to_path_buf)
            .unwrap_or_else(|| self.executable.clone());
        Box::pin(async move {
            ProviderStatus {
                provider,
                availability: AgentAvailability::Available,
                executable_path: Some(exe),
                source: Some(ExecutableSource::Custom),
                auth_hint: None,
                version: Some("1.0.0".to_owned()),
                detail: None,
            }
        })
    }

    fn start_session(
        &self,
        req: LaunchSessionRequest,
        sink: Arc<dyn AgentEventSink>,
    ) -> BoxFuture<'_, AppResult<Arc<dyn AgentSessionHandle>>> {
        Box::pin(async move {
            let handle = Arc::new(FakeHandle {
                session_id: req.session_id,
                provider: req.provider,
                alive: AtomicBool::new(true),
                cancelled: AtomicBool::new(false),
                shutdown_called: AtomicBool::new(false),
                sink,
                env: req.env,
                cwd: req.cwd,
            });
            self.handles.lock().unwrap().push(Arc::clone(&handle));
            Ok(handle as Arc<dyn AgentSessionHandle>)
        })
    }
}

fn setup_runtime(
    label: &str,
) -> (
    PathBuf,
    PathBuf,
    Arc<NativeEventBus>,
    Arc<AppRuntime>,
    Arc<AgentService>,
    Arc<FakeAdapter>,
) {
    let root = scratch_dir(label);
    let app_dir = root.join("app");
    let db_dir = root.join("db");
    fs::create_dir_all(&app_dir).unwrap();
    fs::create_dir_all(&db_dir).unwrap();
    let bus = Arc::new(NativeEventBus::new());
    let rt = Arc::new(AppRuntime::new(
        AppPaths {
            default_data_dir: db_dir.clone(),
            log_dir: root.join("logs"),
        },
        "0.1.0",
        bus.clone(),
        bus.clone(),
        bus.clone(),
    ));
    assert_eq!(rt.initialize().unwrap(), BootPhase::Ready);
    let svc = Arc::new(AgentService::with_config(
        &app_dir,
        Arc::clone(&bus),
        "http://127.0.0.1:9527".to_owned(),
        Duration::from_millis(200),
    ));
    svc.wire_write_gate(&rt);
    let adapter = Arc::new(FakeAdapter {
        provider: AgentProvider::Pi,
        executable: root.join("fake-pi"),
        handles: Mutex::new(Vec::new()),
    });
    svc.register_adapter(Arc::clone(&adapter) as Arc<dyn AgentAdapter>);
    (root, db_dir, bus, rt, svc, adapter)
}

fn token_from_handle(handle: &FakeHandle) -> String {
    handle
        .env
        .iter()
        .find(|(k, _)| k == "LEDGER_API_TOKEN")
        .map(|(_, v)| v.clone())
        .unwrap()
}

#[test]
fn provider_override_persists_across_service_recreation() {
    let (root, _db_dir, bus, _rt, svc, _adapter) = setup_runtime("prefs");
    let custom_bin = root.join("my-custom-codex");
    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(async {
        let _ = svc
            .set_provider_override(
                AgentProvider::Codex,
                Some(custom_bin.to_string_lossy().into_owned()),
            )
            .await
            .unwrap();
    });
    let reloaded = AgentService::with_config(
        &root.join("app"),
        bus,
        "http://127.0.0.1:9527".to_owned(),
        Duration::from_millis(50),
    );
    let overrides = reloaded.get_provider_overrides();
    assert_eq!(
        overrides.get("codex").map(String::as_str),
        Some(custom_bin.to_string_lossy().as_ref())
    );
    rt.block_on(async {
        let _ = reloaded
            .set_provider_override(AgentProvider::Codex, None)
            .await
            .unwrap();
    });
    assert!(reloaded.get_provider_overrides().is_empty());
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn session_lifecycle_persists_meta_events_and_stages_attachments() {
    let (root, db_dir, bus, app_rt, svc, adapter) = setup_runtime("meta");
    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(async {
        let s1 = svc
            .create_session(
                "fp-book-1",
                AgentProvider::Pi,
                "月度账单".to_owned(),
                None,
                None,
                ApprovalMode::AutoAllowSession,
            )
            .unwrap();
        let _other = svc
            .create_session(
                "fp-book-2",
                AgentProvider::Pi,
                "另一账本".to_owned(),
                None,
                None,
                ApprovalMode::AutoAllowSession,
            )
            .unwrap();
        assert_eq!(svc.list_sessions(Some("fp-book-1")).unwrap().len(), 1);
        assert!(svc.list_sessions(None).unwrap().is_empty());

        let csv_path = root.join("bill.csv");
        fs::write(&csv_path, b"date,amount\n2026-04-01,100\n").unwrap();
        let staged = svc
            .stage_attachment(&db_dir, &s1.id, &csv_path, true)
            .unwrap();
        assert!(staged.read_only_copy);

        let _ = svc
            .resume_session(
                &app_rt,
                "fp-book-1",
                db_dir.clone(),
                Some("主账本".to_owned()),
                &s1.id,
                vec![staged],
            )
            .await
            .unwrap();
        assert!(svc.has_active_work(&app_rt).has_work);
        assert_eq!(svc.has_active_work(&app_rt).active_sessions, 1);

        svc.send_message(&s1.id, "开始导入".to_owned(), Vec::new())
            .await
            .unwrap();

        let stored = svc
            .session_store()
            .get("fp-book-1", &s1.id)
            .unwrap()
            .unwrap();
        assert_eq!(
            stored.native_session_id.as_deref(),
            Some("native-cli-updated")
        );
        assert_eq!(stored.model.as_deref(), Some("model-v2"));

        let batch = bus.wait_events_after(0, 500).await;
        assert!(
            batch
                .events
                .iter()
                .any(|e| e.event == AGENT_EVENT_NAME && e.payload["type"] == "session_meta")
        );
        assert!(
            batch
                .events
                .iter()
                .any(|e| e.event == AGENT_EVENT_NAME && e.payload["type"] == "message_delta")
        );

        assert!(
            svc.delete_session(&app_rt, "fp-book-1", &s1.id)
                .await
                .unwrap()
        );
        assert!(svc.list_sessions(Some("fp-book-1")).unwrap().is_empty());
        assert_eq!(svc.list_sessions(Some("fp-book-2")).unwrap().len(), 1);
        assert!(
            adapter.handles.lock().unwrap()[0]
                .shutdown_called
                .load(Ordering::SeqCst)
        );
        assert!(!svc.has_active_work(&app_rt).has_work);
    });
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn approval_callback_allow_deny_allow_all_and_stop_generation_work_end_to_end() {
    let (root, db_dir, bus, app_rt, svc, adapter) = setup_runtime("approval");
    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(async {
        let session = svc
            .create_session(
                "fp-app",
                AgentProvider::Pi,
                "审批测试".to_owned(),
                None,
                None,
                ApprovalMode::Ask,
            )
            .unwrap();
        let _ = svc
            .resume_session(&app_rt, "fp-app", db_dir, None, &session.id, Vec::new())
            .await
            .unwrap();
        let token = token_from_handle(&adapter.handles.lock().unwrap()[0]);
        let router = build_router(app_rt.api_state().unwrap());

        let default_write = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/accounts")
            .header("Host", "127.0.0.1:9527")
            .header("Authorization", format!("Bearer {token}"))
            .header("Content-Type", "application/json")
            .body(Body::from(
                serde_json::json!({
                    "name": "默认放行现金",
                    "type": "cash",
                    "currency_code": "CNY",
                    "initial_balance_cents": 0,
                })
                .to_string(),
            ))
            .unwrap();
        let default_resp = router.clone().oneshot(default_write).await.unwrap();
        assert!(default_resp.status().is_success());

        app_rt.session_tokens.set_write_mode(
            &session.id,
            ledger_app_core::api_server::SessionWriteMode::Confirm,
        );

        fn make_write(token: &str, name: &str) -> Request<Body> {
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/accounts")
                .header("Host", "127.0.0.1:9527")
                .header("Authorization", format!("Bearer {token}"))
                .header("Content-Type", "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "name": name,
                        "type": "cash",
                        "currency_code": "CNY",
                        "initial_balance_cents": 0,
                    })
                    .to_string(),
                ))
                .unwrap()
        }

        let cursor = bus.latest_seq();
        let r1 = router.clone();
        let t1 = token.clone();
        let req1 = tokio::spawn(async move { r1.oneshot(make_write(&t1, "现金A")).await.unwrap() });
        let ev1 = bus.wait_events_after(cursor, 2_000).await;
        let approval1 = ev1
            .events
            .iter()
            .find(|e| e.event == AGENT_APPROVAL_REQUEST_EVENT)
            .unwrap();
        let id1 = approval1.payload["approvalId"].as_str().unwrap().to_owned();
        assert_eq!(svc.has_active_work(&app_rt).pending_approvals, 1);
        assert!(svc.respond_approval(&app_rt, &id1, WriteApprovalDecision::Allow));
        let resp1 = req1.await.unwrap();
        assert!(resp1.status().is_success());

        let cursor2 = bus.latest_seq();
        let r2 = router.clone();
        let t2 = token.clone();
        let req2 = tokio::spawn(async move { r2.oneshot(make_write(&t2, "现金B")).await.unwrap() });
        let ev2 = bus.wait_events_after(cursor2, 2_000).await;
        let id2 = ev2
            .events
            .iter()
            .find(|e| e.event == AGENT_APPROVAL_REQUEST_EVENT)
            .unwrap()
            .payload["approvalId"]
            .as_str()
            .unwrap()
            .to_owned();
        assert!(svc.respond_approval(&app_rt, &id2, WriteApprovalDecision::Deny));
        let resp2 = req2.await.unwrap();
        assert_eq!(resp2.status(), StatusCode::FORBIDDEN);

        let cursor3 = bus.latest_seq();
        let r3 = router.clone();
        let t3 = token.clone();
        let req3 = tokio::spawn(async move { r3.oneshot(make_write(&t3, "现金C")).await.unwrap() });
        let ev3 = bus.wait_events_after(cursor3, 2_000).await;
        let id3 = ev3
            .events
            .iter()
            .find(|e| e.event == AGENT_APPROVAL_REQUEST_EVENT)
            .unwrap()
            .payload["approvalId"]
            .as_str()
            .unwrap()
            .to_owned();
        svc.stop_generation(&app_rt, &session.id).await.unwrap();
        let resp3 = req3.await.unwrap();
        assert_eq!(resp3.status(), StatusCode::FORBIDDEN);
        assert!(
            adapter.handles.lock().unwrap()[0]
                .cancelled
                .load(Ordering::SeqCst)
        );
        let _ = id3;

        let cursor4 = bus.latest_seq();
        let r4 = router.clone();
        let t4 = token.clone();
        let req4 = tokio::spawn(async move { r4.oneshot(make_write(&t4, "现金D")).await.unwrap() });
        let ev4 = bus.wait_events_after(cursor4, 2_000).await;
        let id4 = ev4
            .events
            .iter()
            .find(|e| e.event == AGENT_APPROVAL_REQUEST_EVENT)
            .unwrap()
            .payload["approvalId"]
            .as_str()
            .unwrap()
            .to_owned();
        let allow_all = parse_write_approval_decision("allow_all_for_session").unwrap();
        assert!(svc.respond_approval(&app_rt, &id4, allow_all));
        let resp4 = req4.await.unwrap();
        assert!(resp4.status().is_success());
        assert_eq!(
            svc.session_store()
                .get("fp-app", &session.id)
                .unwrap()
                .unwrap()
                .approval_mode,
            ApprovalMode::AutoAllowSession
        );

        let resp5 = router.oneshot(make_write(&token, "现金E")).await.unwrap();
        assert!(resp5.status().is_success());
    });
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn teardown_revokes_tokens_denies_pending_approvals_stops_processes_and_keeps_index() {
    let (root, db_dir, bus, app_rt, svc, adapter) = setup_runtime("teardown");
    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(async {
        let session = svc
            .create_session(
                "fp-lock",
                AgentProvider::Pi,
                "待清理会话".to_owned(),
                None,
                None,
                ApprovalMode::Ask,
            )
            .unwrap();
        let _ = svc
            .resume_session(&app_rt, "fp-lock", db_dir, None, &session.id, Vec::new())
            .await
            .unwrap();
        app_rt.session_tokens.set_write_mode(
            &session.id,
            ledger_app_core::api_server::SessionWriteMode::Confirm,
        );
        let token = token_from_handle(&adapter.handles.lock().unwrap()[0]);
        let router = build_router(app_rt.api_state().unwrap());

        let cursor = bus.latest_seq();
        let r_pending = router.clone();
        let t_pending = token.clone();
        let pending_req = tokio::spawn(async move {
            r_pending
                .oneshot(
                    Request::builder()
                        .method(Method::POST)
                        .uri("/api/v1/accounts")
                        .header("Host", "127.0.0.1:9527")
                        .header("Authorization", format!("Bearer {t_pending}"))
                        .header("Content-Type", "application/json")
                        .body(Body::from(
                            serde_json::json!({
                                "name": "锁定前写入",
                                "type": "cash",
                                "currency_code": "CNY",
                                "initial_balance_cents": 0,
                            })
                            .to_string(),
                        ))
                        .unwrap(),
                )
                .await
                .unwrap()
        });
        let ev = bus.wait_events_after(cursor, 2_000).await;
        assert!(
            ev.events
                .iter()
                .any(|e| e.event == AGENT_APPROVAL_REQUEST_EVENT)
        );

        svc.teardown_agent_sessions(&app_rt).await;

        let denied = pending_req.await.unwrap();
        assert_eq!(denied.status(), StatusCode::FORBIDDEN);
        assert!(
            adapter.handles.lock().unwrap()[0]
                .shutdown_called
                .load(Ordering::SeqCst)
        );
        assert!(!svc.has_active_work(&app_rt).has_work);

        let after_revoked = router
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
        assert_eq!(after_revoked.status(), StatusCode::UNAUTHORIZED);

        let preserved = svc.list_sessions(Some("fp-lock")).unwrap();
        assert_eq!(preserved.len(), 1);
        assert_eq!(preserved[0].id, session.id);
    });
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn single_book_mode_resolves_disjoint_sandbox_for_resume_stage_and_delete() {
    let root = scratch_dir("single-book");
    let data_and_db_dir = root.join("ledger-data");
    fs::create_dir_all(&data_and_db_dir).unwrap();
    let bus = Arc::new(NativeEventBus::new());
    let app_rt = Arc::new(AppRuntime::new(
        AppPaths {
            default_data_dir: data_and_db_dir.clone(),
            log_dir: root.join("logs"),
        },
        "0.1.0",
        bus.clone(),
        bus.clone(),
        bus.clone(),
    ));
    assert_eq!(app_rt.initialize().unwrap(), BootPhase::Ready);
    assert_eq!(app_rt.effective_db_dir(), data_and_db_dir);
    let svc = Arc::new(AgentService::with_config(
        app_rt.default_data_dir(),
        Arc::clone(&bus),
        "http://127.0.0.1:9527".to_owned(),
        Duration::from_millis(200),
    ));
    svc.wire_write_gate(&app_rt);
    let adapter = Arc::new(FakeAdapter {
        provider: AgentProvider::Pi,
        executable: root.join("fake-pi"),
        handles: Mutex::new(Vec::new()),
    });
    svc.register_adapter(Arc::clone(&adapter) as Arc<dyn AgentAdapter>);

    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(async {
        let session = svc
            .create_session(
                "fp-single",
                AgentProvider::Pi,
                "单账本会话".to_owned(),
                None,
                None,
                ApprovalMode::AutoAllowSession,
            )
            .unwrap();

        let csv_path = root.join("single.csv");
        fs::write(&csv_path, b"date,amount\n2026-04-01,42\n").unwrap();
        let staged = svc
            .stage_attachment(&data_and_db_dir, &session.id, &csv_path, true)
            .unwrap();
        assert!(staged.read_only_copy);
        assert!(staged.path.exists());
        let canonical_db = fs::canonicalize(&data_and_db_dir).unwrap();
        let canonical_staged = fs::canonicalize(&staged.path).unwrap();
        assert!(!canonical_staged.starts_with(&canonical_db));

        let _ = svc
            .resume_session(
                &app_rt,
                "fp-single",
                data_and_db_dir.clone(),
                Some("默认账本".to_owned()),
                &session.id,
                vec![staged.clone()],
            )
            .await
            .unwrap();

        let cwd = adapter.handles.lock().unwrap()[0].cwd.clone();
        assert!(cwd.is_dir());
        let canonical_cwd = fs::canonicalize(&cwd).unwrap();
        assert!(!canonical_cwd.starts_with(&canonical_db));
        assert!(!canonical_db.starts_with(&canonical_cwd));
        assert!(
            app_rt
                .default_data_dir()
                .join("agent")
                .join("sessions.json")
                .exists()
        );

        assert!(
            svc.delete_session(&app_rt, "fp-single", &session.id)
                .await
                .unwrap()
        );
        assert!(!cwd.exists());
        assert!(!staged.path.exists());
    });
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn register_builtin_adapters_registers_all_providers() {
    let root = scratch_dir("builtin-adapters");
    let manager = AgentManager::new(
        Arc::new(SessionStore::new(&root)),
        Arc::new(SessionSandbox::new(&root)),
    );
    register_builtin_adapters(&manager);
    for provider in AgentProvider::ALL {
        let adapter = manager.adapter(provider).unwrap();
        assert_eq!(adapter.provider(), provider);
    }
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn provider_configs_persist_enabled_allowlist_and_custom_models() {
    let (root, _db_dir, bus, _rt, svc, _adapter) = setup_runtime("configs");
    let initial = svc.get_provider_configs();
    assert_eq!(initial.len(), AgentProvider::ALL.len());
    let pi_init = initial
        .iter()
        .find(|c| c.provider == AgentProvider::Pi)
        .unwrap();
    assert!(pi_init.enabled);
    assert!(pi_init.enabled_models.is_none());

    let rt = tokio::runtime::Runtime::new().unwrap();
    let disabled = rt
        .block_on(svc.set_provider_enabled(AgentProvider::Pi, false))
        .unwrap();
    assert!(!disabled.enabled);
    let reenabled = rt
        .block_on(svc.set_provider_enabled(AgentProvider::Pi, true))
        .unwrap();
    assert!(reenabled.enabled);
    let disabled = rt
        .block_on(svc.set_provider_enabled(AgentProvider::Pi, false))
        .unwrap();
    assert!(!disabled.enabled);

    struct MissingAdapter(AgentProvider);

    impl AgentAdapter for MissingAdapter {
        fn provider(&self) -> AgentProvider {
            self.0
        }

        fn probe(&self, _custom_path: Option<&Path>) -> BoxFuture<'_, ProviderStatus> {
            let provider = self.0;
            Box::pin(async move {
                ProviderStatus {
                    provider,
                    availability: AgentAvailability::Missing,
                    executable_path: None,
                    source: None,
                    auth_hint: None,
                    version: None,
                    detail: None,
                }
            })
        }

        fn start_session(
            &self,
            _req: LaunchSessionRequest,
            _sink: Arc<dyn AgentEventSink>,
        ) -> BoxFuture<'_, AppResult<Arc<dyn AgentSessionHandle>>> {
            Box::pin(async {
                Err(ledger_app_core::ledger_infra::error::AppError::coded(
                    "agent.provider-unavailable",
                    "unused",
                ))
            })
        }
    }

    svc.register_adapter(Arc::new(MissingAdapter(AgentProvider::Codex)));
    let missing_enable = rt.block_on(svc.set_provider_enabled(AgentProvider::Codex, true));
    assert!(
        missing_enable
            .unwrap_err()
            .is_code("agent.provider-unavailable")
    );
    let missing_disable = rt
        .block_on(svc.set_provider_enabled(AgentProvider::Codex, false))
        .unwrap();
    assert!(!missing_disable.enabled);

    let allowlist = svc
        .set_provider_enabled_models(
            AgentProvider::Pi,
            Some(vec!["m1".to_owned(), " m1 ".to_owned(), "m2".to_owned()]),
        )
        .unwrap();
    assert_eq!(
        allowlist.enabled_models,
        Some(vec!["m1".to_owned(), "m2".to_owned()])
    );

    let with_custom = svc
        .set_provider_custom_models(AgentProvider::Pi, vec!["my-custom".to_owned()])
        .unwrap();
    assert_eq!(with_custom.custom_models, vec!["my-custom".to_owned()]);
    assert_eq!(
        with_custom.enabled_models,
        Some(vec![
            "m1".to_owned(),
            "m2".to_owned(),
            "my-custom".to_owned()
        ])
    );

    let reloaded = AgentService::with_config(
        &root.join("app"),
        bus,
        "http://127.0.0.1:9527".to_owned(),
        Duration::from_millis(50),
    );
    let pi_reloaded = reloaded
        .get_provider_configs()
        .into_iter()
        .find(|c| c.provider == AgentProvider::Pi)
        .unwrap();
    assert!(!pi_reloaded.enabled);
    assert_eq!(
        pi_reloaded.enabled_models,
        Some(vec![
            "m1".to_owned(),
            "m2".to_owned(),
            "my-custom".to_owned()
        ])
    );
    assert_eq!(pi_reloaded.custom_models, vec!["my-custom".to_owned()]);

    let reset = reloaded
        .set_provider_enabled_models(AgentProvider::Pi, None)
        .unwrap();
    assert!(reset.enabled_models.is_none());
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn session_history_persists_across_service_recreation_and_isolates_by_book() {
    use ledger_app_core::agent::{TranscriptEntry, TranscriptNoticeReason, TranscriptStore};

    let (root, db_dir, bus, app_rt, svc, adapter) = setup_runtime("history-persist");
    let rt = tokio::runtime::Runtime::new().unwrap();
    let (session_id, tok) = rt.block_on(async {
        let s1 = svc
            .create_session(
                "fp-book-a",
                AgentProvider::Pi,
                "历史回放测试".to_owned(),
                None,
                None,
                ApprovalMode::AutoAllowSession,
            )
            .unwrap();
        let _ = svc
            .resume_session(&app_rt, "fp-book-a", db_dir, None, &s1.id, Vec::new())
            .await
            .unwrap();
        let handle = adapter.handles.lock().unwrap()[0].clone();
        let tok = token_from_handle(&handle);
        svc.send_message(&s1.id, format!("查询最近交易 Bearer {tok}"), Vec::new())
            .await
            .unwrap();
        handle.sink.emit(AgentEvent::MessageDelta {
            session_id: s1.id.clone(),
            text: "这是流式回复的前半段".to_owned(),
            channel: ledger_app_core::agent::MessageChannel::Assistant,
        });
        handle.sink.emit(AgentEvent::MessageDelta {
            session_id: s1.id.clone(),
            text: "与后半段".to_owned(),
            channel: ledger_app_core::agent::MessageChannel::Assistant,
        });
        svc.teardown_agent_sessions(&app_rt).await;
        (s1.id, tok)
    });

    let reloaded = AgentService::with_config(
        &root.join("app"),
        bus,
        "http://127.0.0.1:9527".to_owned(),
        Duration::from_millis(50),
    );
    let outcome = reloaded
        .get_session_history("fp-book-a", &session_id)
        .unwrap();
    assert!(!outcome.active);
    assert_eq!(outcome.entries.len(), 3);
    assert!(matches!(
        &outcome.entries[0],
        TranscriptEntry::User { text, .. }
            if text.contains("查询最近交易")
                && !text.contains(&tok)
                && text.contains(ledger_app_core::redact::REDACTED)
    ));
    assert!(matches!(
        &outcome.entries[1],
        TranscriptEntry::Assistant { text, .. } if text == "reply这是流式回复的前半段与后半段"
    ));
    assert!(matches!(
        &outcome.entries[2],
        TranscriptEntry::Notice {
            reason: TranscriptNoticeReason::Interrupted,
            ..
        }
    ));

    let cross_book = reloaded.get_session_history("fp-book-b", &session_id);
    assert!(cross_book.unwrap_err().is_code("agent.session-not-found"));

    let transcript_path = TranscriptStore::new(&root.join("app"))
        .transcript_path(&session_id)
        .unwrap();
    assert!(transcript_path.exists());
    assert!(!transcript_path.starts_with(root.join("db")));

    rt.block_on(async {
        assert!(
            reloaded
                .delete_session(&app_rt, "fp-book-a", &session_id)
                .await
                .unwrap()
        );
    });
    assert!(!transcript_path.exists());
    let _ = fs::remove_dir_all(&root);
}
