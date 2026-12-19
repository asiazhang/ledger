mod auth;
mod contract;
mod error;
mod handlers;
pub mod modules;
mod openapi;
mod router;
mod state;

pub use auth::generate_api_token;
#[cfg(any(test, feature = "test-utils"))]
#[doc(hidden)]
pub use handlers::import::INVESTMENT_SECTION_HEADERS;
#[allow(unused_imports)]
pub(crate) use openapi::ApiDoc;
pub use router::{build_router, is_bootstrap_path, serve_on_addr, start_http_server};
pub use state::{
    API_SERVER_BIND_ADDR, API_SERVER_STATUS_EVENT, ApiServerRunState, ApiServerState,
    ApiServerStatus, ApiState, ApiToken, EmitterSlot, FundQuoteFetcher, QuoteFuture, ReadConn,
    StockQuoteFetcher,
};
