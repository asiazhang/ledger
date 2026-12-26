use std::sync::{Arc, Mutex};

use axum::Router;
use axum::routing::{get, post, put};
use rusqlite::Connection;
use tauri::AppHandle;
use tower_http::trace::TraceLayer;

use super::auth::{auth_fallback, auth_middleware};
use super::contract::{contract_handler, module_contract_handler};
use super::handlers::accounts::{
    adjust_account_balance_handler, audit_balance_cache_handler, create_account_handler,
    delete_account_handler, get_account_handler, list_account_balances_handler,
    list_accounts_handler, update_account_handler,
};
use super::handlers::budgets::{
    budget_annual_summary_handler, budget_progress_handler, create_budget_handler,
    delete_budget_handler, list_budgets_handler, update_budget_handler,
};
use super::handlers::categories::{
    create_category_handler, delete_category_handler, list_categories_handler,
    update_category_handler,
};
use super::handlers::currencies::{get_base_currency_handler, list_currencies_handler};
use super::handlers::funds::lookup_fund_handler;
use super::handlers::instruments::{
    create_instrument_handler, delete_instrument_handler, get_instrument_handler,
    search_instruments_handler, update_instrument_handler,
};
use super::handlers::insurance::{
    create_insurer_handler, create_policy_handler, delete_insurer_handler, delete_policy_handler,
    list_insurers_handler, list_policies_handler, policy_stats_handler, update_insurer_handler,
    update_policy_handler,
};
use super::handlers::items::{
    calculate_item_cost_handler, create_item_handler, delete_item_handler, dispose_item_handler,
    list_items_handler, update_item_handler,
};
use super::handlers::knowledge::{
    knowledge_base_handler, knowledge_budget_handler, knowledge_credit_handler,
    knowledge_insurance_handler, knowledge_investment_convert_handler,
    knowledge_investment_dividend_handler, knowledge_investment_handler,
    knowledge_investment_split_handler, knowledge_item_handler, knowledge_lending_handler,
    knowledge_orders_handler, knowledge_pension_handler, knowledge_physical_asset_handler,
    knowledge_savings_goal_handler,
};
use super::handlers::merchants::{
    create_merchant_handler, delete_merchant_handler, list_merchant_transaction_counts_handler,
    list_merchants_handler, update_merchant_handler,
};
use super::handlers::pension::{
    estimate_pension_handler, get_pension_profile_handler, save_pension_profile_handler,
};
use super::handlers::physical_assets::{
    create_physical_asset_handler, delete_physical_asset_handler, dispose_physical_asset_handler,
    get_physical_asset_handler, list_physical_assets_handler, update_physical_asset_handler,
    update_physical_asset_valuation_handler,
};
use super::handlers::savings_goals::{
    archive_savings_goal_handler, create_savings_goal_handler, delete_savings_goal_handler,
    list_savings_goal_progress_handler, unarchive_savings_goal_handler,
    update_savings_goal_handler,
};
use super::handlers::stocks::lookup_stock_handler;
use super::handlers::transactions::{
    batch_create_transactions_handler, delete_transaction_handler, get_transaction_convert_handler,
    get_transaction_handler, get_transaction_order_summary_handler, get_transaction_split_handler,
    get_transaction_trade_handler, list_transactions_handler, search_transactions_handler,
    update_transaction_handler,
};
use super::modules;
use super::openapi::openapi_json_handler;
use super::state::{
    API_SERVER_BIND_ADDR, API_SERVER_STATUS_EVENT, ApiServerRunState, ApiServerState,
    ApiServerStatus, ApiState, ApiToken,
};
use axum::extract::State;
use axum::http::Request;
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use ledger_infra::db::encryption::EncryptionGate;
use ledger_infra::error::AppError;

pub fn is_bootstrap_path(path: &str) -> bool {
    path == "/api/v1/openapi.json"
        || modules::MODULES
            .iter()
            .any(|module| module.contract_path == path)
}

