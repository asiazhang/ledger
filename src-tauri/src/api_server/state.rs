use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};

use axum::extract::FromRef;
use ledger_infra::db::boot::BootFailureGate;
use ledger_infra::db::encryption::EncryptionGate;
use ledger_infra::db::{DbReadHandle, DbSlotPair, DbWriteHandle};
use ledger_infra::error::AppError;
use ledger_infra::events::SignalEmitter;
use ledger_investment::{Quote, StockRoute};
use rusqlite::Connection;

pub type QuoteFuture = Pin<Box<dyn Future<Output = Result<Quote, AppError>> + Send>>;
pub type FundQuoteFetcher = Arc<dyn Fn(&str) -> QuoteFuture + Send + Sync>;

pub type StockQuoteFetcher = Arc<dyn Fn(StockRoute, &str) -> QuoteFuture + Send + Sync>;

pub type EmitterSlot = Option<Arc<dyn SignalEmitter>>;

use serde::Serialize;

pub const API_SERVER_BIND_ADDR: &str = "127.0.0.1:9527";
pub const API_SERVER_STATUS_EVENT: &str = "ledger:api-server-status";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum ApiServerRunState {
    Starting,
    Running,
    Failed { reason: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiServerStatus {
    pub address: String,
    #[serde(flatten)]
    pub run_state: ApiServerRunState,
    pub locked: bool,
}

#[derive(Clone)]
pub struct ApiServerState {
    inner: Arc<Mutex<ApiServerRunState>>,
}

impl Default for ApiServerState {
    fn default() -> Self {
        Self::new()
    }
}

impl ApiServerState {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(ApiServerRunState::Starting)),
        }
    }

    pub fn get(&self) -> ApiServerRunState {
        self.inner.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn set(&self, next: ApiServerRunState) {
        *self.inner.lock().unwrap_or_else(|e| e.into_inner()) = next;
    }

    pub fn snapshot(&self, locked: bool) -> ApiServerStatus {
        self.snapshot_for(API_SERVER_BIND_ADDR, locked)
    }

    pub fn snapshot_for(&self, address: &str, locked: bool) -> ApiServerStatus {
        ApiServerStatus {
            address: address.to_string(),
            run_state: self.get(),
            locked,
        }
    }
}

#[derive(Clone)]
pub struct ApiToken(Arc<String>);

impl ApiToken {
    pub fn new(token: String) -> Self {
        Self(Arc::new(token))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Clone)]
pub struct ApiState {
    pub conn: Arc<Mutex<Connection>>,
    pub read_conn: Arc<Mutex<Connection>>,
    pub emitter: EmitterSlot,
    pub fund_fetch: Option<FundQuoteFetcher>,
    pub stock_fetch: Option<StockQuoteFetcher>,
    pub lock_gate: EncryptionGate,
    pub boot_gate: BootFailureGate,
    pub auth_token: ApiToken,
}

#[derive(Clone)]
pub struct ReadConn(pub DbReadHandle);

impl FromRef<ApiState> for ReadConn {
    fn from_ref(state: &ApiState) -> Self {
        Self(state.read_handle())
    }
}

impl FromRef<ApiState> for DbWriteHandle {
    fn from_ref(state: &ApiState) -> Self {
        state.write_handle()
    }
}

impl FromRef<ApiState> for EmitterSlot {
    fn from_ref(state: &ApiState) -> Self {
        state.emitter.clone()
    }
}

impl ApiState {
    pub fn slots(&self) -> DbSlotPair {
        DbSlotPair::new(self.conn.clone(), self.read_conn.clone())
    }

    pub fn write_handle(&self) -> DbWriteHandle {
        self.slots().write_handle()
    }

    pub fn read_handle(&self) -> DbReadHandle {
        self.slots().read_handle()
    }
}

#[cfg(test)]
mod quote_seam_guard_tests {

    #[test]
    fn quote_fetch_seams_have_no_blocking_wrapper() {
        let funds = crate::test_support::scan::mask_non_code(include_str!("handlers/funds.rs"));
        let stocks = crate::test_support::scan::mask_non_code(include_str!("handlers/stocks.rs"));

        for (name, text) in [("funds.rs", &funds), ("stocks.rs", &stocks)] {
            assert!(
                !text.contains("spawn_blocking"),
                "{name} 的行情获取接缝不得回归 spawn_blocking 阻塞包装（ADR-0125 决策 7 / \
                 issue #1413）：async 生产入口在异步上下文直接 await"
            );
        }

        let fund_calls = funds.matches("fetch_fund_quote_production(").count();
        assert_eq!(
            fund_calls, 1,
            "基金接缝生产分支应恰直呼一次 fetch_fund_quote_production"
        );
        let stock_calls = stocks.matches("fetch_stock_quote_production(").count();
        assert_eq!(
            stock_calls, 1,
            "股票接缝生产分支应恰直呼一次 fetch_stock_quote_production"
        );
    }
}