pub fn build_router(state: ApiState) -> Router {
    let mut router = Router::new()
        .route("/api/v1/openapi.json", get(openapi_json_handler))
        .route("/api/v1/contract", get(contract_handler));
    for module in modules::MODULES {
        if module.slug != "core" {
            let slug = module.slug;
            router = router.route(
                module.contract_path,
                get(move || async move { module_contract_handler(slug) }),
            );
        }
    }
    for module in modules::MODULES {
        let handler = knowledge_handler_for(module.slug);
        if let Some(handler) = handler {
            router = router.route(module.knowledge_path, handler);
        }
    }
    router
        .route(
            "/api/v1/accounts",
            get(list_accounts_handler).post(create_account_handler),
        )
        .route(
            "/api/v1/accounts/balances",
            get(list_account_balances_handler),
        )
        .route(
            "/api/v1/accounts/balances/audit",
            get(audit_balance_cache_handler),
        )
        .route(
            "/api/v1/accounts/{id}",
            get(get_account_handler)
                .put(update_account_handler)
                .delete(delete_account_handler),
        )
        .route(
            "/api/v1/accounts/{id}/balance-adjustments",
            post(adjust_account_balance_handler),
        )
        .route(
            "/api/v1/categories",
            get(list_categories_handler).post(create_category_handler),
        )
        .route(
            "/api/v1/categories/{id}",
            put(update_category_handler).delete(delete_category_handler),
        )
        .route(
            "/api/v1/budgets",
            get(list_budgets_handler).post(create_budget_handler),
        )
        .route("/api/v1/budgets/progress", get(budget_progress_handler))
        .route(
            "/api/v1/budgets/annual-summary",
            get(budget_annual_summary_handler),
        )
        .route(
            "/api/v1/budgets/{id}",
            put(update_budget_handler).delete(delete_budget_handler),
        )
        .route("/api/v1/transactions", get(list_transactions_handler))
        .route(
            "/api/v1/transactions/search",
            get(search_transactions_handler),
        )
        .route(
            "/api/v1/transactions/orders/{source_order_no}",
            get(get_transaction_order_summary_handler),
        )
        .route(
            "/api/v1/transactions/batch",
            post(batch_create_transactions_handler),
        )
        .route(
            "/api/v1/transactions/{id}",
            get(get_transaction_handler)
                .put(update_transaction_handler)
                .delete(delete_transaction_handler),
        )
        .route(
            "/api/v1/transactions/{id}/trade",
            get(get_transaction_trade_handler),
        )
        .route(
            "/api/v1/transactions/{id}/convert",
            get(get_transaction_convert_handler),
        )
        .route(
            "/api/v1/transactions/{id}/split",
            get(get_transaction_split_handler),
        )
        .route("/api/v1/currencies", get(list_currencies_handler))
        .route("/api/v1/currencies/base", get(get_base_currency_handler))
        .route(
            "/api/v1/instruments",
            get(search_instruments_handler).post(create_instrument_handler),
        )
        .route(
            "/api/v1/instruments/{id}",
            get(get_instrument_handler)
                .put(update_instrument_handler)
                .delete(delete_instrument_handler),
        )
        .route("/api/v1/funds/{code}", get(lookup_fund_handler))
        .route("/api/v1/stocks/{code}", get(lookup_stock_handler))
        .route(
            "/api/v1/merchants",
            get(list_merchants_handler).post(create_merchant_handler),
        )
        .route(
            "/api/v1/merchants/transaction-counts",
            get(list_merchant_transaction_counts_handler),
        )
        .route(
            "/api/v1/merchants/{id}",
            put(update_merchant_handler).delete(delete_merchant_handler),
        )
        .route(
            "/api/v1/policies",
            get(list_policies_handler).post(create_policy_handler),
        )
        .route("/api/v1/policies/stats", get(policy_stats_handler))
        .route(
            "/api/v1/policies/{id}",
            put(update_policy_handler).delete(delete_policy_handler),
        )
        .route(
            "/api/v1/insurers",
            get(list_insurers_handler).post(create_insurer_handler),
        )
        .route(
            "/api/v1/insurers/{id}",
            put(update_insurer_handler).delete(delete_insurer_handler),
        )
        .route(
            "/api/v1/items",
            get(list_items_handler).post(create_item_handler),
        )
        .route("/api/v1/items/{id}/cost", get(calculate_item_cost_handler))
        .route(
            "/api/v1/items/{id}",
            put(update_item_handler).delete(delete_item_handler),
        )
        .route("/api/v1/items/{id}/dispose", post(dispose_item_handler))
        .route(
            "/api/v1/savings-goals",
            get(list_savings_goal_progress_handler).post(create_savings_goal_handler),
        )
        .route(
            "/api/v1/savings-goals/{id}",
            put(update_savings_goal_handler).delete(delete_savings_goal_handler),
        )
        .route(
            "/api/v1/savings-goals/{id}/archive",
            post(archive_savings_goal_handler),
        )
        .route(
            "/api/v1/savings-goals/{id}/unarchive",
            post(unarchive_savings_goal_handler),
        )
        .route(
            "/api/v1/physical-assets",
            get(list_physical_assets_handler).post(create_physical_asset_handler),
        )
        .route(
            "/api/v1/physical-assets/{id}",
            get(get_physical_asset_handler)
                .put(update_physical_asset_handler)
                .delete(delete_physical_asset_handler),
        )
        .route(
            "/api/v1/physical-assets/{id}/valuations",
            post(update_physical_asset_valuation_handler),
        )
        .route(
            "/api/v1/physical-assets/{id}/dispose",
            post(dispose_physical_asset_handler),
        )
        .route(
            "/api/v1/pension",
            get(get_pension_profile_handler).put(save_pension_profile_handler),
        )
        .route("/api/v1/pension/estimate", post(estimate_pension_handler))
        .layer(TraceLayer::new_for_http())
        .layer(middleware::from_fn_with_state(
            state.clone(),
            startup_gate_middleware,
        ))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            auth_middleware,
        ))
        .fallback(auth_fallback)
        .with_state(state)
}

fn knowledge_handler_for(slug: &str) -> Option<axum::routing::MethodRouter<ApiState>> {
    match slug {
        "core" => Some(get(knowledge_base_handler)),
        "orders" => Some(get(knowledge_orders_handler)),
        "lending" => Some(get(knowledge_lending_handler)),
        "credit" => Some(get(knowledge_credit_handler)),
        "investment" => Some(get(knowledge_investment_handler)),
        "investment/convert" => Some(get(knowledge_investment_convert_handler)),
        "investment/split" => Some(get(knowledge_investment_split_handler)),
        "investment/dividend" => Some(get(knowledge_investment_dividend_handler)),
        "insurance" => Some(get(knowledge_insurance_handler)),
        "item" => Some(get(knowledge_item_handler)),
        "savings-goal" => Some(get(knowledge_savings_goal_handler)),
        "budget" => Some(get(knowledge_budget_handler)),
        "physical-asset" => Some(get(knowledge_physical_asset_handler)),
        "pension" => Some(get(knowledge_pension_handler)),
        _ => None,
    }
}

async fn startup_gate_middleware(
    State(state): State<ApiState>,
    req: Request<axum::body::Body>,
    next: Next,
) -> Response {
    if !is_bootstrap_path(req.uri().path()) {
        if state.lock_gate.is_locked() {
            return AppError::coded("encryption.locked", "应用已锁定，请先解锁后再操作")
                .into_response();
        }
        if state.boot_gate.is_failed() {
            return ledger_infra::db::boot::gate_rejection_error().into_response();
        }
    }
    next.run(req).await
}

pub async fn serve_on_addr<F>(
    addr: &str,
    state: ApiState,
    server_state: ApiServerState,
    on_status: F,
) where
    F: Fn(ApiServerStatus) + Send + 'static,
{
    let lock_gate = state.lock_gate.clone();
    let emit_status = |next: ApiServerRunState| {
        server_state.set(next);
        on_status(server_state.snapshot_for(addr, lock_gate.is_locked()));
    };

    let router = build_router(state);
    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(listener) => listener,
        Err(err) => {
            let reason = err.to_string();
            tracing::error!(address = %addr, error = %reason, "绑定本地 API 端口失败");
            emit_status(ApiServerRunState::Failed { reason });
            return;
        }
    };

    tracing::info!(address = %addr, "Ledger API 服务已启动");
    emit_status(ApiServerRunState::Running);

    if let Err(err) = axum::serve(listener, router).await {
        let reason = err.to_string();
        tracing::error!(address = %addr, error = %reason, "本地 API 服务异常退出");
        emit_status(ApiServerRunState::Failed { reason });
    }
}

fn emit_api_server_status(app: &AppHandle, payload: ApiServerStatus) {
    use tauri::Emitter;
    let handle = app.clone();
    ledger_tauri_adapter::post_emit_with(app, move || {
        let _ = handle.emit(API_SERVER_STATUS_EVENT, payload);
    });
}

pub fn start_http_server(
    app: AppHandle,
    state: Arc<Mutex<Connection>>,
    read_state: Arc<Mutex<Connection>>,
    lock_gate: EncryptionGate,
    boot_gate: ledger_infra::db::boot::BootFailureGate,
    auth_token: ApiToken,
    server_state: ApiServerState,
) {
    std::thread::spawn(move || {
        let rt = match tokio::runtime::Runtime::new() {
            Ok(rt) => rt,
            Err(err) => {
                let reason = err.to_string();
                tracing::error!(error = %reason, "创建 Tokio 运行时失败");
                server_state.set(ApiServerRunState::Failed { reason });
                emit_api_server_status(
                    &app,
                    server_state.snapshot_for(API_SERVER_BIND_ADDR, lock_gate.is_locked()),
                );
                return;
            }
        };
        let status_app = app.clone();
        rt.block_on(serve_on_addr(
            API_SERVER_BIND_ADDR,
            ApiState {
                conn: state,
                read_conn: read_state,
                emitter: Some(Arc::new(ledger_tauri_adapter::TauriEmitter(app))),
                fund_fetch: None,
                stock_fetch: None,
                lock_gate,
                boot_gate,
                auth_token,
            },
            server_state,
            move |payload| emit_api_server_status(&status_app, payload),
        ));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_api_state(locked: bool) -> ApiState {
        let conn = Arc::new(Mutex::new(crate::test_support::open()));
        let read_conn = conn.clone();
        ApiState {
            conn,
            read_conn,
            emitter: None,
            fund_fetch: None,
            stock_fetch: None,
            lock_gate: EncryptionGate::new(locked),
            boot_gate: ledger_infra::db::boot::BootFailureGate::new(),
            auth_token: ApiToken::new("test-token".to_string()),
        }
    }

    #[test]
    fn every_registered_module_has_a_knowledge_handler() {
        for module in modules::MODULES {
            assert!(
                knowledge_handler_for(module.slug).is_some(),
                "missing knowledge handler for module {}",
                module.slug
            );
        }
        assert!(knowledge_handler_for("unknown").is_none());
    }

    #[test]
    fn bind_addr_stays_fixed_to_9527() {
        assert_eq!(API_SERVER_BIND_ADDR, "127.0.0.1:9527");
    }

    #[test]
    fn router_has_no_expect_panics() {
        let src = crate::test_support::scan::mask_non_code(include_str!("router.rs"));
        let prod = &src[..src.find("#[cfg(test)]").unwrap_or(src.len())];
        assert!(!prod.contains(".expect("));
        assert!(!prod.contains(".unwrap("));
    }

    #[tokio::test]
    async fn occupied_port_records_failed_state_without_panic() {
        let occupied = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = occupied.local_addr().unwrap().to_string();
        let server_state = ApiServerState::new();
        let emitted = Arc::new(Mutex::new(Vec::new()));
        let emitted_clone = emitted.clone();

        serve_on_addr(
            &addr,
            test_api_state(false),
            server_state.clone(),
            move |status| {
                emitted_clone.lock().unwrap().push(status);
            },
        )
        .await;

        match server_state.get() {
            ApiServerRunState::Failed { reason } => {
                assert!(!reason.is_empty());
            }
            other => panic!("expected Failed state, got {other:?}"),
        }
        let events = emitted.lock().unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].address, addr);
        assert!(!events[0].locked);
        assert!(matches!(
            events[0].run_state,
            ApiServerRunState::Failed { .. }
        ));
    }

    #[tokio::test]
    async fn locked_server_reports_running_with_locked_flag_distinct_from_failed() {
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
                serve_on_addr(&addr, test_api_state(true), server_state, move |status| {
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

        assert_eq!(status.address, addr);
        assert_eq!(status.run_state, ApiServerRunState::Running);
        assert!(status.locked);
        assert_eq!(server_state.get(), ApiServerRunState::Running);
    }

    #[tokio::test]
    async fn unlocked_server_reports_running_and_not_locked() {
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
                serve_on_addr(&addr, test_api_state(false), server_state, move |status| {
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

        assert_eq!(status.address, addr);
        assert_eq!(status.run_state, ApiServerRunState::Running);
        assert!(!status.locked);
    }
}
